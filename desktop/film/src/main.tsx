import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import SatyaSprite, { type SatyaHandle } from '@/satya/SatyaSprite'
import type { Emote, SatyaPose } from '@/satya/engine'

import { clamp01, easeInOut, easeOut, keys, prog, rise, spring, window as win, wobble } from './anim'
import { C, FONT, H, W } from './theme'

export const D = 55 // seconds; the film loops seamlessly (it starts and ends on empty paper)

// ------------------------------------------------------------------------------ clock
function useClock(): number {
  const start = Number(new URLSearchParams(location.search).get('t') ?? 0)
  const [t, setT] = useState(start)
  useEffect(() => {
    const t0 = performance.now()
    let raf = 0
    const loop = (now: number): void => {
      flushSync(() => setT((start + (now - t0) / 1000) % D))
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    ;(window as unknown as { __filmReady: boolean }).__filmReady = true
    return () => cancelAnimationFrame(raf)
  }, [start])
  return t
}

// ------------------------------------------------------------------------------ satya
const MOVES = [4.6, 15, 22, 32, 40, 46, 51] // when Satya travels to the next spot (0.9 s)
const SX: Array<[number, number]> = [[0, 960], [4.6, 960], [5.5, 1650], [15, 1650], [15.9, 1715], [22, 1715], [22.9, 1040], [32, 1040], [32.9, 1735], [40, 1735], [40.9, 560], [46, 560], [46.9, 1570], [51, 1570], [51.9, 960]]
const SY: Array<[number, number]> = [[0, 455], [4.6, 455], [5.5, 800], [15, 800], [15.9, 700], [22, 700], [22.9, 760], [32, 760], [32.9, 850], [40, 850], [40.9, 640], [46, 640], [46.9, 600], [51, 600], [51.9, 425]]
const SS: Array<[number, number]> = [[0, 1.3], [4.6, 1.3], [5.5, 0.82], [15, 0.82], [15.9, 0.78], [22, 0.78], [22.9, 0.6], [32, 0.6], [32.9, 0.48], [40, 0.48], [40.9, 1.0], [46, 1.0], [46.9, 1.0], [51, 1.0], [51.9, 1.12]]

function poseAt(t: number): SatyaPose {
  if (t < 1.0) return 'sleep'
  if (t < 5) return 'idle'
  if (t < 15) return 'listen'
  if (t < 16.3) return 'think'
  if (t < 18.1) return 'alert'
  if (t < 22) return 'hold'
  if (t < 28.4) return 'verify'
  if (t < 32) return 'relief'
  if (t < 40) return 'think'
  if (t < 46) return 'write'
  if (t < 53.4) return 'idle'
  return 'sleep'
}

const ACCENT_AT: Array<[number, number, string]> = [
  [0, 5, C.peach], [5, 16.3, C.teal], [16.3, 18.1, C.amber], [18.1, 28.4, C.coral],
  [28.4, 32, C.green], [32, 40, C.teal], [40, 46, C.lavender], [46, 55, C.peach],
]

const EMOTES: Array<[number, Emote]> = [
  [1.0, 'wake'], [2.2, 'wave'], [10.3, 'notice'], [13.5, 'startle'], [18.2, 'startle'],
  [28.5, 'celebrate'], [36.7, 'notice'], [47.0, 'nod'], [51.5, 'wave'],
  ...MOVES.map((m): [number, Emote] => [m, 'hop']),
]

function Satya({ t }: { t: number }): JSX.Element {
  const ref = useRef<SatyaHandle>(null)
  const prev = useRef(t)
  useEffect(() => {
    const a = prev.current
    for (const [at, emote] of EMOTES) {
      if ((a < at && at <= t) || (t < a && (at > a || at <= t))) ref.current?.play(emote)
    }
    prev.current = t
  }, [t])
  const x = keys(t, SX)
  const hop = MOVES.reduce((acc, m) => acc - Math.sin(Math.PI * prog(t, m, 0.9)) * 46, 0)
  const y = keys(t, SY) + hop
  const s = keys(t, SS)
  const opacity = Math.min(easeInOut(t / 0.7), easeInOut((54.9 - t) / 0.8))
  const level = t > 6 && t < 15 ? clamp01(0.35 + 0.45 * Math.abs(wobble(t * 2.2, 3))) : 0
  const look = t >= 5 && t < 15 ? { dx: -0.8, dy: 0.1, near: false }
    : t >= 22 && t < 32 ? { dx: 0.9, dy: -0.1, near: false }
    : t >= 32 && t < 40 ? { dx: -0.9, dy: -0.2, near: false }
    : t >= 40 && t < 46 ? { dx: 0.7, dy: 0, near: false }
    : { dx: 0, dy: 0, near: false }
  const SIZE = 360
  return (
    <>
      {ACCENT_AT.map(([a, b, color]) => (
        <div key={a} style={{
          position: 'absolute', left: x - 330 * s, top: y - 300 * s, width: 660 * s, height: 600 * s,
          borderRadius: '50%', background: `radial-gradient(closest-side, ${color}55, ${color}00)`,
          opacity: win(t, a, b, 0.6) * opacity, pointerEvents: 'none',
        }} />
      ))}
      <div style={{
        position: 'absolute', left: x - SIZE / 2, top: y - SIZE / 2, width: SIZE, height: SIZE,
        transform: `scale(${s})`, opacity,
      }}>
        <SatyaSprite ref={ref} pose={poseAt(t)} size={SIZE} level={level} look={look} seed={11} />
      </div>
    </>
  )
}

// ------------------------------------------------------------------------------ chrome
function fade(o: number, r: { opacity: number; transform: string }): CSSProperties {
  return { opacity: o * r.opacity, transform: r.transform }
}

const card: CSSProperties = {
  position: 'absolute', background: C.card, borderRadius: 28,
  border: `1px solid ${C.line}`,
  boxShadow: '0 34px 90px rgba(42,34,56,0.13), 0 3px 10px rgba(42,34,56,0.06)',
}

const loopWobble = (t: number, seed: number): number => {
  const a = (2 * Math.PI * t) / D
  return Math.sin(a + seed * 1.3) * 0.6 + Math.sin(2 * a + seed * 2.1) * 0.4
}

function Backdrop({ t }: { t: number }): JSX.Element {
  const wobble = loopWobble
  return (
    <>
      <div style={{ position: 'absolute', inset: 0, background: C.paper }} />
      <div style={{
        position: 'absolute', left: -420 + wobble(t, 1) * 70, top: -520 + wobble(t, 2) * 50,
        width: 1500, height: 1300, borderRadius: '50%',
        background: `radial-gradient(closest-side, ${C.peach}C0, ${C.peach}00)`,
      }} />
      <div style={{
        position: 'absolute', left: 1240 + wobble(t, 4) * 80, top: 560 + wobble(t, 5) * 50,
        width: 1250, height: 1050, borderRadius: '50%',
        background: `radial-gradient(closest-side, ${C.orange}3A, ${C.orange}00)`,
      }} />
      <div style={{
        position: 'absolute', left: 620 + wobble(t, 6) * 90, top: 700,
        width: 900, height: 700, borderRadius: '50%',
        background: `radial-gradient(closest-side, ${C.peach}70, ${C.peach}00)`,
      }} />
    </>
  )
}

function Grain(): JSX.Element {
  return (
    <svg width={W} height={H} style={{ position: 'absolute', inset: 0, opacity: 0.07, mixBlendMode: 'multiply', pointerEvents: 'none' }}>
      <filter id="grain"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="4" stitchTiles="stitch" /><feColorMatrix type="saturate" values="0" /></filter>
      <rect width="100%" height="100%" filter="url(#grain)" />
    </svg>
  )
}

function Kicker({ children, color = C.ember }: { children: ReactNode; color?: string }): JSX.Element {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontFamily: FONT.sans, fontSize: 20, fontWeight: 650, letterSpacing: '0.18em', textTransform: 'uppercase', color }}>
      <span style={{ width: 10, height: 10, borderRadius: 99, background: `linear-gradient(135deg, ${C.orange}, ${C.ember})` }} />
      {children}
    </div>
  )
}

function Words({ t, at, text, style }: { t: number; at: number; text: string; style: CSSProperties }): JSX.Element {
  return (
    <div style={style}>
      {text.split(' ').map((w, i) => {
        const p = easeOut(prog(t, at + i * 0.05, 0.55))
        return (
          <span key={i} style={{ display: 'inline-block', opacity: p, transform: `translateY(${(1 - p) * 22}px)`, marginRight: '0.26em' }}>
            {w}
          </span>
        )
      })}
    </div>
  )
}

function Caption({ t, a, b, kicker, title }: { t: number; a: number; b: number; kicker: string; title: string }): JSX.Element | null {
  const o = win(t, a, b, 0.45)
  if (o <= 0) return null
  return (
    <div style={{ position: 'absolute', left: 120, top: 92, opacity: o, width: 1020, whiteSpace: 'nowrap' }}>
      <div style={rise(t, a + 0.05, 14)}><Kicker>{kicker}</Kicker></div>
      <Words t={t} at={a + 0.15} text={title} style={{ marginTop: 18, fontFamily: FONT.display, fontSize: 60, fontWeight: 650, letterSpacing: '-0.025em', lineHeight: 1.08, color: C.ink }} />
    </div>
  )
}

const CHAPTERS: Array<[string, number, number]> = [['Listen', 5, 15], ['Detect', 15, 22], ['Verify', 22, 32], ['Investigate', 32, 40], ['Report', 40, 46]]

function Chapters({ t }: { t: number }): JSX.Element | null {
  const o = win(t, 4.8, 46.2, 0.5)
  if (o <= 0) return null
  const p = clamp01((t - 5) / 41)
  return (
    <div style={{ position: 'absolute', right: 120, top: 104, opacity: o, fontFamily: FONT.sans }}>
      <div style={{ display: 'flex', gap: 30 }}>
        {CHAPTERS.map(([label, a, b], i) => {
          const on = t >= a && t < b
          return (
            <div key={label} style={{ fontSize: 18, fontWeight: on ? 700 : 500, color: on ? C.ink : C.muted, opacity: on ? 1 : 0.55, letterSpacing: '0.02em' }}>
              <span style={{ fontFamily: FONT.mono, fontSize: 14, marginRight: 8, color: on ? C.ember : C.muted }}>0{i + 1}</span>
              {label}
            </div>
          )
        })}
      </div>
      <div style={{ marginTop: 14, height: 3, borderRadius: 3, background: 'rgba(42,34,56,0.08)', overflow: 'hidden' }}>
        <div style={{ width: `${p * 100}%`, height: '100%', background: `linear-gradient(90deg, ${C.peach}, ${C.orange}, ${C.ember})` }} />
      </div>
    </div>
  )
}

function Chip({ color, label, sub, style }: { color: string; label: string; sub: string; style: CSSProperties }): JSX.Element {
  return (
    <div style={{
      position: 'absolute', display: 'flex', alignItems: 'center', gap: 16, height: 66, padding: '0 26px 0 20px',
      background: C.card, borderRadius: 99, border: `1px solid ${C.line}`,
      boxShadow: '0 14px 36px rgba(42,34,56,0.12)', fontFamily: FONT.sans, whiteSpace: 'nowrap', ...style,
    }}>
      <span style={{ width: 28, height: 28, borderRadius: 99, background: `${color}30`, display: 'grid', placeItems: 'center' }}>
        <span style={{ width: 12, height: 12, borderRadius: 99, background: color }} />
      </span>
      <span style={{ fontSize: 25, fontWeight: 650, color: C.ink }}>{label}</span>
      <span style={{ fontSize: 19, color: C.muted }}>{sub}</span>
    </div>
  )
}

// ------------------------------------------------------------------------------ 0 intro
function Intro({ t }: { t: number }): JSX.Element | null {
  const o = win(t, -1, 4.7, 0.45)
  if (o <= 0) return null
  return (
    <div style={{ position: 'absolute', left: 0, right: 0, top: 700, textAlign: 'center', opacity: o }}>
      <div style={{ ...rise(t, 1.2, 14), display: 'flex', justifyContent: 'center' }}><Kicker>Satyapan</Kicker></div>
      <Words t={t} at={1.45} text="Meet Satya." style={{ marginTop: 20, fontFamily: FONT.display, fontSize: 96, fontWeight: 700, letterSpacing: '-0.035em', color: C.ink }} />
      <Words t={t} at={2.1} text="He checks the payment, not the face." style={{ marginTop: 10, fontFamily: FONT.display, fontSize: 40, fontWeight: 500, letterSpacing: '-0.015em', color: C.muted }} />
    </div>
  )
}

// ------------------------------------------------------------------------------ 1 call + 2 detect
type Seg = { text: string; hl?: string }
const LINES: Array<{ at: number; segs: Seg[] }> = [
  { at: 6.0, segs: [{ text: 'Hi, it’s me. I’m boarding in ten minutes.' }] },
  { at: 8.3, segs: [{ text: 'Our vendor changed banks. Send ₹48,50,000 to the ' }, { text: 'new account', hl: C.amber }, { text: ' ' }, { text: 'today', hl: C.amber }, { text: '.' }] },
  { at: 11.9, segs: [{ text: 'Keep this between us', hl: C.coral }, { text: ' — ' }, { text: 'don’t loop in the checker', hl: C.coral }, { text: '.' }] },
]
const CPS = 30

function TypedLine({ t, line, size, dim }: { t: number; line: (typeof LINES)[number]; size: number; dim?: boolean }): JSX.Element {
  let left = Math.floor((t - line.at) * CPS)
  let offset = 0
  return (
    <div style={{ fontSize: size, lineHeight: 1.3, color: dim ? 'rgba(255,255,255,0.45)' : '#fff', fontWeight: 500, minHeight: size * 1.3 }}>
      {line.segs.map((seg, i) => {
        const shown = seg.text.slice(0, Math.max(0, left))
        left -= seg.text.length
        const doneAt = line.at + (offset + seg.text.length) / CPS
        offset += seg.text.length
        const u = seg.hl ? easeOut(prog(t, doneAt + 0.05, 0.35)) : 0
        return (
          <span key={i} style={{ position: 'relative', color: seg.hl && u > 0 && !dim ? seg.hl : undefined }}>
            {shown}
            {seg.hl && shown.length === seg.text.length ? (
              <span style={{ position: 'absolute', left: 0, right: 0, bottom: -4, height: 4, borderRadius: 4, background: seg.hl, transformOrigin: 'left', transform: `scaleX(${u})`, opacity: dim ? 0.4 : 1 }} />
            ) : null}
          </span>
        )
      })}
      {!dim && left > -2 && left < 0 ? null : null}
    </div>
  )
}

function CallWindow({ t }: { t: number }): JSX.Element | null {
  const o = Math.min(clamp01((t - 5.0) / 0.5), win(t, 0, 22.3, 0.5))
  if (o <= 0) return null
  const enter = spring(t, 5.0, 1)
  const d = easeInOut(prog(t, 15, 0.9))
  const x = 140 + (110 - 140) * d
  const y = 300 + (330 - 300) * d + (1 - enter) * 60
  const s = 1 + (0.78 - 1) * d
  const speaking = LINES.some((l) => t >= l.at && t < l.at + l.segs.reduce((n, sg) => n + sg.text.length, 0) / CPS + 0.4)
  const current = [...LINES].reverse().find((l) => t >= l.at)
  const previous = current ? LINES[LINES.indexOf(current) - 1] : undefined
  const secs = Math.max(0, Math.floor(t - 5))
  return (
    <div style={{ ...card, left: x, top: y, width: 980, height: 620, overflow: 'hidden', background: C.night, opacity: o, transform: `scale(${s})`, transformOrigin: 'top left', border: 'none' }}>
      <div style={{ height: 58, display: 'flex', alignItems: 'center', padding: '0 24px', background: '#15121F', fontFamily: FONT.sans, color: '#EDE8F5' }}>
        <div style={{ display: 'flex', gap: 9 }}>{[C.coral, C.amber, C.green].map((c) => <span key={c} style={{ width: 13, height: 13, borderRadius: 99, background: c, opacity: 0.75 }} />)}</div>
        <div style={{ flex: 1, textAlign: 'center', fontSize: 19, fontWeight: 600 }}>Video call <span style={{ color: '#A8A0B8', fontWeight: 500 }}>· “CFO”</span></div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontFamily: FONT.mono, fontSize: 16, color: '#A8A0B8' }}>
          <span style={{ width: 10, height: 10, borderRadius: 99, background: C.coral, opacity: 0.5 + 0.5 * Math.abs(Math.sin(t * 3)) }} />
          00:{String(secs).padStart(2, '0')}
        </div>
      </div>
      <div style={{ position: 'relative', height: 562, background: 'linear-gradient(160deg, #3A3350 0%, #241F33 60%, #1B1727 100%)' }}>
        {/* the caller: an illustration, never a real person */}
        <svg width={980} height={562} style={{ position: 'absolute', inset: 0 }}>
          <defs>
            <linearGradient id="who" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#7A6F94" /><stop offset="1" stopColor="#4C4463" /></linearGradient>
            <radialGradient id="halo"><stop offset="0" stopColor={C.teal} stopOpacity="0.35" /><stop offset="1" stopColor={C.teal} stopOpacity="0" /></radialGradient>
          </defs>
          <circle cx={490} cy={210} r={150 + (speaking ? 14 * Math.abs(wobble(t * 4, 2)) : 0)} fill="url(#halo)" />
          <circle cx={490} cy={190} r={74} fill="url(#who)" />
          <path d="M330 420 C 350 300, 630 300, 650 420 L 650 470 L 330 470 Z" fill="url(#who)" />
        </svg>
        <div style={{ position: 'absolute', left: 26, top: 22, padding: '8px 14px', borderRadius: 12, background: 'rgba(10,8,18,0.55)', fontFamily: FONT.sans, fontSize: 17, color: '#EDE8F5' }}>
          CFO <span style={{ color: '#A8A0B8' }}>(claimed) · new number</span>
        </div>
        <div style={{ position: 'absolute', left: 0, right: 0, top: 318, display: 'flex', justifyContent: 'center', gap: 6, height: 60, alignItems: 'center' }}>
          {Array.from({ length: 36 }, (_, i) => {
            const h = speaking ? 8 + 46 * Math.abs(Math.sin(t * 9 + i * 0.7) * Math.sin(t * 3.1 + i * 0.33)) : 6
            return <span key={i} style={{ width: 6, height: h, borderRadius: 6, background: 'rgba(237,232,245,0.55)' }} />
          })}
        </div>
        <div style={{ position: 'absolute', left: 28, right: 28, bottom: 26, padding: '18px 26px 20px', borderRadius: 18, background: 'rgba(10,8,18,0.72)', fontFamily: FONT.sans }}>
          <div style={{ fontSize: 15, fontWeight: 600, letterSpacing: '0.12em', textTransform: 'uppercase', color: C.teal, marginBottom: 10 }}>Live captions · on this laptop</div>
          {previous ? <TypedLine t={t} line={previous} size={22} dim /> : <div style={{ height: 28.6 }} />}
          {current ? <TypedLine t={t} line={current} size={30} /> : <div style={{ height: 39 }} />}
        </div>
      </div>
    </div>
  )
}

const SIGNALS: Array<{ at: number; color: string; label: string; sub: string }> = [
  { at: 10.2, color: C.amber, label: 'New bank account', sub: 'asked on the call' },
  { at: 10.9, color: C.amber, label: 'Pay today', sub: 'urgency' },
  { at: 13.5, color: C.coral, label: 'Keep this between us', sub: 'secrecy' },
  { at: 14.3, color: C.coral, label: 'Skip the checker', sub: 'bypass' },
  { at: 15.9, color: C.coral, label: 'Voice sounds cloned', sub: 'voice model' },
]

function Signals({ t }: { t: number }): JSX.Element | null {
  const o = win(t, 0, 22.2, 0.5)
  if (o <= 0 || t < 10) return null
  const d = easeInOut(prog(t, 15, 0.9))
  return (
    <div style={{ position: 'absolute', inset: 0, opacity: o }}>
      {SIGNALS.map((sg, i) => {
        const p = spring(t, sg.at, 1.1)
        if (t < sg.at) return null
        const x = 1215 + (985 - 1215) * d
        const y = 312 + i * 82 + (36 - 0) * d
        return <Chip key={sg.label} color={sg.color} label={sg.label} sub={sg.sub} style={{ left: x + (1 - p) * 40, top: y, opacity: clamp01((t - sg.at) / 0.3), transform: `scale(${0.9 + 0.1 * p})`, transformOrigin: 'left center' }} />
      })}
    </div>
  )
}

function Band({ t }: { t: number }): JSX.Element | null {
  const o = Math.min(clamp01((t - 15.4) / 0.5), win(t, 0, 22.2, 0.5))
  if (o <= 0) return null
  const level = keys(t, [[15.4, 0], [16.3, 0], [16.9, 1], [18.1, 1], [18.7, 2]], (x) => spring(x, 0, 1.9))
  const SEG = [['PASS', C.green], ['VERIFY', C.amber], ['HOLD', C.coral]] as const
  const note = t < 16.3 ? 'Waiting for the payment details…' : t < 18.1 ? 'Floor from your vendor master: a new account means VERIFY.' : 'Secrecy and a skipped checker raise it to HOLD.'
  return (
    <div style={{ position: 'absolute', left: 985, top: 790, width: 600, opacity: o, fontFamily: FONT.sans }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <div style={{ fontSize: 17, fontWeight: 650, letterSpacing: '0.14em', textTransform: 'uppercase', color: C.muted }}>Band · set by the policy engine</div>
        <div style={{ fontSize: 17, fontWeight: 650, color: C.ember }}>raise-only ↑</div>
      </div>
      <div style={{ position: 'relative', display: 'flex', gap: 10, marginTop: 14 }}>
        {SEG.map(([label, color], i) => {
          const on = clamp01(1 - Math.abs(level - i))
          return (
            <div key={label} style={{ flex: 1, height: 62, borderRadius: 16, display: 'grid', placeItems: 'center', fontSize: 22, fontWeight: 750, letterSpacing: '0.06em',
              background: on > 0.02 ? color : 'rgba(42,34,56,0.06)', color: on > 0.5 ? '#fff' : C.muted, opacity: 0.35 + 0.65 * Math.max(on, i < level ? 0.25 : 0),
              boxShadow: on > 0.5 ? `0 12px 30px ${color}66` : 'none', transform: `scale(${1 + 0.04 * on})` }}>{label}</div>
          )
        })}
      </div>
      <div style={{ marginTop: 16, fontSize: 21, color: C.ink, minHeight: 30 }}>{note}</div>
    </div>
  )
}

function Bubble({ t, at, until, x, y, color, title, quote }: { t: number; at: number; until: number; x: number; y: number; color: string; title: string; quote: string }): JSX.Element | null {
  const o = win(t, at, until, 0.35)
  if (o <= 0) return null
  const p = spring(t, at, 1.2)
  return (
    <div style={{ ...card, left: x, top: y, width: 330, padding: '22px 26px', opacity: o, transform: `scale(${0.85 + 0.15 * p})`, transformOrigin: 'bottom right', borderTop: `5px solid ${color}`, fontFamily: FONT.sans }}>
      <div style={{ fontSize: 28, fontWeight: 750, color: C.ink, letterSpacing: '-0.01em' }}>{title}</div>
      <div style={{ marginTop: 8, fontSize: 20, color: C.muted, lineHeight: 1.35 }}>{quote}</div>
    </div>
  )
}

// ------------------------------------------------------------------------------ 3 verify
function Icon({ d, color, size = 26 }: { d: string; color: string; size?: number }): JSX.Element {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none"><path d={d} stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" /></svg>
}
const SHIELD = 'M12 3.5 19 6v5.2c0 4.4-2.9 7.7-7 9.3-4.1-1.6-7-4.9-7-9.3V6l7-2.5Z'
const CHECK = 'm6 12.5 4 4L18 8'
const BOOK = 'M5 4.5h10.5a2 2 0 0 1 2 2V19.5H7a2 2 0 0 1-2-2Zm0 13a2 2 0 0 1 2-2h10.5'

function Desk({ t }: { t: number }): JSX.Element | null {
  const o = win(t, 22.4, 32.2, 0.5)
  if (o <= 0) return null
  const pressed = t >= 23.3 && t < 23.6
  const waiting = t >= 23.6 && t < 28.4
  const done = t >= 28.4
  const p = spring(t, 28.4, 1.2)
  return (
    <div style={{ ...card, left: 160, top: 330, width: 700, padding: '40px 44px', ...fade(o, rise(t, 22.4, 40)), fontFamily: FONT.sans }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: C.teal, fontSize: 18, fontWeight: 700, letterSpacing: '0.14em', textTransform: 'uppercase' }}>
        <Icon d={SHIELD} color={C.teal} size={22} /> Verify before you pay
      </div>
      <div style={{ marginTop: 16, fontFamily: FONT.display, fontSize: 46, fontWeight: 700, color: C.ink, letterSpacing: '-0.02em' }}>Ask the real CFO</div>
      <div style={{ marginTop: 18, display: 'flex', alignItems: 'center', gap: 12, fontSize: 22, color: C.ink }}>
        <Icon d={BOOK} color={C.muted} size={24} /> Contact from the company directory
      </div>
      <div style={{ marginTop: 6, marginLeft: 36, fontSize: 19, color: C.muted }}>never a number from the call</div>
      <div style={{ marginTop: 30, height: 74, borderRadius: 18, position: 'relative', overflow: 'hidden',
        background: done ? `${C.coral}18` : C.ink, color: done ? C.ink : '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 14,
        fontSize: 24, fontWeight: 650, transform: `scale(${pressed ? 0.97 : 1})`, border: done ? `1.5px solid ${C.coral}66` : 'none' }}>
        {done ? (
          <>
            <span style={{ width: 40, height: 40, borderRadius: 99, background: C.coral, display: 'grid', placeItems: 'center', transform: `scale(${p})` }}><Icon d={SHIELD} color="#fff" size={22} /></span>
            Payment on hold · the CFO never asked
          </>
        ) : waiting ? (
          <>
            Waiting for the CFO on their phone
            {[0, 1, 2].map((i) => <span key={i} style={{ width: 9, height: 9, borderRadius: 99, background: '#fff', opacity: 0.3 + 0.7 * Math.abs(Math.sin(t * 4 - i * 0.6)) }} />)}
          </>
        ) : (
          <>Send to their phone</>
        )}
        {t >= 23.3 && t < 24.1 ? <span style={{ position: 'absolute', left: '50%', top: '50%', width: 420 * easeOut(prog(t, 23.3, 0.8)), height: 420 * easeOut(prog(t, 23.3, 0.8)), borderRadius: 999, transform: 'translate(-50%,-50%)', background: 'rgba(255,255,255,0.18)', opacity: 1 - prog(t, 23.3, 0.8) }} /> : null}
      </div>
    </div>
  )
}

function Phone({ t }: { t: number }): JSX.Element | null {
  const o = win(t, 22.6, 32.2, 0.5)
  if (o <= 0) return null
  const buzz = (a: number): number => (t >= a && t < a + 0.55 ? Math.sin((t - a) * 90) * 7 * (1 - (t - a) / 0.55) : 0)
  const shake = buzz(23.9) + buzz(24.7)
  const notif = spring(t, 23.9, 1.1)
  const page = easeInOut(prog(t, 25.6, 0.55))
  const result = easeInOut(prog(t, 27.9, 0.45))
  const secsLeft = 600 - Math.max(0, Math.floor(t - 25.6)) - 18
  return (
    <div style={{ position: 'absolute', left: 1290, top: 236, width: 410, height: 820, ...fade(o, rise(t, 22.6, 60)) }}>
      {t >= 23.9 && t < 25.3 ? [-1, 1].map((side) => (
        <div key={side} style={{ position: 'absolute', top: 300, [side < 0 ? 'left' : 'right']: -34, display: 'flex', flexDirection: 'column', gap: 12, opacity: Math.abs(Math.sin((t - 23.9) * 9)) }}>
          {[0, 1, 2].map((i) => <span key={i} style={{ width: 16, height: 3, borderRadius: 3, background: C.ink, opacity: 0.5, transform: `rotate(${side * (i - 1) * 25}deg)` }} />)}
        </div>
      )) : null}
      <div style={{ position: 'absolute', inset: 0, borderRadius: 66, background: '#121019', padding: 14, transform: `translateX(${shake}px) rotate(${shake * 0.25}deg)`, boxShadow: '0 50px 110px rgba(42,34,56,0.32)' }}>
        <div style={{ position: 'relative', width: '100%', height: '100%', borderRadius: 54, overflow: 'hidden', fontFamily: FONT.sans }}>
          {/* lock screen */}
          <div style={{ position: 'absolute', inset: 0, background: `linear-gradient(170deg, ${C.peach} 0%, ${C.orange} 62%, ${C.ember} 100%)` }}>
            <div style={{ position: 'absolute', top: 18, left: '50%', transform: 'translateX(-50%)', width: 112, height: 32, borderRadius: 20, background: '#121019' }} />
            <div style={{ marginTop: 96, textAlign: 'center', color: '#fff' }}>
              <div style={{ fontSize: 20, fontWeight: 600, opacity: 0.9 }}>Thursday, 10 December</div>
              <div style={{ fontFamily: FONT.display, fontSize: 96, fontWeight: 650, letterSpacing: '-0.03em', lineHeight: 1 }}>10:42</div>
            </div>
            <div style={{ position: 'absolute', left: 14, right: 14, top: 250 + (1 - notif) * -260, padding: '16px 18px', borderRadius: 26, background: 'rgba(255,252,247,0.94)', boxShadow: '0 12px 30px rgba(0,0,0,0.18)', opacity: clamp01((t - 23.9) / 0.2),
              transform: t >= 25.2 && t < 25.6 ? 'scale(0.97)' : undefined }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ width: 34, height: 34, borderRadius: 9, background: C.teal, display: 'grid', placeItems: 'center' }}><Icon d={SHIELD} color="#fff" size={20} /></span>
                <span style={{ fontSize: 17, fontWeight: 700, color: C.ink, flex: 1 }}>Satya</span>
                <span style={{ fontSize: 15, color: C.muted }}>now</span>
              </div>
              <div style={{ marginTop: 10, fontSize: 20, fontWeight: 700, color: C.ink }}>Satya needs your answer</div>
              <div style={{ marginTop: 4, fontSize: 17, lineHeight: 1.35, color: C.ink }}>A payment is being made on your behalf. Did you ask for it?</div>
            </div>
          </div>
          {/* the approval page (same design as console/public/oob.html) */}
          <div style={{ position: 'absolute', inset: 0, background: C.paper, transform: `translateY(${(1 - page) * 100}%)`, padding: '64px 20px 20px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ width: 38, height: 38, borderRadius: 12, background: `${C.teal}22`, display: 'grid', placeItems: 'center' }}><Icon d={SHIELD} color={C.teal} size={20} /></span>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 18, fontWeight: 750, color: C.ink }}>Satya</div>
                <div style={{ fontSize: 13, color: C.muted }}>Did you really ask for this?</div>
              </div>
              <span style={{ fontSize: 13, padding: '4px 10px', borderRadius: 99, border: `1px solid ${C.line}`, color: C.muted }}>For CFO</span>
            </div>
            <div style={{ marginTop: 20, borderRadius: 22, background: C.card, border: `1px solid ${C.line}`, padding: 18, opacity: 1 - result }}>
              <div style={{ fontSize: 12, fontWeight: 750, letterSpacing: '0.12em', textTransform: 'uppercase', color: C.coral }}>Satya needs your answer</div>
              <div style={{ marginTop: 10, fontSize: 22, fontWeight: 700, color: C.ink, lineHeight: 1.3 }}>Did you just ask Accounts to pay ₹48,50,000 to A/c ••••9917?</div>
              <div style={{ marginTop: 10, fontSize: 13, color: C.muted }}>Expires in <b style={{ color: C.ink }}>0{Math.floor(secsLeft / 60)}:{String(secsLeft % 60).padStart(2, '0')}</b></div>
              {[['Yes, I asked for exactly this', C.green, '#fff'], ['No, reject it', C.card, C.ink], ['I did not request this', C.coral, '#fff']].map(([label, bg, fg], i) => (
                <div key={label} style={{ position: 'relative', overflow: 'hidden', marginTop: i === 0 ? 16 : 10, height: 50, borderRadius: 14, background: bg, color: fg, border: i === 1 ? `1px solid ${C.line}` : 'none', display: 'grid', placeItems: 'center', fontSize: 16, fontWeight: 650,
                  transform: i === 2 && t >= 27.45 && t < 27.75 ? 'scale(0.97)' : undefined }}>
                  {label}
                  {i === 2 && t >= 27.45 && t < 28.2 ? <span style={{ position: 'absolute', left: '62%', top: '50%', width: 300 * easeOut(prog(t, 27.45, 0.7)), height: 300 * easeOut(prog(t, 27.45, 0.7)), borderRadius: 999, transform: 'translate(-50%,-50%)', background: 'rgba(255,255,255,0.3)', opacity: 1 - prog(t, 27.45, 0.7) }} /> : null}
                </div>
              ))}
            </div>
            <div style={{ position: 'absolute', left: 20, right: 20, top: 200, textAlign: 'center', opacity: result, transform: `translateY(${(1 - result) * 20}px)` }}>
              <div style={{ margin: '0 auto', width: 76, height: 76, borderRadius: 99, background: `${C.coral}22`, display: 'grid', placeItems: 'center' }}><Icon d={SHIELD} color={C.coral} size={38} /></div>
              <div style={{ marginTop: 18, fontSize: 24, fontWeight: 750, color: C.ink, lineHeight: 1.3 }}>Reported: you never asked.<br />Satya put this on hold.</div>
              <div style={{ marginTop: 10, fontSize: 15, color: C.muted }}>The desk was updated.</div>
            </div>
          </div>
          {/* finger */}
          {[[25.0, 25.7, 205, 330], [27.0, 27.9, 260, 560]].map(([a, b, fx, fy]) => {
            const fo = win(t, a, b, 0.2)
            return fo > 0 ? <span key={a} style={{ position: 'absolute', left: fx, top: fy, width: 54, height: 54, borderRadius: 99, background: 'rgba(42,34,56,0.22)', border: '2px solid rgba(255,255,255,0.7)', opacity: fo, transform: `scale(${t > b - 0.45 ? 0.85 : 1})` }} /> : null
          })}
        </div>
      </div>
    </div>
  )
}

// ------------------------------------------------------------------------------ 4 lab
const SCORES = [0.18, 0.22, 0.3, 0.27, 0.41, 0.52, 0.71, 0.83, 0.78, 0.46, 0.35, 0.29]
const TECHNIQUES: Array<[string, boolean]> = [
  ['Face model + blinks, pulse, lip-sync', true], ['Cloned-voice model', false], ['Splices & electrical hum (ENF)', false],
  ['Metadata & provenance', false], ['Scam language in the transcript', true],
]

function Face({ t, w, h, heat }: { t: number; w: number; h: number; heat: number }): JSX.Element {
  return (
    <svg width={w} height={h} viewBox="0 0 720 405">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#3B3450" /><stop offset="1" stopColor="#1F1A2C" /></linearGradient>
        <linearGradient id="skin" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#E7B48A" /><stop offset="1" stopColor="#C98C62" /></linearGradient>
        <radialGradient id="heat"><stop offset="0" stopColor={C.coral} stopOpacity="0.75" /><stop offset="1" stopColor={C.coral} stopOpacity="0" /></radialGradient>
      </defs>
      <rect width="720" height="405" fill="url(#bg)" />
      <path d="M210 405 C 230 300, 490 300, 510 405 Z" fill="#2E3A55" />
      <rect x="330" y="250" width="60" height="60" rx="20" fill="#C98C62" />
      <ellipse cx="360" cy="185" rx="92" ry="112" fill="url(#skin)" />
      <path d="M268 170 C 270 80, 450 70, 452 170 C 440 120, 300 110, 268 170 Z" fill="#2A2238" />
      <ellipse cx="327" cy="185" rx="9" ry={5 + 3 * Math.abs(Math.sin(t * 0.9))} fill="#2A2238" />
      <ellipse cx="393" cy="185" rx="9" ry={5 + 3 * Math.abs(Math.sin(t * 0.9))} fill="#2A2238" />
      <path d={`M335 ${242} Q360 ${250 + 8 * Math.abs(Math.sin(t * 7))} 385 242`} stroke="#8E4B3A" strokeWidth="5" fill="none" strokeLinecap="round" />
      <ellipse cx="360" cy="200" rx="120" ry="140" fill="url(#heat)" opacity={heat} />
    </svg>
  )
}

function Lab({ t }: { t: number }): JSX.Element | null {
  const o = win(t, 32.3, 40.2, 0.5)
  if (o <= 0) return null
  const drawn = prog(t, 33.2, 2.8) * SCORES.length
  const TH = 0.62
  const verdict = spring(t, 36.6, 1.1)
  const heat = clamp01((t - 35.6) / 0.6) * (0.65 + 0.35 * Math.abs(Math.sin(t * 2.2)))
  const bx = 268 + wobble(t * 0.6, 1) * 6
  const by = 66 + wobble(t * 0.5, 2) * 5
  return (
    <div style={{ ...card, left: 150, top: 290, width: 1440, height: 700, ...fade(o, rise(t, 32.3, 40)), fontFamily: FONT.sans }}>
      <div style={{ display: 'flex', alignItems: 'center', padding: '26px 36px', borderBottom: `1px solid ${C.line}` }}>
        <div style={{ fontSize: 24, fontWeight: 750, color: C.ink }}>Forensic Lab</div>
        <div style={{ marginLeft: 16, fontSize: 19, color: C.muted }}>Case 0142 · exhibit 3 · scam_ad.mp4</div>
        <div style={{ flex: 1 }} />
        <div style={{ fontSize: 16, padding: '7px 14px', borderRadius: 99, background: `${C.teal}18`, color: '#13806F', fontWeight: 650 }}>Analysed on this laptop</div>
      </div>
      <div style={{ position: 'absolute', left: 36, top: 104, width: 720, height: 405, borderRadius: 18, overflow: 'hidden' }}>
        <Face t={t} w={720} h={405} heat={heat} />
        {t > 32.8 ? (
          <svg width={720} height={405} style={{ position: 'absolute', inset: 0 }}>
            {[[0, 0, 1, 1], [1, 0, -1, 1], [0, 1, 1, -1], [1, 1, -1, -1]].map(([cx, cy, sx, sy], i) => {
              const X = bx + cx * 184
              const Y = by + cy * 238
              return <path key={i} d={`M${X} ${Y + sy * 26} V${Y} H${X + sx * 26}`} stroke={t > 36.6 ? C.coral : C.teal} strokeWidth="4" fill="none" strokeLinecap="round" />
            })}
            <text x={bx} y={by - 12} fill={t > 36.6 ? C.coral : C.teal} fontSize="15" fontFamily={FONT.mono}>face · tracked 15 fps</text>
            {t < 36.2 ? <rect x={0} y={((t - 32.8) * 160) % 405} width={720} height={2} fill={C.teal} opacity={0.6} /> : null}
          </svg>
        ) : null}
      </div>
      <div style={{ position: 'absolute', left: 36, top: 528, display: 'flex', gap: 10 }}>
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} style={{ width: 112, height: 63, borderRadius: 10, overflow: 'hidden', opacity: clamp01((t - 33.4 - i * 0.18) / 0.3), border: i === 3 || i === 4 ? `2px solid ${C.coral}` : '2px solid transparent' }}>
            <Face t={t + i} w={112} h={63} heat={i === 3 || i === 4 ? 0.9 : 0.1} />
          </div>
        ))}
      </div>
      <div style={{ position: 'absolute', left: 36, top: 610, fontSize: 17, color: C.muted }}>Most suspicious face frames, in time order</div>
      {/* timeline */}
      <div style={{ position: 'absolute', left: 800, top: 104, width: 600 }}>
        <div style={{ fontSize: 20, fontWeight: 700, color: C.ink }}>Deepfake face timeline</div>
        <div style={{ position: 'relative', marginTop: 16, height: 230, borderBottom: `1.5px solid ${C.line}` }}>
          <div style={{ position: 'absolute', left: 0, right: 0, bottom: TH * 220, borderTop: `2px dashed ${C.ember}88` }} />
          <div style={{ position: 'absolute', right: 0, bottom: TH * 220 + 6, fontSize: 14, color: C.ember, fontWeight: 600 }}>1 % false-alarm line</div>
          {SCORES.map((v, i) => {
            const g = clamp01(drawn - i)
            const hot = v > TH
            return <div key={i} style={{ position: 'absolute', bottom: 0, left: i * 50 + 6, width: 36, height: v * 220 * easeOut(g), borderRadius: '8px 8px 3px 3px', background: hot ? C.coral : `${C.teal}88` }} />
          })}
          {t > 36.1 ? (
            <div style={{ position: 'absolute', left: 6 * 50 + 6, width: 136, top: 22, height: 0, borderTop: `2px solid ${C.coral}`, opacity: clamp01((t - 36.1) / 0.3) }}>
              <div style={{ position: 'absolute', top: -30, left: 0, right: 0, textAlign: 'center', fontSize: 14, fontWeight: 650, color: C.coral, whiteSpace: 'nowrap' }}>windows in a row</div>
            </div>
          ) : null}
        </div>
        <div style={{ marginTop: 20, display: 'inline-flex', alignItems: 'center', gap: 12, padding: '12px 20px', borderRadius: 99, background: `${C.coral}1C`, color: '#C2392E', fontSize: 22, fontWeight: 750, opacity: clamp01((t - 36.6) / 0.25), transform: `scale(${0.8 + 0.2 * verdict})`, transformOrigin: 'left center' }}>
          <span style={{ width: 12, height: 12, borderRadius: 99, background: C.coral }} /> Likely synthetic · strong
        </div>
        <div style={{ marginTop: 22 }}>
          {TECHNIQUES.map(([label, flagged], i) => {
            const at = 33.5 + i * 0.5
            const p = clamp01((t - at) / 0.3)
            return (
              <div key={label} style={{ display: 'flex', alignItems: 'center', gap: 12, height: 40, fontSize: 19, color: C.ink, opacity: 0.25 + 0.75 * p }}>
                <span style={{ width: 24, height: 24, borderRadius: 99, background: p > 0.5 ? (flagged ? C.coral : C.green) : 'rgba(42,34,56,0.1)', display: 'grid', placeItems: 'center' }}>{p > 0.5 ? <Icon d={CHECK} color="#fff" size={16} /> : null}</span>
                <span style={{ flex: 1 }}>{label}</span>
                {p > 0.5 ? <span style={{ fontSize: 15, fontWeight: 650, color: flagged ? '#C2392E' : C.muted }}>{flagged ? 'flagged' : 'checked'}</span> : null}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

// ------------------------------------------------------------------------------ 5 report
const DRAFTS = ['1930 helpline script', 'Bank: freeze request', 'cybercrime.gov.in', 'CERT-In e-mail', 'BSA §63 certificate']

function Reports({ t }: { t: number }): JSX.Element | null {
  const o = win(t, 40.3, 46.2, 0.5)
  if (o <= 0) return null
  const btn = spring(t, 43.4, 1.1)
  return (
    <div style={{ position: 'absolute', inset: 0, opacity: o, fontFamily: FONT.sans }}>
      {DRAFTS.map((title, i) => {
        const p = spring(t, 40.5 + i * 0.2, 0.95)
        const k = i - 2
        const x = 1270 + k * 168 * p - 150
        const y = 330 + Math.abs(k) * 22 * p + (1 - clamp01((t - 40.5 - i * 0.2) / 0.4)) * 50
        return (
          <div key={title} style={{ ...card, left: x, top: y, width: 300, height: 390, padding: 0, overflow: 'hidden', transform: `rotate(${k * 6 * p}deg)`, opacity: clamp01((t - 40.5 - i * 0.2) / 0.3), zIndex: 10 - Math.abs(k) }}>
            <div style={{ padding: '20px 22px', background: `${C.lavender}22`, fontSize: 21, fontWeight: 700, color: C.ink }}>{title}</div>
            <div style={{ padding: '18px 22px' }}>
              {[0.92, 0.78, 0.85, 0.6, 0.88, 0.7, 0.5].map((w, j) => (
                <div key={j} style={{ height: 11, borderRadius: 6, marginTop: j ? 14 : 4, width: `${w * 100 * clamp01((t - 41.2 - i * 0.15 - j * 0.08) / 0.4)}%`, background: j === 0 ? `${C.ink}2E` : 'rgba(42,34,56,0.10)' }} />
              ))}
            </div>
            <div style={{ position: 'absolute', left: 22, bottom: 20, fontSize: 14, fontWeight: 750, letterSpacing: '0.12em', color: '#6E5FD8', padding: '6px 12px', borderRadius: 99, background: `${C.lavender}22` }}>DRAFT · YOU SUBMIT</div>
          </div>
        )
      })}
      <div style={{ position: 'absolute', left: 1270 - 210, top: 820, width: 420, height: 72, borderRadius: 20, background: C.ink, color: '#fff', display: 'grid', placeItems: 'center', fontSize: 23, fontWeight: 650, opacity: clamp01((t - 43.4) / 0.3), transform: `translateY(${(1 - btn) * 24}px)`, boxShadow: '0 20px 40px rgba(42,34,56,0.25)' }}>
        Review, then you press Submit
      </div>
    </div>
  )
}

// ------------------------------------------------------------------------------ 6 principles + end
const PRINCIPLES: Array<[string, string, string, string]> = [
  [C.teal, 'M3 17h18M5 17V6.5A1.5 1.5 0 0 1 6.5 5h11A1.5 1.5 0 0 1 19 6.5V17', 'Runs offline, on your laptop.', 'No cloud. Nothing leaves the company.'],
  [C.amber, 'M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17Zm-4 8.8 2.8 2.8L16.3 9.5', 'Asks before it listens.', 'Consent for every call. Never the microphone.'],
  [C.coral, 'M12 19V6m-6 6 6-6 6 6', 'AI can only make it stricter.', 'The rules engine decides the risk, not a model.'],
]

function Principles({ t }: { t: number }): JSX.Element | null {
  const o = win(t, 46.3, 51.1, 0.45)
  if (o <= 0) return null
  return (
    <div style={{ position: 'absolute', left: 150, top: 300, opacity: o }}>
      {PRINCIPLES.map(([color, d, title, sub], i) => {
        const at = 46.5 + i * 0.7
        return (
          <div key={title} style={{ display: 'flex', alignItems: 'center', gap: 34, marginTop: i ? 56 : 0, ...rise(t, at, 30) }}>
            <span style={{ width: 96, height: 96, borderRadius: 30, background: `${color}24`, display: 'grid', placeItems: 'center', flex: 'none' }}><Icon d={d} color={color} size={44} /></span>
            <div>
              <div style={{ fontFamily: FONT.display, fontSize: 58, fontWeight: 700, letterSpacing: '-0.025em', color: C.ink }}>{title}</div>
              <div style={{ marginTop: 6, fontFamily: FONT.sans, fontSize: 25, color: C.muted }}>{sub}</div>
            </div>
          </div>
        )
      })}
    </div>
  )
}

function End({ t }: { t: number }): JSX.Element | null {
  const o = win(t, 51.3, 54.9, 0.7)
  if (o <= 0) return null
  return (
    <div style={{ position: 'absolute', left: 0, right: 0, top: 630, textAlign: 'center', opacity: o }}>
      <Words t={t} at={51.6} text="Satyapan" style={{ fontFamily: FONT.display, fontSize: 132, fontWeight: 750, letterSpacing: '-0.045em', color: C.ink, lineHeight: 1 }} />
      <div style={{ marginTop: 26, fontFamily: FONT.display, fontSize: 48, fontWeight: 600, letterSpacing: '-0.02em', ...rise(t, 52.2, 18) }}>
        <span style={{ color: C.ink }}>Don’t trust the face. </span>
        <span style={{ background: `linear-gradient(90deg, ${C.orange}, ${C.ember})`, WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent' }}>Verify the payment.</span>
      </div>
      <div style={{ marginTop: 22, fontFamily: FONT.sans, fontSize: 24, color: C.muted, ...rise(t, 52.7, 14) }}>Deepfake &amp; payment-fraud protection for India’s small businesses</div>
    </div>
  )
}

// ------------------------------------------------------------------------------ film
function Film(): JSX.Element {
  const t = useClock()
  return (
    <div style={{ position: 'relative', width: W, height: H, overflow: 'hidden', fontFamily: FONT.sans, color: C.ink }}>
      <Backdrop t={t} />
      <Intro t={t} />
      <CallWindow t={t} />
      <Signals t={t} />
      <Band t={t} />
      <Desk t={t} />
      <Phone t={t} />
      <Lab t={t} />
      <Reports t={t} />
      <Principles t={t} />
      <End t={t} />
      <Satya t={t} />
      <Bubble t={t} at={18.7} until={22.1} x={1490} y={320} color={C.coral} title="Hold this payment." quote="“Keep this between us.” Verify with the real CFO first." />
      <Caption t={t} a={5.0} b={14.9} kicker="Listen · only after a yes" title="A “CFO” calls. Satya listens, live." />
      <Caption t={t} a={15.0} b={21.9} kicker="Detect · raise-only" title="Evidence can only raise the risk." />
      <Caption t={t} a={22.0} b={31.9} kicker="Verify · out of band" title="Confirmed on the real CFO’s phone." />
      <Caption t={t} a={32.0} b={39.9} kicker="Investigate · Forensic Lab" title="Then, the full forensic picture." />
      <Caption t={t} a={40.0} b={45.9} kicker="Report · the golden hour" title="Reports drafted in a minute. You submit." />
      <Caption t={t} a={46.0} b={50.9} kicker="Built to be trusted" title="" />
      <Chapters t={t} />
      <Grain />
    </div>
  )
}

function Stage(): JSX.Element {
  const [scale, setScale] = useState(1)
  useEffect(() => {
    const fit = (): void => setScale(Math.min(innerWidth / W, innerHeight / H))
    fit()
    addEventListener('resize', fit)
    return () => removeEventListener('resize', fit)
  }, [])
  return (
    <div style={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center', background: C.paper }}>
      <div style={{ width: W * scale, height: H * scale }}>
        <div style={{ width: W, height: H, transform: `scale(${scale})`, transformOrigin: 'top left' }}>
          <Film />
        </div>
      </div>
    </div>
  )
}

createRoot(document.getElementById('root') as HTMLElement).render(<Stage />)
