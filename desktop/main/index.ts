/**
 * Electron main process for Satya.
 *
 * Main owns the operating-system side: four windows (mascot, bubble, Notebook, hidden capture),
 * the tray, hotkeys, the meeting notice (window names), on-device screen reading, and the capture
 * handshake. It turns OS facts into local *signals* for the renderers. The mascot's pure reducer
 * decides every card and pose; the backend's policy engine decides every band.
 *
 * Privacy rules this file enforces:
 *  - Satya launches asleep. Nothing is read or heard before a visible consent card is accepted.
 *  - Watching only notices (window names; on-screen text if that scope is on). Listening to a call
 *    needs a separate yes for that call, and stops when the call window closes.
 *  - The microphone is never opened. Call audio is the system output (the other person).
 *  - Sleep / Off / Quit / ⌘⇧. stop everything first. Any capture error fails closed.
 */

import { join } from 'node:path'

import { app, BrowserWindow, clipboard, globalShortcut, ipcMain, Menu, screen, shell } from 'electron'

if (process.platform === 'win32') {
  // Avoid DirectX DXGI duplicator timeouts on hybrid-GPU Windows laptops.
  app.commandLine.appendSwitch('disable-features', 'DxgiDuplicatorController')
}
if (process.platform === 'darwin') {
  // Chromium's macOS system-audio loopback for screen share (ScreenCaptureKit, macOS 13+).
  app.commandLine.appendSwitch(
    'enable-features',
    'MacLoopbackAudioForScreenShare,MacSckSystemAudioLoopbackOverride',
  )
}
if (process.platform === 'linux') {
  // System-audio loopback through PulseAudio / PipeWire-Pulse, and screen capture on Wayland
  // through the xdg-desktop-portal (PipeWire). Unknown feature names are ignored by Chromium.
  app.commandLine.appendSwitch('enable-features', 'PulseaudioLoopbackForScreenShare,WebRTCPipeWireCapturer')
}

for (const stream of [process.stdout, process.stderr]) {
  stream?.on('error', () => undefined)
}
process.on('uncaughtException', (err: NodeJS.ErrnoException) => {
  if (err?.code === 'EPIPE' || err?.code === 'EIO') return
  console.error('Uncaught Exception:', err)
})

import type {
  BridgeResult,
  BubbleCard,
  CallStarted,
  CaptureSourceKind,
  CompanionEvent,
  CompanionState,
  EvidenceResult,
  FaceCheck,
  MeetingInfo,
  Prefs,
  SatyaSignal,
  ScreenFinding,
  Scopes,
  UserMode,
} from '../shared/contracts'
import { DEFAULT_SCOPES, USER_MODE_LABELS } from '../shared/contracts'
import { BackendClient, type LiveBusEvent } from './backend'
import { EngineSupervisor, type EngineStatus } from './engine'
import { registerCapture, sendCaptureCommand, type CaptureStatus } from './capture'
import { lastReportPack, registerIpc } from './ipc'
import { MeetingWatcher } from './meetings'
import { placeBubble, snapToEdges, type Rect } from './placement'
import { readPrefs, writePrefs } from './prefs'
import { captureScreenText } from './screen'
import { createTray } from './tray'
import {
  BUBBLE_MAX_HEIGHT,
  BUBBLE_MIN_HEIGHT,
  BUBBLE_WIDTH,
  createBubbleWindow,
  createCaptureWindow,
  createMascotWindow,
  createWorkspaceWindow,
  hideWindow,
  markAppQuitting,
  mascotHitRect,
  showCompanion as showMascotWindow,
  workAreaFor,
} from './windows'

const backend = new BackendClient()
let engine: EngineSupervisor | null = null
let engineStatus: EngineStatus | null = null
let replayClips: string[] = []
const preloadPath = join(__dirname, '../preload/index.js')

const SCREEN_GUARD_MS = 7000
const SCREEN_ALERT_COOLDOWN_MS = 5 * 60_000
const SCREEN_TEXT_TTL_MS = 10 * 60_000

let mascotWindow: BrowserWindow | null = null
let bubbleWindow: BrowserWindow | null = null
let workspaceWindow: BrowserWindow | null = null
let captureWindow: BrowserWindow | null = null
let tray: ReturnType<typeof createTray> | null = null
let cursorTimer: ReturnType<typeof setInterval> | null = null

let quitting = false
let userMode: UserMode = 'SLEEPING'
let prefs: Prefs = {}
let scopes: Scopes = { ...DEFAULT_SCOPES }
let consentedThisRun = false
let statusLine = 'Sleeping'

let activeCall: (CallStarted & { source: CaptureSourceKind }) | null = null
let stopLiveStream: (() => void) | null = null

let lastCard: BubbleCard | null = null
let lastTail: 'left' | 'right' = 'left'
let bubbleHeight = BUBBLE_MIN_HEIGHT
let workspaceReady = false
let pendingWorkspaceTab: string | null = null
const COMPANION_HISTORY_LIMIT = 200
const companionHistory: CompanionEvent[] = []

let screenGuardTimer: ReturnType<typeof setInterval> | null = null
let screenGuardBusy = false
let lastScreenText: { text: string; at: number; source: 'screen' | 'clipboard' } | null = null
let screenSubmitInFlight = false
const screenAlertUntil = new Map<string, number>()

const meetingWatcher = new MeetingWatcher(onMeeting)

function errorOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// ---------------------------------------------------------------------------------------------
// Broadcasting to the renderer windows
// ---------------------------------------------------------------------------------------------
function windows(): BrowserWindow[] {
  return [mascotWindow, bubbleWindow, workspaceWindow].filter(
    (win): win is BrowserWindow =>
      win !== null && !win.isDestroyed() && !win.webContents.isDestroyed() && !win.webContents.isLoading(),
  )
}

function broadcast(channel: string, payload: unknown, only?: BrowserWindow[]): void {
  for (const win of only ?? windows()) {
    try {
      win.webContents.send(channel, payload)
    } catch {
      // window going away
    }
  }
}

/** Local, OS-side facts for the renderers. Never sent to the backend. */
function signal(value: SatyaSignal): void {
  if (value.kind === 'level' || value.kind === 'speech') {
    // 20 Hz loudness only matters to the mascot (nodding) and the live card.
    broadcast('satya:signal', value, windows().filter((w) => w !== workspaceWindow))
    return
  }
  broadcast('satya:signal', value)
}

function refreshTray(): void {
  const refreshable = tray as (ReturnType<typeof createTray> & { refreshMenu?: () => void }) | null
  refreshable?.refreshMenu?.()
}

function setStatus(text: string): void {
  statusLine = text
  refreshTray()
}

// ---------------------------------------------------------------------------------------------
// Mascot + bubble windows
// ---------------------------------------------------------------------------------------------
function pinMascotWindow(): void {
  if (!mascotWindow || mascotWindow.isDestroyed()) return
  try {
    mascotWindow.setAlwaysOnTop(true, 'screen-saver', 1)
    mascotWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  } catch {
    // races with Space changes are harmless
  }
}

/**
 * Hide Satya's windows from screenshots and screen sharing (on by default): a fraudster watching
 * your shared screen never sees the warning, and Screen Guard never reads Satya's own cards.
 * Turn it off in the tray to record a backup video of the demo.
 */
function applyContentProtection(): void {
  const hide = prefs.hide_from_capture !== false
  for (const win of [mascotWindow, bubbleWindow, workspaceWindow]) {
    if (win && !win.isDestroyed()) win.setContentProtection(hide)
  }
}

function showCompanionWindow(): void {
  pinMascotWindow()
  showMascotWindow(mascotWindow)
  startCursorFeed()
}

function ensureBubble(): BrowserWindow {
  if (bubbleWindow && !bubbleWindow.isDestroyed()) return bubbleWindow
  bubbleWindow = createBubbleWindow(preloadPath)
  bubbleWindow.setContentProtection(prefs.hide_from_capture !== false)
  bubbleWindow.on('closed', () => {
    bubbleWindow = null
  })
  return bubbleWindow
}

function placeBubbleWindow(): 'left' | 'right' {
  if (!mascotWindow || !bubbleWindow || mascotWindow.isDestroyed() || bubbleWindow.isDestroyed()) return lastTail
  const bounds = mascotWindow.getBounds() as Rect
  const area = workAreaFor(mascotWindow) as Rect
  const placement = placeBubble(bounds, area, { width: BUBBLE_WIDTH, height: bubbleHeight })
  bubbleWindow.setBounds({ x: placement.x, y: placement.y, width: BUBBLE_WIDTH, height: bubbleHeight })
  lastTail = placement.tail
  return placement.tail
}

function deliverCard(win: BrowserWindow, card: BubbleCard | null, tail: 'left' | 'right'): void {
  const payload = { card, tail }
  if (win.isDestroyed() || win.webContents.isDestroyed()) return
  const send = (): void => {
    if (win.isDestroyed() || win.webContents.isDestroyed()) return
    try {
      win.webContents.send('companion:card', payload)
    } catch {
      // ignore
    }
  }
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send)
  else send()
}

function showCard(card: BubbleCard): void {
  const sameCard = lastCard?.id === card.id
  lastCard = card
  const win = ensureBubble()
  win.setAlwaysOnTop(true, 'screen-saver', 1)
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  const tail = placeBubbleWindow()
  deliverCard(win, card, tail)
  if (sameCard && win.isVisible()) return
  // Passive cards never steal focus from the call window (Meet/Zoom keeps the keyboard).
  if (card.kind === 'live' || card.kind === 'toast' || card.kind === 'screen') win.showInactive()
  else win.show()
}

function hideCard(cardId?: string): void {
  if (cardId && lastCard?.id !== cardId) return
  // A hidden finding cannot be checked any more, so its text leaves memory at once.
  if (lastCard?.kind === 'screen') lastScreenText = null
  lastCard = null
  if (!bubbleWindow || bubbleWindow.isDestroyed()) return
  deliverCard(bubbleWindow, null, lastTail)
  bubbleWindow.hide()
}

function resizeBubble(height: number): void {
  // Cards may be taller than a fixed cap (the consent card is): fit them to the screen instead.
  const area = mascotWindow && !mascotWindow.isDestroyed() ? (workAreaFor(mascotWindow) as Rect) : null
  const cap = Math.min(BUBBLE_MAX_HEIGHT, area ? area.height - 16 : BUBBLE_MAX_HEIGHT)
  const next = Math.round(Math.min(Math.max(height, BUBBLE_MIN_HEIGHT), cap))
  if (next === bubbleHeight) return
  bubbleHeight = next
  if (lastCard) placeBubbleWindow()
}

function relayCardAction(cardId: string, actionId: string): void {
  if (!mascotWindow || mascotWindow.isDestroyed() || mascotWindow.webContents.isDestroyed()) return
  try {
    mascotWindow.webContents.send('companion:card-action', { card_id: cardId, action_id: actionId })
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------------------------------------
// Drag, click-through and the cursor feed
// ---------------------------------------------------------------------------------------------
let mouseIgnored = true
let manualClickThrough: boolean | null = null
let isDragging = false

function setClickThrough(through: boolean): void {
  manualClickThrough = through ? null : false
  applyMouseHitTest()
}

/** Linux: the window shape decides what takes clicks (see windows.ts). Menu open = whole window. */
let shapedAs = 'body'
let speaking = false
function applyLinuxShape(): void {
  if (!mascotWindow || mascotWindow.isDestroyed()) return
  const full = manualClickThrough === false || isDragging
  const want = full ? 'full' : speaking ? 'speech' : 'body'
  if (want === shapedAs) return
  shapedAs = want
  const b = mascotWindow.getBounds()
  const body = mascotHitRect(b)
  if (want === 'full') mascotWindow.setShape([{ x: 0, y: 0, width: b.width, height: b.height }])
  else if (want === 'speech') mascotWindow.setShape([body, { x: 10, y: 0, width: b.width - 20, height: Math.max(1, body.y) }])
  else mascotWindow.setShape([body])
}

function setSpeaking(value: boolean): void {
  speaking = value
  if (process.platform === 'linux') applyLinuxShape()
}

function applyMouseHitTest(point = screen.getCursorScreenPoint()): void {
  if (process.platform === 'linux') {
    applyLinuxShape()
    return
  }
  if (!mascotWindow || mascotWindow.isDestroyed() || isDragging) return
  const bounds = mascotWindow.getBounds()
  const inWindow =
    point.x >= bounds.x &&
    point.x <= bounds.x + bounds.width &&
    point.y >= bounds.y &&
    point.y <= bounds.y + bounds.height
  const shouldIgnore = manualClickThrough !== false && !inWindow
  if (shouldIgnore === mouseIgnored) return
  mouseIgnored = shouldIgnore
  if (shouldIgnore) mascotWindow.setIgnoreMouseEvents(true, { forward: true })
  else mascotWindow.setIgnoreMouseEvents(false)
}

function dragBy(dx: number, dy: number): void {
  isDragging = true
  if (!mascotWindow || mascotWindow.isDestroyed()) return
  if (mouseIgnored && process.platform !== 'linux') {
    mouseIgnored = false
    mascotWindow.setIgnoreMouseEvents(false)
  }
  const bounds = mascotWindow.getBounds()
  mascotWindow.setPosition(Math.round(bounds.x + dx), Math.round(bounds.y + dy))
  if (lastCard && bubbleWindow && !bubbleWindow.isDestroyed() && bubbleWindow.isVisible()) placeBubbleWindow()
}

function dragEnd(): void {
  isDragging = false
  manualClickThrough = null
  if (!mascotWindow || mascotWindow.isDestroyed()) return
  const snapped = snapToEdges(mascotWindow.getBounds() as Rect, workAreaFor(mascotWindow) as Rect)
  mascotWindow.setBounds({ x: snapped.x, y: snapped.y, width: snapped.width, height: snapped.height })
  prefs = writePrefs({ position: { x: snapped.x, y: snapped.y } })
  placeBubbleWindow()
  applyMouseHitTest()
}

function stopCursorFeed(): void {
  if (cursorTimer) clearInterval(cursorTimer)
  cursorTimer = null
}

/** 30 Hz while Satya is visible; the renderer only needs dx/dy and a near flag. */
function startCursorFeed(): void {
  stopCursorFeed()
  cursorTimer = setInterval(() => {
    const win = mascotWindow
    if (!win || win.isDestroyed() || !win.isVisible() || win.webContents.isDestroyed() || win.webContents.isLoading()) {
      return
    }
    const point = screen.getCursorScreenPoint()
    const bounds = win.getBounds()
    const dx = point.x - (bounds.x + bounds.width / 2)
    const dy = point.y - (bounds.y + bounds.height * 0.56)
    try {
      applyMouseHitTest(point)
    } catch {
      // ignore
    }
    try {
      win.webContents.send('companion:cursor', { dx, dy, near: Math.hypot(dx, dy) < 500 })
    } catch {
      // ignore
    }
  }, 33)
}

// ---------------------------------------------------------------------------------------------
// Capture window (hidden): created on the first call
// ---------------------------------------------------------------------------------------------
async function ensureCapture(): Promise<BrowserWindow> {
  if (captureWindow && !captureWindow.isDestroyed()) return captureWindow
  const win = createCaptureWindow(preloadPath)
  captureWindow = win
  win.on('closed', () => {
    if (captureWindow === win) captureWindow = null
  })
  registerCapture(win, {
    onStatus: onCaptureStatus,
    onLevel: (value) => signal({ kind: 'level', value }),
    onSpeech: (active) => signal({ kind: 'speech', active }),
    onUtterance: (index) => signal({ kind: 'transcribing', index }),
  })
  if (win.webContents.isLoading()) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 6000)
      win.webContents.once('did-finish-load', () => {
        clearTimeout(timer)
        resolve()
      })
    })
  }
  return win
}

function onCaptureStatus(status: CaptureStatus): void {
  signal({ kind: 'capture', ...status })
  if (status.state === 'capturing') {
    setStatus(activeCall?.source === 'replay' ? 'Listening · DEMO REPLAY' : 'Listening to the call')
  } else if (status.state === 'stopped') {
    if (activeCall) void stopCall()
  } else if (status.state === 'error') {
    // Fail closed: stop the call and go to sleep. The mascot shows why.
    void (async () => {
      await stopCall()
      await setUserMode('SLEEPING')
    })()
  }
}

// ---------------------------------------------------------------------------------------------
// Calls
// ---------------------------------------------------------------------------------------------
const FACE_LABELS = new Set(['no_signs', 'inconclusive', 'likely_synthetic'])
const FACE_PROBLEMS = new Set(['no_face', 'face_too_small', 'bad_lighting', 'too_short'])
const FACE_CUES = new Set(['blend', 'pulse', 'light', 'lipsync'])

/** Video check result for the live card: a label, never a score (makers never see scores). */
function onVideoEvent(event: LiveBusEvent): void {
  if (!activeCall || event.call_id !== activeCall.call_id) return
  if (event.type === 'status' && event.code === 'video_unavailable') {
    signal({
      kind: 'face',
      call_id: activeCall.call_id,
      face: { label: 'unavailable', problem: null, cues: [], windows: 0 },
    })
    return
  }
  if (event.type !== 'video' || typeof event.label !== 'string' || !FACE_LABELS.has(event.label)) return
  const problem = typeof event.problem === 'string' && FACE_PROBLEMS.has(event.problem) ? event.problem : null
  const cues = Array.isArray(event.cues) ? event.cues.filter((c): c is string => typeof c === 'string' && FACE_CUES.has(c)) : []
  signal({
    kind: 'face',
    call_id: activeCall.call_id,
    face: {
      label: event.label as FaceCheck['label'],
      problem: problem as FaceCheck['problem'],
      cues: cues as FaceCheck['cues'],
      windows: typeof event.window_index === 'number' ? event.window_index + 1 : 0,
    },
  })
}

function onLiveEvent(event: LiveBusEvent): void {
  if (event.type === 'video' || event.type === 'status') onVideoEvent(event)
  if (!activeCall || event.type !== 'transcript') return
  const e = event as Extract<LiveBusEvent, { type: 'transcript' }> & {
    chunk_index: number
    t_start_s: number
    text: string
  }
  if (e.call_id !== activeCall.call_id || !e.text) return
  signal({
    kind: 'caption',
    call_id: e.call_id,
    line: {
      id: `${e.call_id}_${e.chunk_index}`,
      text: e.text,
      t_start_s: e.t_start_s,
      t_end_s: typeof e.t_end_s === 'number' ? e.t_end_s : null,
      spans: Array.isArray(e.spans) ? e.spans : [],
      latency_ms: typeof e.latency_ms === 'number' ? e.latency_ms : null,
    },
  })
}

/** The presenter's replay clip: the one chosen in the tray, else the first the engine lists. */
function replayUrl(): string {
  const pick = prefs.replay_clip && replayClips.includes(prefs.replay_clip) ? prefs.replay_clip : null
  const name = pick ?? replayClips[0] ?? 'cfo_call_en.wav'
  return `${backend.baseUrl}/companion/replay/${encodeURIComponent(name)}`
}

async function refreshReplayClips(): Promise<void> {
  try {
    const body = (await fetch(`${backend.baseUrl}/companion/replays`, { signal: AbortSignal.timeout(3000) }).then((r) =>
      r.json(),
    )) as { clips?: unknown }
    replayClips = Array.isArray(body.clips) ? body.clips.filter((c): c is string => typeof c === 'string') : []
  } catch {
    replayClips = []
  }
  refreshTray()
}

/** Act as the person chosen in Settings (falls back to the engine's default demo identity). */
async function applyIdentity(userId: string | undefined): Promise<void> {
  if (!userId) return
  try {
    const person = (await backend.listEmployees()).find((e) => e.employee_id === userId)
    if (person) backend.setIdentity(person)
  } catch {
    // engine not up yet: applied again when it is ready
  }
}

function openLab(): void {
  void shell.openExternal(`${backend.baseUrl}/lab`)
}

function engineLabel(): string {
  const st = engineStatus
  if (!st) return 'Engine: looking…'
  const port = (() => {
    try {
      return new URL(st.url).port
    } catch {
      return ''
    }
  })()
  if (st.state === 'ready') return `Engine ready on :${port}${st.managed ? '' : ' (external)'}`
  if (st.state === 'failed') return 'Engine: not running — see Presenter ▸ engine log'
  return `Engine: ${st.detail.split('\n')[0]}`
}

backend.engineInfo = () =>
  engineStatus
    ? { state: engineStatus.state, url: engineStatus.url, managed: engineStatus.managed, detail: engineStatus.detail }
    : undefined

const ENGINE_WAIT_MS = 120_000

/** Before any engine call: wait out a start or restart instead of failing with a network error. */
backend.gate = async () => {
  const sup = engine
  if (!sup) return
  const now = sup.current()
  if (now.state === 'ready') return
  if (now.state === 'failed') throw new Error(engineProblem(now))
  signal({ kind: 'engine', state: now.state, detail: now.detail, waiting: true })
  const st = await sup.settled(ENGINE_WAIT_MS)
  if (st.state !== 'ready') throw new Error(st.state === 'failed' ? engineProblem(st) : 'My engine is still warming up. Try again in a moment.')
}

function engineProblem(st: EngineStatus): string {
  return `My engine is not running (${st.detail.split('\n')[0]}). Tray ▸ Presenter ▸ Restart the engine.`
}

/** Health for the Notebook checklist (the client attaches the supervisor's engine view). */
async function sendHealth(): Promise<void> {
  signal({ kind: 'health', health: await backend.healthInfo() })
}

function onEngineStatus(status: EngineStatus): void {
  const moved = status.url !== backend.baseUrl
  engineStatus = status
  backend.setBaseUrl(status.url)
  signal({ kind: 'engine', state: status.state, detail: status.detail })
  backend.lanReachable = !status.managed || prefs.phone_approvals === true || Boolean(process.env.SATYAPAN_ENGINE_HOST)
  broadcast('companion:engine', status)
  if (status.state === 'ready') {
    void applyIdentity(prefs.user_id)
    if (statusLine.startsWith('Engine') || statusLine.startsWith('Starting')) setStatus(USER_MODE_LABELS[userMode])
    void refreshReplayClips()
    void sendHealth()
  } else if (status.state !== 'probing') {
    void sendHealth()
    setStatus(status.state === 'failed' ? 'Engine not running' : 'Starting the engine…')
  }
  if (moved) backend.reconnect()
  refreshTray()
}

async function startCall(source: CaptureSourceKind): Promise<BridgeResult<CallStarted>> {
  if (userMode !== 'WATCHING') return { ok: false, error: 'Wake me up first, then I can listen.' }
  if (activeCall) return { ok: true, data: { call_id: activeCall.call_id, case_id: activeCall.case_id } }
  try {
    const state = await backend.getState()
    if (!state.consent_id) return { ok: false, error: 'Start watching first (consent is needed).' }
    const kind = source === 'replay' ? 'replay' : 'loopback'
    const language = prefs.call_language ?? 'en'
    const started = await backend.startCall(
      state.consent_id,
      kind,
      language === 'auto' ? undefined : language,
      kind === 'loopback' ? meetingWatcher.meeting?.app : undefined,
    )
    activeCall = { call_id: started.call_id, case_id: started.case_id, source: kind }
    stopLiveStream?.()
    stopLiveStream = backend.streamLive(started.call_id, onLiveEvent)
    const win = await ensureCapture()
    // The face check rides on the same yes, only if the video scope was agreed to.
    const video = kind === 'loopback' && scopes.video
    sendCaptureCommand(win, {
      action: 'start',
      call_id: started.call_id,
      source: kind,
      replay_url: kind === 'replay' ? replayUrl() : undefined,
      video,
      api_base: backend.baseUrl,
    })
    if (video) {
      signal({
        kind: 'face',
        call_id: started.call_id,
        face: { label: 'checking', problem: null, cues: [], windows: 0 },
      })
    }
    setStatus('Starting to listen…')
    return { ok: true, data: { call_id: started.call_id, case_id: started.case_id } }
  } catch (error) {
    activeCall = null
    return { ok: false, error: errorOf(error) }
  }
}

async function stopCall(): Promise<BridgeResult<null>> {
  const call = activeCall
  activeCall = null
  sendCaptureCommand(captureWindow, { action: 'stop' })
  stopLiveStream?.()
  stopLiveStream = null
  signal({ kind: 'level', value: 0 })
  if (!call) return { ok: true, data: null }
  try {
    await backend.stopCall(call.call_id)
  } catch {
    // The backend may already have dropped it; capture is stopped locally either way.
  }
  setStatus(userMode === 'WATCHING' ? 'Watching' : USER_MODE_LABELS[userMode])
  return { ok: true, data: null }
}

function onMeeting(meeting: MeetingInfo | null): void {
  signal({ kind: 'meeting', meeting })
  // The call window closed while we were listening: stop at once.
  if (!meeting && activeCall?.source === 'loopback') void stopCall()
}

// ---------------------------------------------------------------------------------------------
// Screen Guard + clipboard (on-device OCR; text checked by the local engine, never stored)
// ---------------------------------------------------------------------------------------------
function findingSignature(finding: ScreenFinding): string {
  return [
    ...finding.asks.map((a) => a.code),
    ...finding.unknown_accounts_masked,
    ...finding.vendors,
  ].join('|')
}

async function runScreenCheck(onDemand: boolean): Promise<BridgeResult<ScreenFinding>> {
  if (screenGuardBusy) return { ok: false, error: 'already reading the screen' }
  screenGuardBusy = true
  try {
    const text = await captureScreenText()
    const finding = await backend.textCheck(text, meetingWatcher.meeting?.app ?? null, 'screen')
    const signature = findingSignature(finding)
    if (!onDemand) {
      if (!finding.suspicious) return { ok: true, data: finding }
      if ((screenAlertUntil.get(signature) ?? 0) > Date.now()) return { ok: true, data: finding }
      screenAlertUntil.set(signature, Date.now() + SCREEN_ALERT_COOLDOWN_MS)
    }
    // Remember exactly the words this card is about, at the moment the card is signalled.
    // A later clean scan therefore never replaces the text behind a visible finding.
    lastScreenText = { text, at: Date.now(), source: 'screen' }
    signal({ kind: 'text_check', source: 'screen', finding, on_demand: onDemand })
    return { ok: true, data: finding }
  } catch (error) {
    return { ok: false, error: errorOf(error) }
  } finally {
    screenGuardBusy = false
  }
}

function startScreenGuard(): void {
  if (screenGuardTimer) return
  screenGuardTimer = setInterval(() => {
    if (userMode === 'WATCHING' && scopes.screen && mascotWindow?.isVisible()) void runScreenCheck(false)
  }, SCREEN_GUARD_MS)
}

function stopScreenGuard(): void {
  if (screenGuardTimer) clearInterval(screenGuardTimer)
  screenGuardTimer = null
  screenAlertUntil.clear()
}

/** Read the clipboard only on this request and check it. */
async function checkClipboardText(): Promise<BridgeResult<ScreenFinding>> {
  if (userMode !== 'WATCHING') return { ok: false, error: 'Wake me up first.' }
  const text = clipboard.readText()
  if (!text.trim()) return { ok: false, error: 'The clipboard is empty.' }
  try {
    const finding = await backend.textCheck(text, null, 'clipboard')
    lastScreenText = { text, at: Date.now(), source: 'clipboard' }
    signal({ kind: 'text_check', source: 'clipboard', finding, on_demand: true })
    return { ok: true, data: finding }
  } catch (error) {
    return { ok: false, error: errorOf(error) }
  }
}

/** "Check it properly": hand the last screen/clipboard text to the policy engine as evidence. */
async function submitLastScreenText(): Promise<BridgeResult<EvidenceResult>> {
  if (screenSubmitInFlight) return { ok: false, error: 'I am already checking that.' }
  const current = lastScreenText
  // A card that is still on screen stays actionable however long the user keeps it up;
  // the TTL is a backstop for text whose card is no longer showing.
  const cardStillUp = lastCard?.kind === 'screen'
  if (!current || (!cardStillUp && Date.now() - current.at > SCREEN_TEXT_TTL_MS)) {
    return { ok: false, error: 'That text is no longer with me. Run “Scan my screen” again and I will check it.' }
  }
  screenSubmitInFlight = true
  try {
    // The same path as a dropped file: hashed into a case, checked, and banded by the policy
    // engine, so the card that follows says Hold / Verify / nothing found, not just "saved".
    const name = current.source === 'clipboard' ? 'copied-text.txt' : 'screen-text.txt'
    const data = await backend.submitFile(name, 'text/plain', new TextEncoder().encode(current.text.slice(0, 20_000)), null)
    // Drop the text only after the engine accepted it, so a failed attempt can be retried
    // from the same card instead of leaving a dead button behind.
    if (lastScreenText?.text === current.text) lastScreenText = null
    return { ok: true, data }
  } catch (error) {
    return { ok: false, error: errorOf(error) }
  } finally {
    screenSubmitInFlight = false
  }
}

// ---------------------------------------------------------------------------------------------
// Modes
// ---------------------------------------------------------------------------------------------
function startWatchers(): void {
  if (scopes.meetings) meetingWatcher.start()
  else meetingWatcher.stop()
  if (scopes.screen) startScreenGuard()
  else stopScreenGuard()
}

function stopWatchers(): void {
  meetingWatcher.stop()
  stopScreenGuard()
  // Sleeping / Off / Quit drops the imported text; it never outlives the session.
  lastScreenText = null
}

async function setUserMode(mode: UserMode, nextScopes?: Scopes): Promise<BridgeResult<CompanionState>> {
  try {
    if (mode === 'WATCHING') {
      if (nextScopes) {
        scopes = { ...DEFAULT_SCOPES, ...nextScopes }
        prefs = writePrefs({ scopes })
      }
      let state = await backend.getState().catch(() => null)
      if (!state?.session_id) {
        const started = await backend.startSession('user_selected_loopback', 'Watching (consented)')
        state = started.state
      }
      userMode = 'WATCHING'
      consentedThisRun = true
      showCompanionWindow()
      startWatchers()
      setStatus('Watching')
      void sendHealth()
      return { ok: true, data: state }
    }

    // Sleeping / Off: stop everything first, then tell the backend.
    await stopCall()
    stopWatchers()
    userMode = mode
    try {
      await backend.stopSession()
    } catch {
      // Backend down: the local session is already off.
    }
    if (mode === 'OFF') {
      setTimeout(() => {
        if (userMode !== 'OFF') return
        stopCursorFeed()
        hideCard()
        hideWindow(mascotWindow)
      }, 1500)
    }
    setStatus(USER_MODE_LABELS[mode])
    const state = await backend.getState().catch(() => null)
    if (state) return { ok: true, data: state }
    return { ok: false, error: 'The engine is offline, so I went to sleep locally.' }
  } catch (error) {
    return { ok: false, error: errorOf(error) }
  }
}

function emergencyStop(): void {
  signal({ kind: 'hotkey', action: 'stop' })
  void setUserMode('SLEEPING')
}

/** Hide and Quit fail closed: stop the call, then `POST /companion/session/stop`. */
async function hideCompanion(): Promise<void> {
  await setUserMode('SLEEPING')
  stopCursorFeed()
  hideCard()
  hideWindow(mascotWindow)
}

async function quit(): Promise<void> {
  if (quitting) return
  quitting = true
  markAppQuitting()
  await Promise.race([
    (async () => {
      await stopCall()
      stopWatchers()
      await backend.stopSession().catch(() => undefined)
    })(),
    new Promise((resolve) => setTimeout(resolve, 800)),
  ])
  stopCursorFeed()
  backend.disconnect()
  await Promise.race([engine?.stop(), new Promise((resolve) => setTimeout(resolve, 3500))])
  for (const win of [mascotWindow, bubbleWindow, workspaceWindow, captureWindow]) {
    if (win && !win.isDestroyed()) {
      win.removeAllListeners('close')
      try {
        win.destroy()
      } catch {
        // ignore
      }
    }
  }
  app.exit(0)
}

// ---------------------------------------------------------------------------------------------
// Notebook
// ---------------------------------------------------------------------------------------------
function sendWorkspaceNavigation(): void {
  if (!pendingWorkspaceTab || !workspaceReady || !workspaceWindow || workspaceWindow.isDestroyed()) return
  try {
    workspaceWindow.webContents.send('companion:navigate-workspace', pendingWorkspaceTab)
    pendingWorkspaceTab = null
  } catch {
    // ignore
  }
}

function openWorkspace(tab?: string): void {
  pendingWorkspaceTab = tab ?? null
  if (process.platform === 'darwin') app.dock?.show()
  if (!workspaceWindow || workspaceWindow.isDestroyed()) {
    workspaceReady = false
    const win = createWorkspaceWindow(preloadPath)
    win.setContentProtection(prefs.hide_from_capture !== false)
    workspaceWindow = win
    win.on('closed', () => {
      if (workspaceWindow === win) workspaceWindow = null
      workspaceReady = false
      if (process.platform === 'darwin') app.dock?.hide()
    })
    win.webContents.on('did-start-loading', () => {
      workspaceReady = false
    })
    return
  }
  if (workspaceWindow.isMinimized()) workspaceWindow.restore()
  workspaceWindow.show()
  workspaceWindow.focus()
  sendWorkspaceNavigation()
}

// ---------------------------------------------------------------------------------------------
// Hotkeys
// ---------------------------------------------------------------------------------------------
function wakeOrSleep(): void {
  if (userMode === 'WATCHING') {
    signal({ kind: 'hotkey', action: 'stop' })
    void setUserMode('SLEEPING')
    return
  }
  showCompanionWindow()
  if (consentedThisRun) void setUserMode('WATCHING', scopes).then(() => signal({ kind: 'hotkey', action: 'wake' }))
  else signal({ kind: 'hotkey', action: 'wake' })
}

function registerShortcuts(): void {
  const bind = (accelerator: string, run: () => void): void => {
    try {
      globalShortcut.register(accelerator, run)
    } catch {
      // taken by another app: the menu and tray still work
    }
  }
  bind('CommandOrControl+Shift+S', wakeOrSleep)
  // Emergency brake: stop listening and reading, from any state.
  bind('CommandOrControl+Shift+.', emergencyStop)
  bind('CommandOrControl+Shift+U', () => openWorkspace())
  bind('CommandOrControl+Shift+L', () => {
    showCompanionWindow()
    signal({ kind: 'hotkey', action: 'listen' })
  })
  bind('CommandOrControl+Shift+K', () => {
    showCompanionWindow()
    signal({ kind: 'hotkey', action: 'scan' })
  })
  bind('CommandOrControl+Shift+Y', () => {
    showCompanionWindow()
    void checkClipboardText().then((result) => {
      if (!result.ok) signal({ kind: 'hotkey', action: 'clipboard' })
    })
  })
  // Presenter: the investigator's view of the same engine (cases, heatmaps, court report).
  bind('CommandOrControl+Shift+F', openLab)
  // Presenter fallback: play the labelled demo recording through the real pipeline.
  bind('CommandOrControl+Shift+D', () => {
    showCompanionWindow()
    signal({ kind: 'hotkey', action: 'replay' })
  })
}

function handleEvent(event: CompanionEvent): void {
  if (event.type === 'alert.raised' && event.payload.band) setStatus(`Alert · ${event.payload.band}`)
  companionHistory.push(event)
  if (companionHistory.length > COMPANION_HISTORY_LIMIT) companionHistory.shift()
  broadcast('companion:event', event)
}

// ---------------------------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------------------------
const hasLock = app.requestSingleInstanceLock()
if (!hasLock) {
  console.warn('[Satya] Another instance is already running; showing it instead.')
  app.quit()
} else {
  app.on('second-instance', () => {
    showCompanionWindow()
    mascotWindow?.show()
  })

  void app.whenReady().then(() => {
    ipcMain.on('companion:workspace-ready', (event) => {
      if (event.sender !== workspaceWindow?.webContents) return
      // The Notebook may have opened after an alert or call. Replay the bounded history so
      // its "Last alert", Timeline and live state match what Satya actually did.
      for (const item of companionHistory) {
        event.sender.send('companion:event', item)
      }
      const pack = lastReportPack()
      if (pack) event.sender.send('companion:report-pack', pack)
      workspaceReady = true
      sendWorkspaceNavigation()
    })
    if (process.platform === 'darwin') app.dock?.hide()
    app.setAppUserModelId('in.example.satyapan.companion')
    prefs = readPrefs()
    scopes = { ...DEFAULT_SCOPES, ...(prefs.scopes ?? {}) }
    const phoneBase = (backend.config().oob_url ?? backend.baseUrl).replace(/\/oob\/?$/, '')
    console.log(
      `[Satya] phone pages: ${phoneBase}/mobile · ${phoneBase}/check · ${phoneBase}/oob`,
    )

    mascotWindow = createMascotWindow({
      preloadPath,
      prefs,
      onCompanionHidden: () => {
        stopCursorFeed()
        void setUserMode('SLEEPING')
      },
    })
    mascotWindow.on('closed', () => {
      mascotWindow = null
    })
    mascotWindow.on('blur', pinMascotWindow)
    mascotWindow.on('focus', pinMascotWindow)
    mascotWindow.on('show', startCursorFeed)
    mascotWindow.on('hide', stopCursorFeed)
    screen.on('display-added', pinMascotWindow)
    screen.on('display-removed', pinMascotWindow)
    screen.on('display-metrics-changed', pinMascotWindow)
    pinMascotWindow()

    mascotWindow.webContents.on('context-menu', (_event, params) => {
      const watching = userMode === 'WATCHING'
      const menu = Menu.buildFromTemplate([
        { label: `Satya · ${statusLine}`, enabled: false },
        { type: 'separator' },
        watching
          ? { label: 'Sleep (⌘⇧.)', click: () => void setUserMode('SLEEPING') }
          : { label: 'Wake up', click: wakeOrSleep },
        ...(watching
          ? [
              activeCall
                ? { label: 'Stop listening', click: () => void stopCall() }
                : { label: 'Listen to a call now', click: () => signal({ kind: 'hotkey', action: 'listen' }) },
              { label: 'Scan my screen now', click: () => signal({ kind: 'hotkey', action: 'scan' }) },
              { label: 'Check what I copied', click: () => void checkClipboardText() },
              { label: 'Play the demo call (replay)', click: () => signal({ kind: 'hotkey', action: 'replay' }) },
            ]
          : []),
        { label: 'Open Notebook', click: () => openWorkspace() },
        { type: 'separator' },
        { label: 'Turn off', click: () => void setUserMode('OFF') },
        { label: 'Quit Satya', click: () => void quit() },
      ])
      menu.popup({ window: mascotWindow ?? undefined, x: params.x, y: params.y })
    })

    bubbleWindow = createBubbleWindow(preloadPath)
    bubbleWindow.on('closed', () => {
      bubbleWindow = null
    })
    applyContentProtection()

    registerIpc({
      backend,
      getCompanion: () => mascotWindow,
      openWorkspace,
      hideCompanion,
      quit,
      setClickThrough,
      setSpeaking,
      dragBy,
      dragEnd,
      showCard,
      hideCard,
      relayCardAction,
      resizeBubble,
      setUserMode,
      getUserMode: () => userMode,
      getActiveCallId: () => activeCall?.call_id ?? null,
      startCall,
      stopCall,
      scanScreen: () => runScreenCheck(true),
      checkClipboardText,
      submitLastScreenText,
      setScopes: async (next) => {
        scopes = { ...DEFAULT_SCOPES, ...next }
        prefs = writePrefs({ scopes })
        if (userMode === 'WATCHING') startWatchers()
        return { ok: true, data: scopes }
      },
      getPrefs: () => prefs,
      setPrefs: (patch) => {
        prefs = writePrefs(patch)
        if (patch.user_id) void applyIdentity(patch.user_id)
        if (patch.position && mascotWindow) mascotWindow.setPosition(patch.position.x, patch.position.y)
        if (patch.hide_from_capture !== undefined) applyContentProtection()
        return prefs
      },
      openExternal: async (url) => {
        await shell.openExternal(url)
      },
    })

    tray = createTray({
      showCompanion: showCompanionWindow,
      hideCompanion: () => void hideCompanion(),
      openWorkspace: () => openWorkspace(),
      quit: () => void quit(),
      statusLabel: () => statusLine,
      getMode: () => userMode,
      setMode: (mode) => {
        if (mode === 'WATCHING') wakeOrSleep()
        else void setUserMode(mode)
      },
      toggleVisible: () => {
        if (mascotWindow?.isVisible()) void hideCompanion()
        else showCompanionWindow()
      },
      isVisible: () => Boolean(mascotWindow?.isVisible()),
      inCall: () => activeCall !== null,
      listenNow: () => {
        showCompanionWindow()
        signal({ kind: 'hotkey', action: 'listen' })
      },
      stopListening: () => void stopCall(),
      playDemoCall: () => {
        showCompanionWindow()
        signal({ kind: 'hotkey', action: 'replay' })
      },
      scanScreen: () => {
        showCompanionWindow()
        signal({ kind: 'hotkey', action: 'scan' })
      },
      checkClipboard: () => void checkClipboardText(),
      hideFromCapture: () => prefs.hide_from_capture !== false,
      toggleHideFromCapture: () => {
        prefs = writePrefs({ hide_from_capture: prefs.hide_from_capture === false })
        applyContentProtection()
        refreshTray()
      },
      engineLabel,
      openLab,
      restartEngine: () => {
        void engine?.restart()
      },
      openEngineLog: () => {
        const log = engineStatus?.logPath ?? join(app.getPath('logs'), 'engine.log')
        void shell.openPath(log)
      },
      sampleCases: () => prefs.sample_cases === true,
      toggleSampleCases: () => {
        prefs = writePrefs({ sample_cases: prefs.sample_cases !== true })
        refreshTray()
        if (engineStatus?.managed) void engine?.restart()
      },
      phoneApprovals: () => prefs.phone_approvals === true,
      togglePhoneApprovals: () => {
        prefs = writePrefs({ phone_approvals: prefs.phone_approvals !== true })
        refreshTray()
        if (engineStatus?.managed) void engine?.restart()
      },
      replayClips: () => replayClips,
      replayClip: () => (prefs.replay_clip && replayClips.includes(prefs.replay_clip) ? prefs.replay_clip : replayClips[0] ?? null),
      setReplayClip: (name: string) => {
        prefs = writePrefs({ replay_clip: name })
        refreshTray()
      },
    })

    registerShortcuts()

    engine = new EngineSupervisor({
      preferredUrl: process.env.SATYAPAN_API_URL ?? 'http://127.0.0.1:8000',
      logDir: app.getPath('logs'),
      searchFrom: [app.getAppPath(), process.cwd(), process.resourcesPath ?? ''].filter(Boolean),
      onStatus: onEngineStatus,
      host: () => (prefs.phone_approvals ? '0.0.0.0' : process.env.SATYAPAN_ENGINE_HOST ?? '127.0.0.1'),
      sampleCases: () => prefs.sample_cases === true,
    })
    void engine.start()

    void backend.connect({
      onEvent: handleEvent,
      onConnection: (status) => {
        broadcast('companion:connection', status)
        if (!status.connected) {
          if (engineStatus?.state === 'ready') setStatus('Engine reconnecting…')
        } else if (statusLine.startsWith('Engine')) setStatus(USER_MODE_LABELS[userMode])
      },
      onTrayRequest: () => undefined,
      onHotkey: () => undefined,
    })
  })

  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
    process.on(sig, () => void quit())
  }
  app.on('activate', showCompanionWindow)
  app.on('window-all-closed', () => {
    // Tray app: keep running until the user chooses Quit.
  })
  app.on('before-quit', (event) => {
    if (quitting) return
    event.preventDefault()
    void quit()
  })
  app.on('will-quit', () => {
    stopCursorFeed()
    globalShortcut.unregisterAll()
  })
}
