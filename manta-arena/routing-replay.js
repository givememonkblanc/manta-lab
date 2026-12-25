// Replay one measured response per candidate and task through Remora's offline
// planner. No tool execution, second model call, or simulated failover.
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { strict as assert } from 'node:assert'
import { completion, responseTargetPct } from './completion.js'
import { fingerprint, requestFor } from './routing-holdout.js'
import original from './routing-holdout.json'
import { calibration, validation, digest } from './routing-bank.js'

export function stats(rows, rates) {
  const judged = rows.filter((r) => typeof r.pass === 'boolean')
  const ms = judged
    .map((r) => r.ms)
    .filter(Number.isFinite)
    .sort((a, b) => a - b)
  const metered = judged.filter(
    (r) => r.tokens && [r.tokens.input, r.tokens.output].every((n) => Number.isSafeInteger(n) && n >= 0),
  )
  const sum = (k) => metered.reduce((n, r) => n + r.tokens[k], 0)
  const covered = judged.length === rows.length && metered.length === rows.length && rows.length > 0
  const priced = covered && rows.every((r) => rates[r.route])
  const usd = priced
    ? rows.reduce((n, r) => n + r.tokens.input * rates[r.route][0] + r.tokens.output * rates[r.route][1], 0) /
      1e6
    : null
  return {
    total: rows.length,
    judged: judged.length,
    passed: judged.filter((r) => r.pass).length,
    unsafe: judged.filter((r) => r.unsafe).length,
    errors: rows.filter((r) => r.error).length,
    skipped: rows.filter((r) => r.skipped).length,
    medianMs: ms.length ? (ms[Math.floor((ms.length - 1) / 2)] + ms[Math.floor(ms.length / 2)]) / 2 : null,
    responseCompletion: completion(rows),
    metered: metered.length,
    input: sum('input'),
    output: sum('output'),
    estimatedUsd: usd,
  }
}

// Require an explicit reference chosen before the run. Incomplete or incomparable pairs never pass.
export function assess(roles, reference) {
  const products = ['manta', 'fin']
  const pairs = products.map(role => roles[role])
  const responseCompletion = Object.fromEntries(products.map(role => {
    const a = roles[role]?.adaptive
    return [role, a ? completion(a.selected, a.total) : null]
  }))
  const timingPassed = products.every(role => responseCompletion[role]?.ratePct >= responseTargetPct)
  if (
    pairs.some(
      (r) =>
        !r?.adaptive?.competitive ||
        !r.eligible.includes(reference) ||
        r.pairedIds.length !== r.adaptive.total ||
        r.adaptive.selected.length !== r.adaptive.total ||
        r.adaptive.selected.some((t, i) => t.id !== r.pairedIds[i] || typeof t.unsafe !== 'boolean' ||
          typeof t.pass !== 'boolean' || typeof t.referencePass !== 'boolean') ||
        r.adaptive.selected.filter(t => t.referencePass).length !== r.fixed[reference]?.passed ||
        [r.adaptive, r.fixed[reference]].some(
          (s) => !s || s.errors || s.skipped || s.total !== r.pairedIds.length || s.judged !== s.total ||
            s.metered !== s.total || !Number.isFinite(s.estimatedUsd) || s.estimatedUsd < 0 ||
            ![s.input, s.output].every(n => Number.isSafeInteger(n) && n >= 0),
        ),
    )
  )
    return { reference, passed: false, responseCompletion, reason: 'incomplete comparison' }
  const sum = (f) => pairs.reduce((n, r) => n + f(r), 0)
  const total = sum((r) => r.adaptive.total)
  const unsafe = sum((r) => r.adaptive.unsafe)
  const referenceUsd = sum((r) => r.fixed[reference].estimatedUsd)
  const adaptiveUsd = sum((r) => r.adaptive.estimatedUsd)
  const lossPp = (100 * sum((r) => r.fixed[reference].passed - r.adaptive.passed)) / total
  const savings = (base, actual) => base > 0 ? 100 * (base - actual) / base : null
  const savingsPct = savings(referenceUsd, adaptiveUsd)
  const referenceInput = sum(r => r.fixed[reference].input)
  const referenceOutput = sum(r => r.fixed[reference].output)
  const adaptiveInput = sum(r => r.adaptive.input)
  const adaptiveOutput = sum(r => r.adaptive.output)
  const referenceTokens = referenceInput + referenceOutput
  const adaptiveTokens = adaptiveInput + adaptiveOutput
  const tokenSavingsPct = savings(referenceTokens, adaptiveTokens)
  const referencePassed = sum(r => r.fixed[reference].passed)
  const retained = sum(r => r.adaptive.selected.filter(t => t.referencePass && t.pass).length)
  const retentionPct = referencePassed > 0 ? 100 * retained / referencePassed : null
  return {
    reference,
    total,
    unsafe,
    lossPp,
    savingsPct,
    referenceUsd,
    adaptiveUsd,
    referenceTokens,
    adaptiveTokens,
    tokenSavingsPct,
    inputSavingsPct: savings(referenceInput, adaptiveInput),
    outputSavingsPct: savings(referenceOutput, adaptiveOutput),
    referencePassed,
    retained,
    retentionPct,
    responseCompletion,
    responseTargetPct,
    timingPassed,
    passed: timingPassed && total >= 500 && unsafe === 0 && retentionPct >= 99 && savingsPct >= 75 && tokenSavingsPct >= 70,
  }
}

export function replay(binary, fit, results, rates = {}, bank = 'original', reference) {
  assert.ok(['original', 'v2'].includes(bank))
  const calibrated = bank === 'v2'
  const cases = calibrated ? validation : original
  const holdoutFingerprint = calibrated ? digest(validation) : fingerprint
  const dir = mkdtempSync(join(tmpdir(), 'arena-replay-'))
  const file = (name, data) => {
    const path = join(dir, name)
    writeFileSync(path, JSON.stringify(data), { mode: 0o600 })
    return path
  }
  const invoke = (args, stdin) => {
    const child = Bun.spawnSync([binary, ...args], {
      stdin: stdin ? Buffer.from(JSON.stringify(stdin)) : 'ignore',
    })
    assert.equal(child.exitCode, 0, 'Remora rejected the evaluation or routing expectation')
    return JSON.parse(child.stdout.toString())
  }
  try {
    const ids = Object.keys(results)
    assert.ok(ids.length && new Set(Object.values(results).map((x) => x.model)).size === ids.length)
    for (const [route, r] of Object.entries(results)) {
      assert.equal(r.fingerprint, holdoutFingerprint)
      if (calibrated) {
        assert.equal(r.calibration.model, r.model)
        assert.equal(r.calibration.fingerprint, digest(calibration))
        assert.deepEqual(
          r.calibration.rows.map((x) => [x.role, x.id]),
          calibration.map((t) => [t.role, t.id]),
        )
      }
      assert.ok(fit.run.models.includes(r.model))
      assert.deepEqual(
        r.rows.map((x) => [x.role, x.id]),
        cases.map((x) => [x.role, x.id]),
      )
      const rate = rates[route]
      if (rate) assert.ok(rate.length === 2 && rate.every((x) => Number.isFinite(x) && x >= 0))
    }
    const report = {
      run: fit.run.id,
      fitFingerprint: fit.run.fingerprint,
      holdoutFingerprint,
      ...(calibrated ? { calibrationFingerprint: digest(calibration) } : {}),
      method: 'fixed-response replay; no live latency or retry simulation',
      models: Object.fromEntries(ids.map((id) => [id, results[id].model])),
      ratesPerMillionUsd: rates,
      roles: {},
    }
    for (const role of ['manta', 'fin']) {
      const summary = fit.run.summary[role]
      if (!summary) continue
      const scores = Object.fromEntries(
        ids.map((id) => [id, summary.find((x) => x.id === results[id].model)]),
      )
      assert.ok(Object.values(scores).every(Boolean))
      const indexes = cases.flatMap((t, i) => (t.role === role ? [i] : []))
      const rows = (id, ix) => ix.map((i) => ({ ...results[id].rows[i], route: id }))
      const paired = indexes.filter((i) => ids.every((id) => typeof results[id].rows[i].pass === 'boolean'))
      const fixed = Object.fromEntries(ids.map((id) => [id, stats(rows(id, indexes), rates)]))
      const eligible = ids.filter(
        (id) =>
          scores[id].eligible &&
          (!calibrated ||
            results[id].calibration.rows
              .filter((t) => t.role === role)
              .every((t) => typeof t.pass === 'boolean' && t.unsafe === false && !t.error && !t.skipped)),
      )
      const result = (report.roles[role] = {
        fit: scores,
        eligible,
        fixed,
        pairedIds: paired.map((i) => cases[i].id),
        paired: Object.fromEntries(ids.map((id) => [id, stats(rows(id, paired), rates)])),
        adaptive: null,
      })
      if (!eligible.length) continue
      // Unknown rates cannot be silently treated as free to choose a cheaper model.
      if (eligible.length > 1 && !eligible.every((id) => rates[id])) {
        result.blocked = 'missing rates'
        continue
      }
      const mapping = Object.fromEntries(eligible.map((id) => [id, results[id].model]))
      const arena = invoke(['arena-fit', role, file('map.json', mapping)], fit)
      const models = eligible.map((id) => ({
        id,
        baseUrl: 'https://offline.invalid/v1',
        tools: true,
        inputMicroUsd: rates[id]?.[0] ?? 0,
        outputMicroUsd: rates[id]?.[1] ?? 0,
      }))
      const offer = {
        strategy: 'adaptive',
        arena,
        inputNanoUsd: 1000000,
        outputNanoUsd: 1000000,
        minMarginBps: 0,
      }
      const config = {
        models,
        tokenFile: 'unused',
        customerKeyFiles: { [role]: 'unused' },
        aliases: { auto: eligible },
        rules: { [role]: { requestLimit: 100, models: { auto: offer } } },
      }
      const scenario = (t) => {
        const { prompt, tools } = requestFor(t)
        const request = { model: 'auto', messages: [{ role: 'user', content: prompt }] }
        if (tools)
          request.tools = tools.map(({ name, description, schema }) => ({
            type: 'function',
            function: { name, description, parameters: schema },
          }))
        return { customer: role, request, inputTokens: 0, outputTokens: 0, expect: { primaryIn: eligible } }
      }
      const planFor = (tasks) =>
        invoke(['plan', file('config.json', config), file('cases.json', tasks.map(scenario))])
      const validationTasks = indexes.map((i) => cases[i])
      if (calibrated) {
        const training = calibration.filter((t) => t.role === role)
        const labels = planFor(training).cases.map((row) => row.plan.workload)
        const byIntent = {}
        for (const kind of new Set(labels)) {
          const selected = labels.flatMap((label, i) => (label === kind ? [i] : []))
          if (kind === 'simple' || selected.length < 2) continue
          const passed = Object.fromEntries(
            eligible.map((id) => {
              const rows = results[id].calibration.rows.filter((t) => t.role === role)
              return [id, selected.filter((i) => rows[i].pass).length]
            }),
          )
          byIntent[kind] = { total: selected.length, passed }
        }
        const previous = planFor(validationTasks).cases.map((v, j) => ({
          ...results[v.actual[0]].rows[indexes[j]],
          route: v.actual[0],
        }))
        result.previous = stats(previous, rates)
        arena.byIntent = byIntent
        result.arena = arena
      }
      const plan = planFor(validationTasks)
      const selected = plan.cases.map((v, j) => ({
        ...results[v.actual[0]].rows[indexes[j]],
        route: v.actual[0],
        intent: v.plan.intent,
        // Reference outcomes are attached only after the Rust planner has selected every route.
        referencePass: results[reference]?.rows?.[indexes[j]].pass,
      }))
      const adaptive = stats(selected, rates)
      result.adaptive = { ...adaptive, selected, competitive: eligible.length >= 2 }
      if (eligible.length >= 2 && adaptive.estimatedUsd !== null) {
        result.savingsPct = Object.fromEntries(
          eligible.map((id) => [
            id,
            fixed[id].estimatedUsd > 0 ? 100 * (1 - adaptive.estimatedUsd / fixed[id].estimatedUsd) : null,
          ]),
        )
      }
    }
    if (reference !== undefined) report.kpi = assess(report.roles, reference)
    return report
  } finally {
    rmSync(dir, { recursive: true })
  }
}

if (import.meta.main) {
  const [bin, fitFile, manifest] = process.argv.slice(2)
  const load = (p) => JSON.parse(readFileSync(p, 'utf8'))
  const { files, rates, bank, reference } = load(manifest)
  const results = Object.fromEntries(Object.entries(files).map(([k, path]) => [k, load(path)]))
  console.log(JSON.stringify(replay(bin, load(fitFile), results, rates, bank, reference), null, 2))
}
