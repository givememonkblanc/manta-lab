import { test, expect, afterEach } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createArena, standings } from '../arena.js'
import { complete, roster } from '../providers.js'
import { start } from '../server.js'

const list = {
  models: ['m1', 'm2', 'm3'].map((id, i) => ({
    id,
    model: id,
    provider: 'Test',
    key: 'private',
    external: i === 2,
  })),
  setup: [],
}
const body = { prompt: 'same prompt', pool: ['m1', 'm2'] }
const signal = new AbortController().signal
const clean = []
const answer = async (m, prompt) => ({ id: m.id, ms: 300, text: prompt, limited: false })
function make(fn = answer) {
  const db = createArena(':memory:', list, fn)
  clean.push(() => db.close())
  return db
}
afterEach(() => {
  while (clean.length) clean.pop()()
})

test('no identity, order, latency or secret before vote, including export and history', async () => {
  const a = make()
  const r = await a.battle(body, signal)
  expect(r.a).toEqual({ text: body.prompt, limited: false })
  expect(r.b).toEqual(r.a)
  expect(a.state().pending).toEqual(r)
  expect(a.state().history).toEqual([])
  expect(JSON.stringify(a.state())).not.toContain('private')
  expect(a.export()).toBe('')
  expect(() => a.detail(r.id)).toThrow()
  await expect(a.battle(body, signal)).rejects.toThrow()
  expect(() => a.vote({ id: r.id, vote: 'maybe' })).toThrow()
  const result = a.vote({ id: r.id, vote: 'a' })
  expect(result.a.id).not.toBe(result.b.id)
  expect(result.a.ms).toBe(300)
  expect(a.state().ranking[0].id).toBe(result.a.id)
  expect(a.state().ranking.map((r) => r.rating)).toEqual([1016, 984])
  expect(() => a.vote({ id: r.id, vote: 'b' })).toThrow()
  expect(JSON.parse(a.export())).toEqual(a.detail(r.id))
})
test('a failed provider cancels its peer and never creates a ballot', async () => {
  let cancelled = false
  const a = make(async (m, p, s) => {
    if (m.id === 'm1') throw Error('sensitive')
    return new Promise((resolve) =>
      s.addEventListener('abort', () => {
        cancelled = true
        resolve(null)
      }),
    )
  })
  await expect(a.battle(body, signal)).rejects.toThrow('저장하지')
  expect(cancelled).toBe(true)
  expect(a.state().pending).toBeNull()
  expect(a.state().running).toBe(false)
})
test('pool restrictions, consent, cancellation, parallel calls', async () => {
  let count = 0
  const a = make(async (m, p) => {
    count++
    await Bun.sleep(10)
    return answer(m, p)
  })
  for (const pool of [['m1'], ['m1', 'm1'], ['m1', 'no'], ['m1', 'm3']])
    await expect(a.battle({ ...body, pool }, signal)).rejects.toThrow()
  expect(count).toBe(0)
  const done = a.battle({ ...body, pool: ['m1', 'm3'], allowExternal: true }, signal)
  await expect(a.battle(body, signal)).rejects.toThrow()
  const r = await done
  expect(count).toBe(2)
  a.discard(r.id)
  expect(a.state().pending).toBeNull()
  expect(a.export()).toBe('')
})
test('pending and completed votes survive reopening the same database', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'arena-test-'))
  clean.push(() => rmSync(dir, { recursive: true, force: true }))
  const open = () => createArena(join(dir, 'a.sqlite'), list, answer)
  const first = open(),
    r = await first.battle(body, signal)
  first.close()
  const second = open()
  expect(second.state().pending).toEqual(r)
  second.vote({ id: r.id, vote: 'tie' })
  second.close()
  const third = open()
  expect(third.state().ranking.map((x) => x.ties)).toEqual([1, 1])
  third.close()
})
test('imported replies never influence API scores', async () => {
  const a = make()
  const r = await a.battle(
    {
      prompt: 'x',
      source: 'manual',
      answers: [
        { id: 'm1', text: 'a' },
        { id: 'm2', text: 'b' },
      ],
    },
    signal,
  )
  a.vote({ id: r.id, vote: 'a' })
  expect(a.state().history[0].source).toBe('manual')
  expect(a.state().ranking).toEqual([])
})
test('both rejected changes counts only', () => {
  const row = { source: 'api', a: { id: 'a' }, b: { id: 'b' } }
  expect(
    standings([
      { ...row, vote: 'b' },
      { ...row, vote: 'bad' },
    ]).map((s) => [s.id, s.rating, s.rejects]),
  ).toEqual([
    ['b', 1016, 1],
    ['a', 984, 1],
  ])
})
test('Claude, GPT, Gemini, OpenRouter, Ollama and compatible payloads use separate destinations', async () => {
  const { models } = roster({
    MANTA_SERVE_CONFIG: '/missing',
    ANTHROPIC_MODELS: 'sonnet',
    ANTHROPIC_API_KEY: 'k1',
    OPENAI_MODELS: 'gpt',
    OPENAI_API_KEY: 'k2',
    GEMINI_MODELS: 'gemini',
    GEMINI_API_KEY: 'k3',
    OPENROUTER_MODELS: 'router',
    OPENROUTER_API_KEY: 'k4',
    OLLAMA_MODELS: 'qwen',
    COMPAT_MODELS: 'agent',
    COMPAT_BASE_URL: 'https://example.test/v1',
  })
  expect(models.length).toBe(6)
  for (const m of models) {
    const response = await complete(m, 'hi', signal, async (url, opts) => {
      const body = JSON.parse(opts.body)
      expect(body.messages).toEqual([{ role: 'user', content: 'hi' }])
      expect(body.model).toBe(m.model)
      expect(opts.redirect).toBe('error')
      if (m.provider === 'Anthropic') {
        expect(url).toBe('https://api.anthropic.com/v1/messages')
        expect(opts.headers['x-api-key']).toBe('k1')
        return Response.json({
          content: [
            { type: 'thinking', thinking: 'hidden' },
            { type: 'text', text: 'hello' },
          ],
        })
      }
      expect(url.endsWith('/chat/completions')).toBe(true)
      expect(opts.headers.Authorization).toBe(m.key ? 'Bearer ' + m.key : undefined)
      expect(body[m.provider === 'OpenAI' ? 'max_completion_tokens' : 'max_tokens']).toBe(512)
      return Response.json({
        choices: [{ message: { content: '<think>private</think> hello' }, finish_reason: 'stop' }],
      })
    })
    expect(response.text).toBe('hello')
  }
  expect(() => roster({ COMPAT_MODELS: 'x', COMPAT_BASE_URL: 'http://external.example/v1' })).toThrow()
})
test('server rejects cross-origin writes, unknown routes, secret files and double votes', async () => {
  const a = make(),
    server = start(a, 0)
  clean.push(() => server.stop(true))
  const base = server.url.href
  const post = (path, obj, extras = {}) =>
    fetch(base + 'api/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Arena': '1', ...extras },
      body: JSON.stringify(obj),
    })
  expect((await post('battle', body, { Origin: 'https://bad.example' })).status).toBe(403)
  expect((await post('battle', body, { 'X-Arena': '0' })).status).toBe(403)
  expect((await fetch(base + '.env')).status).toBe(404)
  const { id } = await (await post('battle', body)).json()
  const responses = await Promise.all(['a', 'b'].map((vote) => post('vote', { id, vote })))
  expect(responses.map((r) => r.status).sort()).toEqual([200, 400])
})

test('Remora uses Arena credentials and only pinned models, with no silent Serve fallback', () => {
  const dir = mkdtempSync(join(tmpdir(), 'arena-remora-'))
  const env = { XDG_CONFIG_HOME: dir }
  const remora = join(dir, 'remora')
  try {
    mkdirSync(remora)
    writeFileSync(join(remora, 'router.json'), JSON.stringify({
      port: 8343,
      models: [{ id: 'local', dataScope: 'local' }, { id: 'remote' }, { id: 'reserve' }],
      rules: { arena: { models: { local: {}, remote: {}, auto: {} } } },
      aliases: { auto: ['remote', 'reserve'] },
    }))
    expect(roster(env).models).toHaveLength(0)
    writeFileSync(join(remora, 'arena.key'), 'x'.repeat(32))
    const models = roster(env).models
    expect(models.map((m) => [m.model, m.external])).toEqual([['local', false], ['remote', true]])
    expect(models[0]).toMatchObject({ provider: 'Remora', key: 'x'.repeat(32), url: 'http://127.0.0.1:8343/v1' })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
