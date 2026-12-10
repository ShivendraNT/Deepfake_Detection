/** Time helpers. Every value in the film is a pure function of t (seconds). */

export const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x)
export const lerp = (a: number, b: number, p: number): number => a + (b - a) * p
export const prog = (t: number, start: number, dur: number): number => clamp01((t - start) / dur)

export const easeOut = (x: number): number => 1 - Math.pow(1 - clamp01(x), 3)
export const easeInOut = (x: number): number => {
  const p = clamp01(x)
  return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2
}
export const expoOut = (x: number): number => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * clamp01(x)))

/** A soft spring that starts at `start`: 0 → 1 with a small, natural overshoot. */
export function spring(t: number, start: number, stiffness = 1): number {
  const x = (t - start) * stiffness
  if (x <= 0) return 0
  return 1 - Math.exp(-6.2 * x) * Math.cos(9.5 * x)
}

/** Fade in at `a`, fade out at `b` (each over `f` seconds). */
export function window(t: number, a: number, b: number, f = 0.5): number {
  return Math.min(easeInOut((t - a) / f), easeInOut((b - t) / f))
}

/** Appear: opacity + rise, springy. */
export function rise(t: number, at: number, dist = 28): { opacity: number; transform: string } {
  const s = spring(t, at, 1.1)
  return { opacity: clamp01((t - at) / 0.35), transform: `translateY(${(1 - s) * dist}px)` }
}

/** Piecewise keyframes with eased segments: [[time, value], ...]. */
export function keys(t: number, frames: Array<[number, number]>, ease = easeInOut): number {
  if (t <= frames[0][0]) return frames[0][1]
  for (let i = 1; i < frames.length; i += 1) {
    const [t1, v1] = frames[i]
    const [t0, v0] = frames[i - 1]
    if (t <= t1) return lerp(v0, v1, ease((t - t0) / (t1 - t0)))
  }
  return frames[frames.length - 1][1]
}

/** Deterministic smooth noise in [-1, 1]. */
export function wobble(t: number, seed: number): number {
  return (
    Math.sin(t * 1.7 + seed * 12.9) * 0.5 +
    Math.sin(t * 2.9 + seed * 4.1) * 0.3 +
    Math.sin(t * 5.3 + seed * 7.7) * 0.2
  )
}
