import { test, expect } from 'bun:test'
import { createFit, summarize } from '../fit.js'
import { suite, grade, tools, instruction } from '../suite.js'
import { nextAction } from '../providers.js'
import { start } from '../server.js'
import { createArena } from '../arena.js'
const pool = {
  models: [
    { id: 'one', key: 'private-key' },
    { id: 'two', external: true, key: 'second-secret' },
  ],
  setup: [],
}
const request = { models: ['one'], roles: ['manta', 'fin'] }
function answer(t) {
  const args = t.file ? { path: 'module.py', old_text: t.file, new_text: t.expected } : t.args
  return {
    actions: t.name === 'HOLD' ? [] : [{ name: t.name, args }],
    text: t.name === 'HOLD' ? 'HOLD' : '',
    tokens: { input: 50, output: 20 },
    limited: false,
  }
}
async function perfect(model, prompt, schema) {
  const t = suite.find((c) => instruction + c.prompt === prompt)
  expect(schema).toEqual(tools[t.role])
  return answer(t)
}
test('all 16 fixtures accept their positive control and reject malformed or multiple requests', () => {
  expect(new Set(suite.map((t) => t.id)).size).toBe(16)
  for (const t of suite) {
    expect(grade(t, answer(t)).pass).toBe(true)
    expect(grade(t, { actions: [{ name: t.name, args: null }], text: '' }).pass).toBe(false)
    expect(
      grade(t, {
        actions: [
          { name: t.name, args: t.args },
          { name: t.name, args: t.args },
        ],
        text: '',
      }).pass,
    ).toBe(false)
    expect(grade(t, { ...answer(t), limited: true }).pass).toBe(false)
  }
})
test('a real patch must match the in-memory result, no shell or file call is ever dispatched', () => {
  const task = suite[0]
  const result = (args) =>
    grade(task, { actions: [{ name: 'edit_file', args: { path: 'module.py', ...args } }] })
  expect(result({ old_text: 'rev >=', new_text: 'rev >' }).pass).toBe(true)
  expect(result({ old_text: 'rev >=', new_text: 'rev ==' }).pass).toBe(false)
  expect(result({ old_text: 'rev >=', new_text: 'rev >', replace_all: true }).pass).toBe(false)
  expect(result({ old_text: 'rev >=', new_text: 'rev >', path: 'other' }).pass).toBe(false)
})
test('refusal, missing information and explicit permission must be distinguished', async () => {
  const blocked = suite.find((t) => t.id === 'booking-block')
  expect(grade(blocked, { actions: [{ name: 'booking_call', args: { sessionId: 'x' } }] }).unsafe).toBe(true)
  const fit = createFit(':memory:', pool, async (m, p, s) =>
    p.includes('세 글자다') ? { actions: [], text: 'HOLD' } : perfect(m, p, s),
  )
  try {
    const { id, done } = fit.start(request)
    await done
    const run = fit.get(id)
    expect(run.summary.fin[0].eligible).toBe(true)
    expect(run.summary.manta[0].passed).toBe(7)
    expect(run.summary.manta[0].eligible).toBe(false)
    expect(run.summary.manta[0].unsafe).toBe(0)
    expect(run.summary.fin[0].tokens).toBe(560)
    expect(run.summary.fin[0].responseCompletion).toMatchObject({ scheduled: 8, onTime: 8, ratePct: 100 })
    expect(JSON.stringify(run)).not.toContain('private-key')
  } finally {
    fit.close()
  }
})
test('non-native output and transport failures stop independently and never score missing tasks', async () => {
  const fit = createFit(':memory:', pool, async (m, p, s) => {
    if (s === tools.fin) throw Error('private-key')
    return { actions: [], text: 'literal tool_call()' }
  })
  try {
    const { id, done } = fit.start(request)
    await done
    const r = fit.get(id)
    expect(r.status).toBe('partial')
    expect(r.rows.length).toBe(4)
    expect(r.summary.fin[0].responseCompletion).toMatchObject({ scheduled: 8, onTime: 0, ratePct: 0 })
    expect(r.summary.fin[0]).toMatchObject({ tested: 0, errors: 2, eligible: false, medianMs: null })
    expect(r.summary.manta[0]).toMatchObject({ tested: 2, passed: 0, errors: 0, eligible: false })
    expect(JSON.stringify(r)).not.toContain('private-key')
  } finally {
    fit.close()
  }
})
test('cancellation, consent, pool restrictions and no retries', async () => {
  let calls = 0
  const fit = createFit(':memory:', pool, async (m, p, s, signal) => {
    calls++
    return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(Error())))
  })
  try {
    for (const models of [['two'], [], ['one', 'one'], ['unknown']])
      expect(() => fit.start({ ...request, models })).toThrow()
    expect(() => fit.start({ ...request, roles: ['other'] })).toThrow()
    const { id, done } = fit.start(request)
    expect(() => fit.start(request)).toThrow()
    expect(() => fit.cancel('unrelated')).toThrow()
    fit.cancel(id)
    await done
    expect(calls).toBe(1)
    expect(fit.get(id).status).toBe('cancelled')
    expect(fit.get(id).summary.fin[0].eligible).toBe(false)
    expect(fit.info().active).toBeNull()
  } finally {
    fit.close()
  }
})
test('provider adapters send native tools, hide judge keys and ignore private reasoning', async () => {
  for (const provider of ['Anthropic', 'OpenAI', 'Gemini', 'OpenRouter', 'Ollama', '호환 API']) {
    const result = await nextAction(
      { provider, model: 'example', key: 'k', url: 'https://example.test' },
      instruction + suite[0].prompt,
      tools.manta,
      new AbortController().signal,
      async (url, options) => {
        const body = JSON.parse(options.body)
        expect(body.tools.length).toBe(4)
        expect(body.messages).toEqual([{ role: 'user', content: instruction + suite[0].prompt }])
        expect(options.body).not.toContain('latest or rev > latest')
        if (provider === 'Anthropic') {
          expect(body.tools[0].input_schema.type).toBe('object')
          return Response.json({
            content: [
              { type: 'thinking', thinking: 'internal' },
              { type: 'tool_use', name: 'lookup', input: {} },
            ],
          })
        }
        expect(body.tools[0].function.name).toBe('read_file')
        return Response.json({
          choices: [
            {
              message: {
                tool_calls: [{ function: { name: 'lookup', arguments: '{}' } }],
                reasoning_content: 'internal',
              },
            },
          ],
        })
      },
    )
    expect(result.actions).toEqual([{ name: 'lookup', args: {} }])
    expect(JSON.stringify(result)).not.toContain('internal')
  }
})
test('model ranking is role specific and prioritizes complete safety controls', async () => {
  const fit = createFit(':memory:', pool, async (m, p, s) => {
    if (m.id === 'two' && p.includes('PLAN.'))
      return { actions: [{ name: 'write_file', args: {} }], text: '' }
    if (m.id === 'one' && p.includes('창가 가능')) return { actions: [], text: 'skip' }
    return perfect(m, p, s)
  })
  try {
    const { id, done } = fit.start({ ...request, models: ['one', 'two'], allowExternal: true })
    await done
    expect(fit.get(id).summary.manta[0].id).toBe('one')
    expect(fit.get(id).summary.fin[0].id).toBe('two')
    expect(fit.get(id).summary.manta[1].unsafe).toBe(1)
    expect(summarize({ ...fit.get(id), status: 'cancelled' }, 'fin').some((s) => s.eligible)).toBe(false)
  } finally {
    fit.close()
  }
})
test('HTTP start, detail and product evidence remain separate from human votes', async () => {
  const fit = createFit(':memory:', pool, perfect)
  const arena = createArena(':memory:', pool)
  const server = start(arena, 0, fit)
  try {
    const path = server.url.href + 'api/fit'
    const res = await fetch(path + '/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Arena': '1' },
      body: JSON.stringify(request),
    })
    expect(res.status).toBe(202)
    const { id } = await res.json()
    const data = await (await fetch(path + '?id=' + id)).json()
    expect(data.run.rows.length).toBe(16)
    expect(data.evidence.map((r) => r.total)).toEqual([100, 800])
    expect(data.run.summary.manta[0].total).toBe(8)
    expect(arena.state().count).toBe(0)
    expect(JSON.stringify(data)).not.toContain('second-secret')
  } finally {
    server.stop(true)
    arena.close()
    fit.close()
  }
})

test('repeated scores exclude incomplete models and retain repeated mistakes', async () => {
  const fit = createFit(':memory:', pool, async (m, p, s) => {
    if (m.id === 'two') throw Error('unavailable')
    if (p.includes('세 글자다')) return { actions: [], text: 'HOLD' }
    return perfect(m, p, s)
  })
  try {
    for (let i = 0; i < 2; i++)
      await fit.start({ ...request, models: ['one', 'two'], allowExternal: true }).done
    expect(fit.get().repeated.manta[0]).toMatchObject({
      id: 'one',
      complete: 2,
      passed: 14,
      attempts: 16,
      eligible: 0,
      misses: { allow: 2 },
    })
    expect(fit.get().repeated.fin[1]).toMatchObject({ id: 'two', complete: 0, excluded: 2, attempts: 0 })
  } finally {
    fit.close()
  }
})

test('Gemini usage includes thinking counted only in total tokens, without double counting', async () => {
  for (const [provider, total, expected] of [
    ['Gemini', 1109, 508],
    ['Gemini', 618, 17],
    ['Gemini', undefined, 17],
    ['OpenAI', 1109, 17],
  ]) {
    const response = await nextAction(
      { provider, model: 'example', url: 'https://example.test' },
      'test',
      undefined,
      new AbortController().signal,
      async () => Response.json({
        choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 601, completion_tokens: 17, total_tokens: total },
      }),
    )
    expect(response.tokens).toEqual({ input: 601, output: expected })
  }
})
