/**
 * The local engine, owned by the app.
 *
 * Satya used to need a second terminal (`make run`) before the app was useful; if that server
 * was missing, crashed or sat on another port, the mascot went quiet. The supervisor removes
 * that step:
 *
 *  1. An engine that already answers on the preferred URL is used as is (a developer's
 *     `make run`, or SATYAPAN_API_URL pointing elsewhere). It is never killed by the app.
 *  2. Otherwise the app starts one: the project's own virtualenv if present, else `uv run`, else
 *     the system Python. If the preferred port is taken by something else, a free port is used.
 *  3. It waits for `/companion/health`, then reports `ready`. A crash is restarted with backoff;
 *     repeated crashes stop with the last lines of the log, never a silent fake.
 *  4. Quit stops the engine it started (and only that one).
 *
 * The engine listens on 127.0.0.1 unless the presenter lets phones on the same Wi-Fi reach the
 * approver page (Presenter ▸ Phone approvals). Nothing here talks to the internet.
 */

import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, type WriteStream } from 'node:fs'
import { createServer } from 'node:net'
import { delimiter, dirname, join, resolve } from 'node:path'
import { getLocalIp } from './backend'

export type EngineState = 'probing' | 'starting' | 'ready' | 'restarting' | 'failed' | 'stopped'

export interface EngineStatus {
  state: EngineState
  /** Base URL the app talks to (changes only if the preferred port was taken). */
  url: string
  /** True when this app started the engine (and will stop it on quit). */
  managed: boolean
  /** One line for the tray and the setup checklist. */
  detail: string
  /** Seconds since the start was requested (for the "warming up" hint). */
  elapsed_s?: number
  logPath?: string
}

export interface EngineOptions {
  preferredUrl: string
  logDir: string
  /** Directories to search (upwards) for the project root. */
  searchFrom: string[]
  onStatus: (status: EngineStatus) => void
  /** Interface to bind: 127.0.0.1 (default), or 0.0.0.0 so an approver's phone on the same
   * Wi-Fi can open the confirmation page. Read at every (re)start. */
  host?: () => string
  /** Load the sample cases (data/demo/cases) into the Notebook; off = a clean desk. */
  sampleCases?: () => boolean
  /** Overrides for tests. */
  fetchImpl?: typeof fetch
  readyTimeoutMs?: number
}

const HEALTH_PATH = '/companion/health'
const READY_TIMEOUT_MS = 180_000 // first start on a cold laptop imports torch / onnxruntime
const POLL_MS = 500
const MAX_RESTARTS = 4
const RESTART_WINDOW_MS = 5 * 60_000
const LOG_MAX_BYTES = 2 * 1024 * 1024

/** Find the repository / bundle root: the folder holding pyproject.toml and src/satyapan. */
export function findProjectRoot(searchFrom: string[], env = process.env): string | null {
  const candidates = [env.SATYAPAN_ROOT, ...searchFrom].filter((p): p is string => Boolean(p))
  for (const start of candidates) {
    let dir = resolve(start)
    for (let depth = 0; depth < 8; depth += 1) {
      if (existsSync(join(dir, 'pyproject.toml')) && existsSync(join(dir, 'src', 'satyapan'))) return dir
      const parent = dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  }
  return null
}

function onPath(command: string, env = process.env): string | null {
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : ['']
  for (const dir of (env.PATH ?? '').split(delimiter)) {
    if (!dir) continue
    for (const ext of exts) {
      const candidate = join(dir, command + ext)
      if (existsSync(candidate)) return candidate
    }
  }
  return null
}

export interface Launcher {
  command: string
  args: string[]
  label: string
}

/** How to start the engine on this machine, in order of preference. */
export function chooseLauncher(root: string, port: number, env = process.env, host = '127.0.0.1'): Launcher | null {
  const serve = ['-m', 'uvicorn', '--app-dir', 'src', 'satyapan.api.app:app', '--host', host, '--port', String(port)]
  const venvPython =
    process.platform === 'win32' ? join(root, '.venv', 'Scripts', 'python.exe') : join(root, '.venv', 'bin', 'python')
  if (env.SATYAPAN_PYTHON) return { command: env.SATYAPAN_PYTHON, args: serve, label: 'SATYAPAN_PYTHON' }
  if (existsSync(venvPython)) return { command: venvPython, args: serve, label: 'project virtualenv' }
  const uv = onPath('uv', env)
  if (uv) return { command: uv, args: ['run', '--frozen', 'python', ...serve], label: 'uv' }
  for (const name of ['python3', 'python']) {
    const python = onPath(name, env)
    if (python) return { command: python, args: serve, label: name }
  }
  return null
}

/** A free localhost port (the OS picks it). */
export function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer()
    server.unref()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => (typeof address === 'object' && address ? resolvePort(address.port) : reject(new Error('no port'))))
    })
  })
}

function portOf(url: string): number {
  try {
    const parsed = new URL(url)
    return parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80
  } catch {
    return 8000
  }
}

function tail(path: string, lines = 6): string {
  try {
    return readFileSync(path, 'utf8').trimEnd().split('\n').slice(-lines).join('\n')
  } catch {
    return ''
  }
}

export class EngineSupervisor {
  private child: ChildProcess | null = null
  private log: WriteStream | null = null
  private status: EngineStatus
  private stopping = false
  private restarts: number[] = []
  private startedAt = 0
  private waiters: Array<() => void> = []
  private readonly fetchImpl: typeof fetch
  private readonly logPath: string

  constructor(private readonly options: EngineOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch
    this.logPath = join(options.logDir, 'engine.log')
    this.status = { state: 'probing', url: options.preferredUrl.replace(/\/$/, ''), managed: false, detail: 'Looking for the local engine' }
  }

  current(): EngineStatus {
    return { ...this.status }
  }

  private emit(patch: Partial<EngineStatus>): void {
    this.status = {
      ...this.status,
      ...patch,
      logPath: this.status.managed || patch.managed ? this.logPath : undefined,
      elapsed_s: this.startedAt ? Math.round((Date.now() - this.startedAt) / 1000) : undefined,
    }
    this.options.onStatus(this.current())
    if (this.status.state === 'ready' || this.status.state === 'failed' || this.status.state === 'stopped') {
      const waiting = this.waiters.splice(0)
      for (const wake of waiting) wake()
    }
  }

  /** Resolve once the engine is ready, has failed or stopped (or after `timeoutMs`). */
  settled(timeoutMs: number): Promise<EngineStatus> {
    const s = this.status.state
    if (s === 'ready' || s === 'failed' || s === 'stopped') return Promise.resolve(this.current())
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(this.current()), timeoutMs)
      this.waiters.push(() => {
        clearTimeout(timer)
        resolve(this.current())
      })
    })
  }

  /** What answers at `url`: our engine, something else, or nothing. */
  async probe(url: string, timeoutMs = 1500): Promise<'satyapan' | 'other' | 'none'> {
    try {
      const response = await this.fetchImpl(`${url}${HEALTH_PATH}`, { signal: AbortSignal.timeout(timeoutMs) })
      if (!response.ok) return 'other'
      const body = (await response.json().catch(() => null)) as { policy_authority?: string } | null
      return body?.policy_authority === 'satyapan.policy' ? 'satyapan' : 'other'
    } catch {
      return 'none'
    }
  }

  /** Resolve the engine URL once it answers; never throws (the status says what went wrong). */
  async start(): Promise<EngineStatus> {
    this.stopping = false
    this.startedAt = Date.now()
    const preferred = this.options.preferredUrl.replace(/\/$/, '')
    const found = await this.probe(preferred)
    if (found === 'satyapan') {
      this.emit({ state: 'ready', url: preferred, managed: false, detail: 'Connected to a running engine' })
      return this.current()
    }
    if (process.env.SATYAPAN_API_URL) {
      // An explicit URL is the operator's choice: wait for it, never start a second engine.
      this.emit({ state: 'starting', url: preferred, managed: false, detail: `Waiting for ${preferred}` })
      return this.waitReady(preferred, false)
    }
    const port = found === 'none' ? portOf(preferred) : await freePort()
    return this.spawnEngine(port)
  }

  private openLog(): WriteStream {
    mkdirSync(this.options.logDir, { recursive: true })
    try {
      if (statSync(this.logPath).size > LOG_MAX_BYTES) renameSync(this.logPath, `${this.logPath}.1`)
    } catch {
      // no log yet
    }
    const stream = createWriteStream(this.logPath, { flags: 'a' })
    stream.write(`\n--- engine start ${new Date().toISOString()} ---\n`)
    return stream
  }

  private async spawnEngine(port: number): Promise<EngineStatus> {
    const url = `http://127.0.0.1:${port}`
    const root = findProjectRoot(this.options.searchFrom)
    if (!root) {
      this.emit({
        state: 'failed',
        url,
        managed: false,
        detail: 'Engine files not found. Set SATYAPAN_ROOT to the Satyapan folder, or start it with `make run`.',
      })
      return this.current()
    }
    const host = this.options.host?.() ?? '127.0.0.1'
    const launcher = chooseLauncher(root, port, process.env, host)
    if (!launcher) {
      this.emit({ state: 'failed', url, managed: false, detail: 'Python not found. Install uv (or Python 3.11+) and run `make sync`.' })
      return this.current()
    }
    this.log?.end()
    this.log = this.openLog()
    this.log.write(`root=${root}\nlauncher=${launcher.label}: ${launcher.command} ${launcher.args.join(' ')}\n`)
    this.emit({ state: 'starting', url, managed: true, detail: `Starting the engine (${launcher.label})` })
    const child = spawn(launcher.command, launcher.args, {
      cwd: root,
      env: {
        ...process.env,
        PYTHONUNBUFFERED: '1',
        SATYAPAN_WARMUP: process.env.SATYAPAN_WARMUP ?? '1',
        SATYAPAN_PARENT_PID: String(process.pid),
        // Your own team from `make demo-team` (the fictional demo company otherwise).
        ...(existsSync(join(root, '.cache', 'team', 'employees.csv')) && !process.env.SATYAPAN_EMPLOYEES_CSV
          ? { SATYAPAN_EMPLOYEES_CSV: join(root, '.cache', 'team', 'employees.csv') }
          : {}),
        // Phone alerts from `make demo-phone` (ntfy push / SMS to the approver on file).
        ...(existsSync(join(root, '.cache', 'team', 'alerts.json')) && !process.env.SATYAPAN_ALERTS_FILE
          ? { SATYAPAN_ALERTS_FILE: join(root, '.cache', 'team', 'alerts.json') }
          : {}),
        ...(host !== '127.0.0.1' && !process.env.SATYAPAN_PHONE_URL
          ? { SATYAPAN_PHONE_URL: `http://${getLocalIp()}:${port}` }
          : {}),
        SATYAPAN_SAMPLE_CASES: this.options.sampleCases?.() ? 'on' : process.env.SATYAPAN_SAMPLE_CASES ?? 'off',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    this.child = child
    // However the app ends (quit, crash, SIGTERM), the engine it started ends with it. The
    // engine also watches SATYAPAN_PARENT_PID itself, which covers a hard kill of the app.
    const reap = (): void => {
      if (child.exitCode === null) {
        try {
          child.kill('SIGTERM')
        } catch {
          // already gone
        }
      }
    }
    process.once('exit', reap)
    child.once('exit', () => process.removeListener('exit', reap))
    child.stdout?.on('data', (chunk) => this.log?.write(chunk))
    child.stderr?.on('data', (chunk) => this.log?.write(chunk))
    child.on('error', (error) => this.log?.write(`spawn error: ${error.message}\n`))
    child.on('exit', (code, sig) => {
      this.log?.write(`engine exited code=${code} signal=${sig}\n`)
      if (this.child === child) this.child = null
      if (!this.stopping) void this.onCrash(port)
    })
    return this.waitReady(url, true)
  }

  private async waitReady(url: string, managed: boolean): Promise<EngineStatus> {
    const deadline = Date.now() + (this.options.readyTimeoutMs ?? READY_TIMEOUT_MS)
    let beat = 0
    while (Date.now() < deadline && !this.stopping) {
      if (managed && !this.child) return this.current() // exited; onCrash decides
      if ((await this.probe(url, 1200)) === 'satyapan') {
        const lan = managed && (this.options.host?.() ?? '127.0.0.1') !== '127.0.0.1'
      this.emit({
        state: 'ready',
        url,
        managed,
        detail: managed ? `Engine running (started by Satya${lan ? ', phones on this Wi-Fi can reach it' : ''})` : 'Connected',
      })
        return this.current()
      }
      beat += 1
      if (beat % 6 === 0) this.emit({ detail: managed ? 'Warming up the engine' : `Waiting for ${url}` })
      await new Promise((r) => setTimeout(r, POLL_MS))
    }
    if (!this.stopping) {
      const why = managed ? tail(this.logPath) : ''
      this.emit({ state: 'failed', detail: `The engine did not answer in time.${why ? `\n${why}` : ''}` })
      if (managed) {
        this.stopping = true // a deliberate kill, not a crash to restart
        void this.killChild()
      }
    }
    return this.current()
  }

  private async onCrash(port: number): Promise<void> {
    const now = Date.now()
    this.restarts = [...this.restarts.filter((t) => now - t < RESTART_WINDOW_MS), now]
    if (this.restarts.length > MAX_RESTARTS) {
      this.emit({ state: 'failed', detail: `The engine keeps stopping.\n${tail(this.logPath)}` })
      return
    }
    const delay = 1000 * 2 ** (this.restarts.length - 1)
    this.emit({ state: 'restarting', detail: `Engine stopped; restarting in ${Math.round(delay / 1000)} s` })
    await new Promise((r) => setTimeout(r, delay))
    if (this.stopping) return
    this.startedAt = Date.now()
    const free = (await this.probe(`http://127.0.0.1:${port}`, 800)) === 'none'
    await this.spawnEngine(free ? port : await freePort())
  }

  /** Restart on request (tray). An external engine is only re-probed, never touched. */
  async restart(): Promise<EngineStatus> {
    this.restarts = []
    if (this.child) {
      this.stopping = true
      await this.killChild()
    }
    return this.start()
  }

  private killChild(): Promise<void> {
    const child = this.child
    this.child = null
    if (!child || child.exitCode !== null) return Promise.resolve()
    return new Promise((done) => {
      const timer = setTimeout(() => {
        try {
          if (process.platform === 'win32' && child.pid) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'])
          else child.kill('SIGKILL')
        } catch {
          // already gone
        }
        done()
      }, 3000)
      child.once('exit', () => {
        clearTimeout(timer)
        done()
      })
      try {
        child.kill('SIGTERM')
      } catch {
        clearTimeout(timer)
        done()
      }
    })
  }

  /** Stop the engine this app started. Safe to call twice. */
  async stop(): Promise<void> {
    this.stopping = true
    await this.killChild()
    this.log?.end()
    this.log = null
    if (this.status.managed) this.emit({ state: 'stopped', detail: 'Engine stopped' })
  }
}
