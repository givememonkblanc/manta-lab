import { test, expect } from 'bun:test'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { start as serveCoral } from '../server.js'
import { openStore, jsonl } from '../store.js'
import { start as serveArena } from '../../manta-arena/server.js'
import { createFit } from '../../manta-arena/fit.js'
import { createArena } from '../../manta-arena/arena.js'
import { suite, instruction } from '../../manta-arena/suite.js'
import { resolveDataset } from '../../manta-arena/coral.js'

// Coral under test: the native Rust server by default (CORAL_BIN overrides the binary).
// CORAL_LEGACY=1 runs the original JavaScript server in-process instead.
async function coralService() {
  if (process.env.CORAL_LEGACY === '1') {
    const db = openStore(':memory:')
    const server = serveCoral(db, 0)
    const publish = async (data) => db.publish({ ...data, sha256: db.plan(data).meta.sha256 })
    return {
      port: server.port,
      publish,
      stop: () => {
        server.stop(true)
        db.close()
      },
    }
  }
  const root = join(import.meta.dir, '..')
  let bin = process.env.CORAL_BIN
  if (!bin) {
    const built = spawnSync('cargo', ['build', '--locked', '--bin', 'coral', '--message-format=json'], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 1 << 28,
    })
    expect(built.status).toBe(0)
    bin = built.stdout
      .split('\n')
      .filter((l) => l.startsWith('{'))
      .map((l) => JSON.parse(l))
      .find((m) => m.reason === 'compiler-artifact' && m.executable)?.executable
  }
  const dir = mkdtempSync(join(tmpdir(), 'coral-it-'))
  const child = spawn(bin, [], { env: { ...process.env, CORAL_PORT: '0', CORAL_DATA: dir } })
  const port = await new Promise((resolve, reject) => {
    child.on('error', reject)
    child.stdout.on('data', (chunk) => {
      const m = /http:\/\/127\.0\.0\.1:(\d+)\//.exec(String(chunk))
      if (m) resolve(Number(m[1]))
    })
    setTimeout(() => reject(new Error('Coral did not start')), 20000)
  })
  const post = (path, body) =>
    fetch(`http://127.0.0.1:${port}/api/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Coral': '1' },
      body: JSON.stringify(body),
    })
  return {
    port,
    publish: async (data) => {
      const checked = await (await post('check', data)).json()
      const res = await post('publish', { ...data, sha256: checked.meta.sha256 })
      expect(res.status).toBe(201)
      return res.json()
    },
    stop: () => {
      child.kill()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

test('two actual HTTP services freeze the selected version and send only the right input', async () => {
  const oldPort = process.env.CORAL_PORT
  const coral = await coralService()
  process.env.CORAL_PORT = String(coral.port)
  const roster = { models: [{ id: 'fake' }], setup: [] }
  const calls = []
  const fit = createFit(':memory:', roster, async (m, prompt) => {
    calls.push(prompt)
    return { actions: [{ name: 'lookup', args: {} }], text: '' }
  })
  const blind = createArena(':memory:', roster)
  const arena = serveArena(blind, 0, fit)
  try {
    const get = async (path) => (await fetch(arena.url.href + 'api/fit' + path)).json()
    const post = async (dataset) =>
      fetch(arena.url.href + 'api/fit/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Arena': '1' },
        body: JSON.stringify({ roles: ['fin'], models: ['fake'], dataset }),
      })
    const [seed] = await get('/datasets')
    const original = await resolveDataset(seed)
    expect(original.rows).toEqual(suite)
    expect(original.exploratory).toEqual([])
    const changed = structuredClone(original.rows)
    changed[0].prompt = 'tampered'
    await expect(
      resolveDataset(seed, async () => Response.json({ meta: { ...seed, type: 'arena' }, rows: changed })),
    ).rejects.toThrow('SHA-256')
    const create = async (prompt, base) => {
      const text = jsonl([
        {
          id: 'lookup-only',
          role: 'fin',
          title: 'PRIVATE_LABEL',
          group: 'PRIVATE_GROUP',
          name: 'lookup',
          args: {},
          prompt,
        },
      ])
      const data = { id: 'short', title: '맞춤 평가', note: '등록', base, text, type: 'arena' }
      return coral.publish(data)
    }
    const v1 = await create('first', 0),
      v2 = await create('second', 1)
    expect((await post({ ...v1, sha256: v2.sha256 })).status).toBe(400)
    const run = async (ref) => {
      const r = await post(ref)
      expect(r.status).toBe(202)
      const { id } = await r.json()
      const data = await get('?id=' + id)
      return data.run
    }
    const first = await run(v1),
      second = await run(v2)
    expect(calls).toEqual([instruction + 'first', instruction + 'second'])
    expect(first.dataset.sha256).toBe(v1.sha256)
    expect(first.tasks).toHaveLength(1)
    expect(first.fingerprint).not.toBe(second.fingerprint)
    expect(second.summary.fin[0]).toMatchObject({ passed: 1, eligible: false, status: '탐색용 평가' })
    expect(second.repeated.fin[0].complete).toBe(1)
  } finally {
    arena.stop(true)
    fit.close()
    blind.close()
    coral.stop()
    if (oldPort === undefined) delete process.env.CORAL_PORT
    else process.env.CORAL_PORT = oldPort
  }
}, 600000) // the first run compiles the Rust server
