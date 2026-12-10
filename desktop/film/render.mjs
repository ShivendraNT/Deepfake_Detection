/**
 * Render the film frame by frame on a virtual clock (no dropped frames, identical every run).
 *
 *   npx vite build --config film/vite.config.ts
 *   node film/render.mjs                         # film/out/satya_film.mp4, 1920×1080, 60 fps
 *   node film/render.mjs --scale 2               # 3840×2160 (4K TV)
 *   node film/render.mjs --stills 3,9,19,27      # PNG stills only, for checking
 *
 * Needs Playwright's Chromium and ffmpeg.
 */
import { spawn } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, resolve } from 'node:path'

import { createRequire } from 'node:module'

// Playwright from this project, or the globally installed one (CommonJS resolution).
const { chromium } = createRequire(import.meta.url)('playwright')

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []),
)
const here = resolve(new URL('.', import.meta.url).pathname)
const web = join(here, 'out', 'web')
const outDir = join(here, 'out')
const FPS = Number(args.fps ?? 60)
const DURATION = Number(args.duration ?? 55)
const scale = Number(args.scale ?? 1)
const out = args.out ?? join(outDir, scale === 2 ? 'satya_film_4k.mp4' : 'satya_film.mp4')
if (!existsSync(join(web, 'index.html'))) throw new Error('build first: npx vite build --config film/vite.config.ts')
mkdirSync(outDir, { recursive: true })

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }
const server = createServer((req, res) => {
  const path = join(web, decodeURIComponent((req.url ?? '/').split('?')[0]).replace(/^\/+/, '') || 'index.html')
  if (!path.startsWith(web) || !existsSync(path) || statSync(path).isDirectory()) return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' })
  createReadStream(path).pipe(res)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const url = `http://127.0.0.1:${server.address().port}/index.html`

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: scale })
await page.addInitScript(() => {
  let now = 0
  let next = 1
  const callbacks = new Map()
  Object.defineProperty(performance, 'now', { value: () => now, configurable: true })
  const realDate = Date
  globalThis.Date = class extends realDate {
    constructor(...a) { super(...(a.length ? a : [1796900000000 + now])) }
    static now() { return 1796900000000 + now }
  }
  globalThis.requestAnimationFrame = (cb) => { const id = next++; callbacks.set(id, cb); return id }
  globalThis.cancelAnimationFrame = (id) => { callbacks.delete(id) }
  globalThis.__advance = (ms) => {
    now += ms
    const due = [...callbacks.values()]
    callbacks.clear()
    for (const cb of due) cb(now)
  }
})
page.on('pageerror', (e) => console.error('page error:', e.message))
await page.goto(url)
await page.waitForFunction(() => globalThis.__filmReady === true)
await page.evaluate(() => document.fonts.ready)
const step = 1000 / FPS
await page.evaluate(() => globalThis.__advance(0))

if (args.stills) {
  const times = args.stills.split(',').map(Number).sort((a, b) => a - b)
  let frame = 0
  for (const time of times) {
    const target = Math.round(time * FPS)
    while (frame < target) {
      await page.evaluate((ms) => globalThis.__advance(ms), step)
      frame += 1
    }
    const file = join(outDir, `still_${String(time).padStart(5, '0')}.png`)
    await page.screenshot({ path: file })
    console.log(file)
  }
} else {
  const frames = Math.round(DURATION * FPS)
  const ffmpeg = spawn('ffmpeg', [
    '-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-i', '-',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '14', '-tune', 'animation', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', out,
  ], { stdio: ['pipe', 'inherit', 'inherit'] })
  const started = Date.now()
  for (let i = 0; i < frames; i += 1) {
    if (i > 0) await page.evaluate((ms) => globalThis.__advance(ms), step)
    const png = await page.screenshot({ type: 'png' })
    if (!ffmpeg.stdin.write(png)) await new Promise((r) => ffmpeg.stdin.once('drain', r))
    if (i % (FPS * 5) === 0) console.log(`frame ${i}/${frames} · ${((Date.now() - started) / 1000).toFixed(0)} s`)
  }
  ffmpeg.stdin.end()
  await new Promise((r, j) => ffmpeg.on('close', (code) => (code === 0 ? r() : j(new Error(`ffmpeg ${code}`)))))
  console.log(`wrote ${out}`)
}
await browser.close()
server.close()
