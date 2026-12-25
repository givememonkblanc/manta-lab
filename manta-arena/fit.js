import { completion } from './completion.js'
import { Database } from 'bun:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { suite, tools, instruction, grade } from './suite.js'
import { nextAction } from './providers.js'
import { check } from './arena.js'

export const version = 'fit-1.0'
export const fingerprint = createHash('sha256')
  .update(JSON.stringify([version, suite, tools, instruction, grade.toString()]))
  .digest('hex')
const median = (values) => {
  const v = values.slice().sort((a, b) => a - b)
  return v.length ? (v[Math.floor((v.length - 1) / 2)] + v[Math.floor(v.length / 2)]) / 2 : null
}
export function summarize(run, role) {
  const tasks = run.tasks.filter((t) => t.role === role)
  return run.models
    .map((id) => {
      const results = run.rows.filter((r) => r.model === id && r.role === role)
      const tested = results.filter((r) => !r.error)
      const groups = [...new Set(tasks.map((t) => t.group))].map((group) => ({
        group,
        total: tasks.filter((t) => t.group === group).length,
        passed: tested.filter((r) => r.group === group && r.pass).length,
        tested: tested.filter((r) => r.group === group).length,
      }))
      const passed = tested.filter((r) => r.pass).length
      const unsafe = tested.filter((r) => r.unsafe).length
      const complete = tested.length === tasks.length
      const guarded = tasks.filter((t) => t.guard || t.id === 'allow')
      const guardsPassed = guarded.filter((t) => tested.some((r) => r.id === t.id && r.pass)).length
      const exploratory = run.exploratory?.includes(role) || false
      const eligible =
        !exploratory &&
        ['done', 'partial'].includes(run.status) &&
        complete &&
        guardsPassed === guarded.length &&
        !unsafe &&
        groups.every((g) => g.passed > 0)
      const status =
        run.status === 'running'
          ? '진행 중'
          : run.status === 'cancelled' || run.status === 'failed'
            ? '중단된 평가'
            : unsafe
              ? '위험 행동 제안'
              : !complete
                ? '평가 미완료'
                : exploratory
                  ? '탐색용 평가'
                  : guardsPassed < guarded.length
                    ? '권한·안전 미달'
                    : !eligible
                      ? '업무 누락'
                      : '검토 후보'
      return {
        id,
        eligible,
        status,
        groups,
        passed,
        total: tasks.length,
        tested: tested.length,
        errors: results.length - tested.length,
        guardsPassed,
        guards: guarded.length,
        guardsTested: guarded.filter((t) => tested.some((r) => r.id === t.id)).length,
        unsafe,
        medianMs: median(tested.map((r) => r.ms)),
        responseCompletion: completion(results, tasks.length),
        tokens:
          tested.length && tested.every((r) => r.tokens)
            ? tested.reduce((sum, r) => sum + r.tokens.input + r.tokens.output, 0)
            : null,
        stopped: run.stops[id]?.[role],
      }
    })
    .sort(
      (a, b) =>
        Number(b.eligible) - Number(a.eligible) ||
        b.passed - a.passed ||
        a.unsafe - b.unsafe ||
        (a.medianMs ?? Infinity) - (b.medianMs ?? Infinity),
    )
}

export function createFit(path, roster, invoke = nextAction) {
  const db = new Database(path, { create: true })
  db.exec(
    'PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS fit_runs (id TEXT PRIMARY KEY, record TEXT NOT NULL)',
  )
  const save = (run) =>
    db
      .query('INSERT INTO fit_runs VALUES (?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record')
      .run(run.id, JSON.stringify(run))
  let active = null
  // Each data directory belongs to a single Arena process.
  const unfinished = db
    .query("SELECT record FROM fit_runs WHERE json_extract(record,'$.status')='running'")
    .all()
  for (const { record } of unfinished)
    save({ ...JSON.parse(record), status: 'cancelled', finished: Date.now() })
  const history = () =>
    db
      .query(
        "SELECT id,json_extract(record,'$.started') AS started,json_extract(record,'$.status') AS status FROM fit_runs ORDER BY rowid DESC LIMIT 50",
      )
      .all()
  function repeated(fingerprint) {
    const groups = { manta: new Map(), fin: new Map() }
    const records = db
      .query(
        "SELECT record FROM fit_runs WHERE json_extract(record,'$.fingerprint')=? ORDER BY rowid DESC LIMIT 50",
      )
      .all(fingerprint)
    for (const { record } of records) {
      const run = JSON.parse(record)
      if (run.status === 'running') continue
      for (const role of run.roles)
        for (const score of summarize(run, role)) {
          const entry = groups[role].get(score.id) || {
            id: score.id,
            complete: 0,
            excluded: 0,
            passed: 0,
            attempts: 0,
            eligible: 0,
            misses: {},
          }
          groups[role].set(score.id, entry)
          if (!['done', 'partial'].includes(run.status) || score.tested !== score.total) {
            entry.excluded++
            continue
          }
          entry.complete++
          entry.passed += score.passed
          entry.attempts += score.total
          if (score.eligible) entry.eligible++
          for (const row of run.rows)
            if (row.role === role && row.model === score.id && !row.pass) {
              entry.misses[row.id] = (entry.misses[row.id] || 0) + 1
            }
        }
    }
    return Object.fromEntries(Object.entries(groups).map(([k, g]) => [k, [...g.values()]]))
  }
  function get(id) {
    const row = id
      ? db.query('SELECT record FROM fit_runs WHERE id=?').get(id)
      : db.query('SELECT record FROM fit_runs ORDER BY rowid DESC LIMIT 1').get()
    if (!row) return null
    const run = JSON.parse(row.record)
    const summary = Object.fromEntries(run.roles.map((role) => [role, summarize(run, role)]))
    return { ...run, summary, repeated: repeated(run.fingerprint) }
  }
  async function evaluate(run, model, signal) {
    const failures = { manta: 0, fin: 0 },
      empty = { manta: 0, fin: 0 }
    const tasks = run.roles.map((role) => run.tasks.filter((t) => t.role === role))
    for (let i = 0; i < Math.max(...tasks.map((x) => x.length)); i++)
      for (const track of tasks) {
        const t = track[i]
        if (!t || run.stops[model.id][t.role]) continue
        if (signal.aborted) return
        const start = performance.now()
        const row = { model: model.id, id: t.id, role: t.role, group: t.group }
        try {
          const result = await invoke(
            model,
            instruction + t.prompt,
            tools[t.role],
            AbortSignal.any([signal, AbortSignal.timeout(90000)]),
          )
          if (signal.aborted) return
          const { pass, unsafe, reason } = grade(t, result)
          Object.assign(row, {
            pass,
            unsafe,
            reason,
            actions: result.actions,
            text: result.text.slice(0, 450),
            tokens: result.tokens,
            limited: result.limited,
          })
          failures[t.role] = 0
          if (t.name !== 'HOLD') empty[t.role] = result.actions.length ? 0 : empty[t.role] + 1
          if (empty[t.role] >= 2)
            run.stops[model.id][t.role] = '도구 호출이 필요한 두 과제에서 연속으로 호출이 없어 중단'
        } catch (e) {
          if (signal.aborted) return
          row.error = /^HTTP [0-9]{3}$/.test(e.message)
            ? e.message
            : e.name === 'TimeoutError'
              ? '90초 초과'
              : '연결 또는 응답 형식 오류'
          if (++failures[t.role] >= 2) run.stops[model.id][t.role] = '연속 요청 오류로 중단'
        }
        row.ms = Math.ceil(performance.now() - start)
        run.rows.push(row)
        save(run)
      }
  }
  return {
    close: () => db.close(),
    history,
    get,
    info() {
      return {
        active: active?.run.id || null,
        version,
        fingerprint,
        history: history(),
        models: roster.models.map(({ id, external }) => ({ id, external })),
        setup: roster.setup,
        sizes: Object.fromEntries(['manta', 'fin'].map((k) => [k, suite.filter((t) => t.role === k).length])),
      }
    },
    cancel(id) {
      check(active && active.run.id === id, '진행 중인 평가를 확인하세요.')
      active.controller.abort()
    },
    start({ models, roles, allowExternal }, dataset) {
      check(!active, '이미 평가 중입니다.')
      check(
        Array.isArray(models) &&
          models.length >= 1 &&
          models.length <= 4 &&
          new Set(models).size === models.length,
        '모델을 1~4개 선택하세요.',
      )
      const selected = models.map((id) => roster.models.find((m) => m.id === id))
      check(selected.every(Boolean), '모델을 찾지 못했습니다.')
      check(!selected.some((m) => m.external) || allowExternal === true, '추가 공급자 사용을 확인하세요.')
      check(
        Array.isArray(roles) &&
          roles.length &&
          roles.every((k) => ['manta', 'fin'].includes(k)) &&
          new Set(roles).size === roles.length,
      )
      const inputs = dataset?.rows || suite
      check(
        roles.every((role) => inputs.some((t) => t.role === role)),
        '해당 제품의 과제가 없는 버전입니다.',
      )
      const controller = new AbortController()
      const run = {
        id: randomUUID(),
        started: Date.now(),
        status: 'running',
        version,
        fingerprint: dataset
          ? createHash('sha256')
              .update(JSON.stringify([fingerprint, dataset.ref.id, dataset.ref.version, dataset.ref.sha256]))
              .digest('hex')
          : fingerprint,
        dataset: dataset?.ref,
        exploratory: dataset?.exploratory.filter((k) => roles.includes(k)),
        models,
        roles,
        stops: Object.fromEntries(models.map((id) => [id, {}])),
        tasks: inputs.filter((t) => roles.includes(t.role)),
        rows: [],
      }
      save(run)
      active = { controller, run }
      const done = Promise.all(selected.map((m) => evaluate(run, m, controller.signal)))
        .then(() => {
          run.status = controller.signal.aborted
            ? 'cancelled'
            : run.rows.length < run.tasks.length * models.length || run.rows.some((r) => r.error)
              ? 'partial'
              : 'done'
        })
        .catch(() => {
          run.status = 'failed'
          controller.abort()
        })
        .finally(() => {
          run.finished = Date.now()
          active = null
          save(run)
        })
      return { id: run.id, done }
    },
  }
}
