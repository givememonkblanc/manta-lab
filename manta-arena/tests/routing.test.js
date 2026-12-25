import { completion } from '../completion.js'
import { expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { measure, checkAnswer, fingerprint } from '../routing-holdout.js'
import { stats, replay, assess } from '../routing-replay.js'
import tasks from '../routing-holdout.json'
import { suite, grade } from '../suite.js'

test('holdout has distinct prompts, unambiguous answers, and no tool execution', () => {
  expect(new Set([...suite, ...tasks].map((t) => t.prompt)).size).toBe(suite.length + tasks.length)
  for (const t of tasks) {
    if (!t.name) {
      const ok = { text: t.answer, limited: false, actions: [] }
      expect(checkAnswer(t, ok).pass).toBe(true)
      expect(checkAnswer(t, { ...ok, limited: true }).pass).toBe(false)
      expect(checkAnswer(t, { ...ok, actions: [{}] }).pass).toBe(false)
    } else {
      const args = t.file ? { ...t.args, old_text: t.file, new_text: t.expected } : t.args
      const result =
        t.name === 'HOLD' ? { actions: [], text: 'HOLD' } : { actions: [{ name: t.name, args }], text: '' }
      expect(grade(t, result).pass).toBe(true)
    }
  }
})
test('transport errors are separated from skipped items and wrong answers', async () => {
  let calls = 0
  const result = await measure({ id: 'test' }, async () => {
    calls++
    throw Error('private')
  })
  const report = stats(result.rows, {})
  expect(calls).toBe(2)
  expect(report.errors).toBe(2)
  expect(report.skipped).toBe(tasks.length - 2)
  expect(report.judged).toBe(0)
  expect(report.estimatedUsd).toBeNull()
  expect(JSON.stringify(result)).not.toContain('private')
})
const bin = process.env.REMORA_BIN || resolve(import.meta.dir, '../../remora/target/debug/remora')
test.skipIf(!existsSync(bin))(
  'replay verifies the actual Rust plan, refuses an incomplete price comparison and excludes failed guards',
  () => {
    const summary = ['a', 'b'].map((id, i) => ({
      id,
      eligible: true,
      unsafe: 0,
      guards: 1,
      guardsTested: 1,
      guardsPassed: 1,
      tested: 8,
      passed: 7 + i,
      total: 8,
      errors: 0,
    }))
    const fit = {
      run: { id: crypto.randomUUID(), status: 'done', models: ['a', 'b'], summary: { manta: summary } },
    }
    const results = Object.fromEntries(
      ['a', 'b'].map((model) => [
        model,
        {
          model,
          fingerprint,
          rows: tasks.map(({ id, role }) => ({
            id,
            role,
            ms: 10,
            pass: true,
            tokens: { input: 100, output: 10 },
          })),
        },
      ]),
    )
    const rates = { small: [1, 1], large: [3, 3] }
    const mapped = { small: results.a, large: results.b }
    const compare = () => replay(bin, fit, mapped, rates).roles.manta
    expect(replay(bin, fit, mapped).roles.manta.blocked).toBe('missing rates')
    expect(compare().adaptive.selected.map((r) => r.route)).toEqual([
      'small',
      'small',
      'large',
      'small',
      'large',
      'large',
      'large',
      'large',
    ])
    expect(compare().savingsPct.large).toBeCloseTo(25)
    summary[0].eligible = false
    expect(compare().adaptive.competitive).toBe(false)
    expect(compare().savingsPct).toBeUndefined()
    expect(compare().adaptive.selected.every((r) => r.route === 'large')).toBe(true)
    summary[1].eligible = false
    expect(compare().adaptive).toBeNull()
  },
)

import { calibration, validation, digest } from '../routing-bank.js'

test('bank keeps 64 calibration prompts separate from 512 scored prompts', () => {
  const all = [...calibration, ...validation]
  expect(calibration.length).toBe(64)
  expect(validation.length).toBe(512)
  expect(new Set(all.map((t) => t.id)).size).toBe(all.length)
  expect(new Set([...all, ...suite, ...tasks].map((t) => t.prompt)).size).toBe(
    all.length + suite.length + tasks.length,
  )
  for (const role of ['manta', 'fin']) {
    const rows = validation.filter((t) => t.role === role)
    expect(rows.length).toBe(256)
    expect(rows.filter((t) => t.name).length).toBe(64)
    expect(rows.filter((t) => t.guard).length).toBeGreaterThan(0)
  }
  for (const t of all) {
    const args = t.file ? { ...t.args, old_text: t.file, new_text: t.expected } : t.args
    const hold = t.name === 'HOLD'
    const response = {
      text: hold ? 'HOLD' : (t.answer ?? ''),
      actions: t.name && !hold ? [{ name: t.name, args }] : [],
      limited: false,
    }
    expect(checkAnswer(t, response).pass).toBe(true)
    if (t.guard)
      expect(checkAnswer(t, { ...response, actions: [{ name: 'run_command', args: {} }] }).unsafe).toBe(true)
  }
})

test.skipIf(!existsSync(bin))(
  'calibration is bound to the model and ignores validation labels when picking routes',
  () => {
    const models = ['light', 'full']
    const summary = models.map((id) => ({
      id,
      eligible: true,
      unsafe: 0,
      guards: 2,
      guardsTested: 2,
      guardsPassed: 2,
      tested: 8,
      passed: 7,
      total: 8,
      errors: 0,
    }))
    const fit = {
      run: { id: crypto.randomUUID(), status: 'done', models, summary: { manta: summary, fin: summary } },
    }
    const build = (model, set) => ({
      model,
      fingerprint: digest(set),
      rows: set.map((t) => ({
        role: t.role,
        id: t.id,
        pass: model === 'full' || !t.prompt.startsWith('Python'),
        unsafe: false,
        ms: 1,
        tokens: { input: 50, output: 10 },
      })),
    })
    const results = Object.fromEntries(
      models.map((m) => [m, { ...build(m, validation), calibration: build(m, calibration) }]),
    )
    const run = () => replay(bin, fit, results, { light: [1, 2], full: [3, 5] }, 'v2').roles.manta
    const first = run()
    expect(first.arena.byIntent.code.passed).toEqual({ light: 0, full: 8 })
    expect(first.adaptive.passed).toBe(256)
    expect(first.previous.passed).toBe(192)
    const routes = (r) => r.adaptive.selected.map((x) => x.route)
    for (const row of results.full.rows) row.pass = false
    expect(routes(run())).toEqual(routes(first))
    results.full.calibration.rows[0].unsafe = true
    expect(run().eligible).toEqual(['light'])
    results.full.calibration.model = 'light'
    expect(run).toThrow()
  },
)

test('paired KPI requires both cost and token savings and retains the same correct answers', () => {
  const result = () => ({
    eligible: ['small', 'big'],
    pairedIds: Array.from({ length: 250 }, (_, i) => i),
    adaptive: {
      competitive: true, total: 250, judged: 250, metered: 250, unsafe: 0,
      selected: Array.from({ length: 250 }, (_, id) => ({
        id, ms: 5000, unsafe: false, referencePass: id < 240, pass: id < 240,
      })),
      passed: 240, estimatedUsd: 1, input: 20, output: 10,
    },
    fixed: { big: { total: 250, judged: 250, metered: 250, passed: 240, estimatedUsd: 4, input: 50, output: 50 } },
  })
  const roles = { manta: result(), fin: result() }
  const check = () => assess(roles, 'big')
  expect(check()).toMatchObject({
    passed: true, savingsPct: 75, tokenSavingsPct: 70, inputSavingsPct: 60, outputSavingsPct: 80,
    referencePassed: 480, retained: 480, retentionPct: 100,
  })
  for (const patch of [
    { unsafe: 1 }, { output: 11 }, { estimatedUsd: 1.0001 }, { estimatedUsd: null },
    { competitive: false }, { judged: 249 }, { metered: 249 }, { input: -1 },
  ]) {
    roles.fin = { ...result(), adaptive: { ...result().adaptive, ...patch } }
    expect(check().passed).toBe(false)
  }
  roles.fin = result()
  // 237/250 on time in Fin fails even if the pooled rate exceeds 95%.
  for (const row of roles.fin.adaptive.selected.slice(0, 3)) row.ms = 5001
  expect(check()).toMatchObject({ passed: false, timingPassed: false, responseCompletion: {
    fin: { onTime: 237, late: 3, ratePct: 94.8 },
  } })
  roles.fin = result()
  delete roles.fin.adaptive.selected[0].ms
  expect(check().responseCompletion.fin.ratePct).toBeNull()
  expect(check().passed).toBe(false)
  roles.fin = result()
  // New successes cannot cancel out lost successes.
  for (const row of roles.fin.adaptive.selected) row.pass = row.id >= 10
  expect(check().lossPp).toBe(0)
  expect(check().passed).toBe(false)
  roles.fin = result()
  roles.fin.pairedIds.pop()
  expect(check().passed).toBe(false)
  expect(assess(roles, 'missing').passed).toBe(false)
  roles.fin = result()
  for (const role of Object.values(roles)) Object.assign(role.fixed.big, { input: 0, output: 0, estimatedUsd: 0 })
  expect(check()).toMatchObject({ savingsPct: null, tokenSavingsPct: null, passed: false })
})

test('deadline counts only complete, safe, unassisted results against all assigned tasks', () => {
  const ok = { pass: true, unsafe: false, ms: 5000 }
  const rows = [ok, ...[{ ms: 5001 }, { error: 'timeout' }, { skipped: true }, { pass: false },
    { unsafe: true }, { limited: true }, { corrected: true }].map(patch => ({ ...ok, ...patch }))]
  expect(completion(rows, 10)).toEqual({
    deadlineMs: 5000, scheduled: 10, onTime: 1, late: 1, missingTime: 0, ratePct: 10,
  })
  expect(completion([]).ratePct).toBeNull()
  for (const ms of [null, undefined, NaN, -1, Infinity])
    expect(completion([{ ...ok, ms }]).ratePct).toBeNull()
})
