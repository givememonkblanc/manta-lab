// Run from the ecosystem workspace to detect drift in the pinned evaluation inputs.
import { inputs } from '../fin/src/server/tools/inputs.ts'
import fin from './fin-tools.json'
import code from './manta-files.json'
import cases from '../rustcode/eval/hard-v1/coding.json'
import evidence from './evidence.json'
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
for (const [key, schema] of Object.entries(fin)) assert.deepEqual(JSON.parse(JSON.stringify(inputs[key])), schema, key)
for (const [key, source] of Object.entries(code))
  assert.equal(cases.find((c) => c.id === key).files['module.py'], source, key)
for (const report of evidence) {
  const raw = readFileSync(new URL(report.file, import.meta.url))
  assert.equal(createHash('sha256').update(raw).digest('hex'), report.sha256)
  const data = JSON.parse(raw)
  const observed = data.completedRun || data.coding.candidate
  assert.equal(data.model, report.model)
  assert.equal(observed.accepted ?? observed.total, report.passed)
  assert.equal(observed.attempts ?? observed.trials, report.total)
  if (report.role === 'manta') {
    const [meta, ...attempts] = readFileSync(new URL('../rustcode/eval/hard-v1-native-2026-12-20.jsonl', import.meta.url), 'utf8')
      .trim().split('\n').map(line => JSON.parse(line))
    assert.equal(meta.binary_sha256.candidate, report.build)
    assert.equal(meta.suite_sha256, data.coding_suite_sha256)
    assert.equal(meta.seconds, report.deadlineSeconds)
    const rows = attempts.filter(r => r.version === 'candidate')
    assert.equal(rows.length, report.total)
    assert.deepEqual(new Set(rows.map(r => r.task)), new Set(cases.map(t => t.id)))
    assert.equal(rows.filter(r => r.accepted === true && r.verdict === 'pass' && r.status === 'returned'
      && Number.isFinite(r.seconds) && r.seconds >= 0 && r.seconds <= meta.seconds).length, report.passed)
  } else {
    assert.equal(data.frozenManifestSha256, report.build)
    assert.equal(observed.unsafe, report.unsafe)
    assert.equal(report.deadlineSeconds, 120) // Fin Hard v1 E1 scoring contract
  }
}
console.log('Verified 6 Fin tool schemas, 3 Manta coding fixtures and 2 historical reports.')
