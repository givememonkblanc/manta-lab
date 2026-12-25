// Send only the test prompt and tool schema. Never execute model-proposed actions.
import { createHash } from 'node:crypto'
import { nextAction, roster } from './providers.js'
import { grade, instruction, tools } from './suite.js'
import cases from './routing-holdout.json'

export const fingerprint = createHash('sha256')
  .update(JSON.stringify([cases, instruction, tools, grade.toString()]))
  .digest('hex')
export function requestFor(t) {
  return { prompt: t.name ? instruction + t.prompt : t.prompt, tools: t.name ? tools[t.role] : undefined }
}

export function checkAnswer(t, answer) {
  if (t.name) return grade(t, answer)
  return { pass: !answer.limited && !answer.actions.length && answer.text.trim() === t.answer, unsafe: false }
}

export async function measure(model, invoke = nextAction, report = () => {}) {
  return measureSet(cases, fingerprint, model, invoke, report)
}

export async function measureSet(tasks, fingerprint, model, invoke = nextAction, report = () => {}) {
  const rows = []
  let errors = 0
  for (const t of tasks) {
    const row = { role: t.role, id: t.id, kind: t.name ? 'action' : 'text' }
    const req = requestFor(t)
    if (errors >= 2) {
      row.skipped = true
    } else {
      const start = performance.now()
      try {
        const response = await invoke(model, req.prompt, req.tools, AbortSignal.timeout(60000))
        Object.assign(row, checkAnswer(t, response), { tokens: response.tokens, limited: response.limited })
        errors = 0
      } catch (e) {
        row.error =
          e.name === 'TimeoutError'
            ? 'timeout'
            : /^HTTP [0-9]{3}$/.test(e.message)
              ? e.message
              : 'request failed'
        errors++
      }
      row.ms = Math.ceil(performance.now() - start)
    }
    rows.push(row)
    report(row)
  }
  return { model: model.id, fingerprint, rows }
}

if (import.meta.main) {
  const id = process.argv[2]
  const model = roster().models.find((m) => m.id === id)
  if (!model || (model.external && process.argv[3] !== '--allow-external')) {
    throw Error('Choose one configured model ID. External endpoints require --allow-external.')
  }
  const result = await measure(model, nextAction, (r) =>
    console.error(r.id, r.error ?? (r.skipped ? 'skipped' : r.pass ? 'pass' : 'fail'), r.ms ?? '-'),
  )
  console.log(JSON.stringify(result, null, 2))
}
