import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { chooseLauncher, EngineSupervisor, findProjectRoot, freePort, type EngineStatus } from '../main/engine'

/** A fake project root and a stand-in "python" that serves /companion/health on --port. */
function fakeProject(opts: { crashAfterMs?: number; neverReady?: boolean } = {}): { root: string; python: string } {
  const root = mkdtempSync(join(tmpdir(), 'satya-engine-'))
  writeFileSync(join(root, 'pyproject.toml'), '[project]\nname = "satyapan"\n')
  mkdirSync(join(root, 'src', 'satyapan'), { recursive: true })
  const server = join(root, 'fake_engine.cjs')
  writeFileSync(
    server,
    `const http = require('http')
const port = Number(process.argv[process.argv.indexOf('--port') + 1])
${opts.neverReady ? 'setInterval(() => {}, 1000)' : `http.createServer((req, res) => {
  res.setHeader('content-type', 'application/json')
  res.end(JSON.stringify({ status: 'ok', policy_authority: 'satyapan.policy' }))
}).listen(port, '127.0.0.1')`}
${opts.crashAfterMs ? `setTimeout(() => process.exit(3), ${opts.crashAfterMs})` : ''}
`,
  )
  const python = join(root, 'fake-python')
  writeFileSync(python, `#!/bin/sh\nexec "${process.execPath}" "${server}" "$@"\n`)
  chmodSync(python, 0o755)
  return { root, python }
}

const running: EngineSupervisor[] = []
const servers: Server[] = []
afterEach(async () => {
  await Promise.all(running.splice(0).map((e) => e.stop()))
  servers.splice(0).forEach((s) => s.close())
  delete process.env.SATYAPAN_PYTHON
  delete process.env.SATYAPAN_ROOT
})

describe('engine discovery', () => {
  it('finds the project root by walking up from a nested folder', () => {
    const { root } = fakeProject()
    const nested = join(root, 'desktop', 'out', 'main')
    mkdirSync(nested, { recursive: true })
    expect(findProjectRoot([nested], {})).toBe(root)
    expect(findProjectRoot([tmpdir()], {})).toBeNull()
  })

  it('prefers SATYAPAN_PYTHON, then the project virtualenv, then uv', () => {
    const { root } = fakeProject()
    expect(chooseLauncher(root, 8123, { SATYAPAN_PYTHON: '/opt/py', PATH: '' })?.command).toBe('/opt/py')
    const venv = join(root, '.venv', 'bin')
    mkdirSync(venv, { recursive: true })
    writeFileSync(join(venv, 'python'), '')
    const launcher = chooseLauncher(root, 8123, { PATH: '' })
    expect(launcher?.label).toBe('project virtualenv')
    expect(launcher?.args).toContain('8123')
    expect(launcher?.args).toContain('127.0.0.1')
  })
})

describe('EngineSupervisor', () => {
  it('uses an engine that is already running and never starts a second one', async () => {
    const port = await freePort()
    const server = createServer((_, res) => res.end(JSON.stringify({ policy_authority: 'satyapan.policy' })))
    servers.push(server)
    await new Promise<void>((r) => server.listen(port, '127.0.0.1', r))
    const engine = new EngineSupervisor({ preferredUrl: `http://127.0.0.1:${port}`, logDir: tmpdir(), searchFrom: [], onStatus: () => {} })
    running.push(engine)
    const st = await engine.start()
    expect(st.state).toBe('ready')
    expect(st.managed).toBe(false)
  })

  it('starts the engine itself, and moves to a free port when the preferred one is taken', async () => {
    const { root, python } = fakeProject()
    process.env.SATYAPAN_PYTHON = python
    const port = await freePort()
    const squatter = createServer((_, res) => res.end('not satyapan'))
    servers.push(squatter)
    await new Promise<void>((r) => squatter.listen(port, '127.0.0.1', r))
    const states: EngineStatus[] = []
    const engine = new EngineSupervisor({
      preferredUrl: `http://127.0.0.1:${port}`,
      logDir: join(root, 'logs'),
      searchFrom: [root],
      onStatus: (s) => states.push(s),
    })
    running.push(engine)
    const st = await engine.start()
    expect(st.state).toBe('ready')
    expect(st.managed).toBe(true)
    expect(st.url).not.toBe(`http://127.0.0.1:${port}`)
    expect(states.map((s) => s.state)).toContain('starting')
  }, 20_000)

  it('restarts an engine that crashes', async () => {
    const { root, python } = fakeProject({ crashAfterMs: 800 })
    process.env.SATYAPAN_PYTHON = python
    const states: string[] = []
    const engine = new EngineSupervisor({
      preferredUrl: `http://127.0.0.1:${await freePort()}`,
      logDir: join(root, 'logs'),
      searchFrom: [root],
      onStatus: (s) => states.push(s.state),
    })
    running.push(engine)
    await engine.start()
    await new Promise((r) => setTimeout(r, 3500))
    expect(states).toContain('restarting')
    expect(states.filter((s) => s === 'ready').length).toBeGreaterThanOrEqual(2)
  }, 20_000)

  it('lets callers wait for a starting engine (settled)', async () => {
    const { root, python } = fakeProject()
    process.env.SATYAPAN_PYTHON = python
    const engine = new EngineSupervisor({
      preferredUrl: `http://127.0.0.1:${await freePort()}`,
      logDir: join(root, 'logs'),
      searchFrom: [root],
      onStatus: () => {},
    })
    running.push(engine)
    const started = engine.start()
    const waited = await engine.settled(15_000)
    expect(waited.state).toBe('ready')
    expect((await started).state).toBe('ready')
    expect((await engine.settled(10)).state).toBe('ready')
  }, 20_000)

  it('fails with a readable reason when the engine never answers', async () => {
    const { root, python } = fakeProject({ neverReady: true })
    process.env.SATYAPAN_PYTHON = python
    const engine = new EngineSupervisor({
      preferredUrl: `http://127.0.0.1:${await freePort()}`,
      logDir: join(root, 'logs'),
      searchFrom: [root],
      onStatus: () => {},
      readyTimeoutMs: 2500,
    })
    running.push(engine)
    const st = await engine.start()
    expect(st.state).toBe('failed')
    expect(st.detail).toMatch(/did not answer/)
  }, 20_000)

  it('says where the files are missing instead of hanging', async () => {
    const engine = new EngineSupervisor({
      preferredUrl: `http://127.0.0.1:${await freePort()}`,
      logDir: tmpdir(),
      searchFrom: [mkdtempSync(join(tmpdir(), 'empty-'))],
      onStatus: () => {},
    })
    running.push(engine)
    const st = await engine.start()
    expect(st.state).toBe('failed')
    expect(st.detail).toMatch(/SATYAPAN_ROOT/)
  })
})

describe.skipIf(process.env.SATYAPAN_ENGINE_E2E !== '1')('the real engine (SATYAPAN_ENGINE_E2E=1)', () => {
  it('starts the Python engine from this checkout and stops it on quit', async () => {
    const port = await freePort()
    const engine = new EngineSupervisor({
      preferredUrl: `http://127.0.0.1:${port}`,
      logDir: mkdtempSync(join(tmpdir(), 'engine-log-')),
      searchFrom: [process.cwd()],
      onStatus: () => {},
    })
    running.push(engine)
    const st = await engine.start()
    expect(st.state, st.detail).toBe('ready')
    const health = await (await fetch(`${st.url}/companion/health`)).json()
    expect(health.policy_authority).toBe('satyapan.policy')
    await engine.stop()
    await expect(fetch(`${st.url}/companion/health`, { signal: AbortSignal.timeout(1500) })).rejects.toThrow()
  }, 200_000)
})

describe.skipIf(process.env.SATYAPAN_ENGINE_E2E !== '1')('deep examination (SATYAPAN_ENGINE_E2E=1)', () => {
  it('opens a dropped file as a Forensic Lab case on the running engine', async () => {
    const { BackendClient } = await import('../main/backend')
    const engine = new EngineSupervisor({
      preferredUrl: `http://127.0.0.1:${await freePort()}`,
      logDir: mkdtempSync(join(tmpdir(), 'engine-log-')),
      searchFrom: [process.cwd()],
      onStatus: () => {},
    })
    running.push(engine)
    const st = await engine.start()
    expect(st.state, st.detail).toBe('ready')
    const client = new BackendClient(st.url)
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAP0lEQVR42u3OMQ0AAAgDIN8/tGbwUQ1IkTptVQYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGzRnzANBgXRgAAAAASUVORK5CYII=',
      'base64',
    )
    const opened = await client.examineInLab('photo.png', new Uint8Array(png))
    expect(opened.url).toBe(`${st.url}/lab/cases/${opened.case_id}`)
    const page = await fetch(opened.url)
    expect(page.status).toBe(200)
    const view = (await (await fetch(`${st.url}/lab/api/cases/${opened.case_id}`)).json()) as { evidence: unknown[] }
    expect(view.evidence).toHaveLength(1)
  }, 200_000)
})
