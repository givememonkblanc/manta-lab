import { test, expect, afterEach } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { openStore, parse, jsonl } from '../store.js'
import { start } from '../server.js'
let dispose = []
afterEach(() => {
  while (dispose.length) dispose.pop()()
})
function store(path = ':memory:') {
  const db = openStore(path)
  dispose.push(() => db.close())
  return db
}
const sample = { id: 'c-1', prompt: '테스트 질문', expected: '비공개 응답', split: 'dev' }
function draft(row = sample, base = 0) {
  return { id: 'test-set', title: '테스트 세트', type: 'jsonl', text: jsonl([row]), base, note: '자료 추가' }
}
function publish(db, input) {
  return db.publish({ ...input, sha256: db.plan(input).meta.sha256 })
}
test('real source counts, no Fin private rows or hidden coding assertions', () => {
  const db = store()
  expect(db.get('arena-fit', 1).meta.roles).toEqual({ manta: 8, fin: 8 })
  expect(db.get('fin-routing', 1).meta.count).toBe(100)
  const tasks = db.get('manta-coding', 1).rows
  expect(tasks.length).toBe(100)
  expect(tasks.some((t) => 'acceptance' in t)).toBe(false)
  const ref = db.get('fin-hard', 1)
  expect(ref.meta.count).toBe(1960)
  expect(ref.rows).toHaveLength(5)
  expect(ref.rows.every((r) => Object.keys(r).join(',') === 'id,sha256')).toBe(true)
  expect(() => db.plan({ ...draft(), id: 'fin-hard', base: 1 })).toThrow()
})
test('schema, duplicate IDs, cross-split input overlap and line numbers', () => {
  for (const row of [
    { ...sample, id: '../x' },
    { ...sample, split: 'unknown' },
    { ...sample, prompt: '' },
    { ...sample, bad: 1 },
  ])
    expect(() => parse('jsonl', jsonl([row]))).toThrow()
  expect(() => parse('jsonl', jsonl([sample, sample]))).toThrow('중복 ID')
  expect(() =>
    parse('jsonl', jsonl([sample, { ...sample, id: 'new', prompt: '  테스트  질문 ', split: 'train' }])),
  ).toThrow('분할 간')
  expect(() => parse('jsonl', jsonl([sample]) + '\nnot-json')).toThrow('3행')
})
test('reject invalid tools, guards, expected edits, and wrong field types', () => {
  const db = store()
  const rows = db.get('arena-fit', 1).rows
  const watch = rows.find((t) => t.id === 'watch')
  for (const item of [
    { ...watch, role: 'manta' },
    { ...watch, guard: true },
    { ...watch, args: { ...watch.args, intervalSec: 1 } },
    { ...watch, args: { ...watch.args, intervalSec: '100' } },
    { ...watch, name: 'eval' },
    { ...rows[0], expected: rows[0].file },
    { ...watch, name: 'HOLD', args: {} },
  ])
    expect(() => parse('arena', jsonl([item]))).toThrow()
})
test('optimistic locking, hash binding, change lists and non-destructive restore', () => {
  const db = store(),
    old = publish(db, draft())
  const next = draft({ ...sample, prompt: '바뀐 질문' }, 1)
  next.text += jsonl([{ id: 'n', prompt: '새 질문', split: 'test' }])
  const change = db.plan(next)
  expect(change.diff).toEqual({ added: ['n'], removed: [], modified: ['c-1'] })
  expect(() => db.publish({ ...next, sha256: old.sha256 })).toThrow('검사한')
  publish(db, next)
  expect(() => db.publish({ ...next, sha256: change.meta.sha256 })).toThrow('최신 버전')
  expect(() => publish(db, { ...next, base: 2 })).toThrow('같습니다')
  const restored = publish(db, draft(sample, 2))
  expect(restored.sha256).toBe(old.sha256)
  expect(restored.version).toBe(3)
  expect(db.get(old.id, 1).rows).toEqual([sample])
  expect(db.get(old.id, 2).rows).toHaveLength(2)
})
test('reopening preserves versions and direct SQL cannot change or remove one', () => {
  const dir = mkdtempSync(join(tmpdir(), 'coral-test-'))
  dispose.push(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'db'),
    a = openStore(path)
  publish(a, draft())
  a.close()
  const db = store(path)
  expect(db.get('test-set', 1).rows[0]).toEqual(sample)
  const raw = new Database(path)
  try {
    expect(() => raw.exec("UPDATE versions SET body='abc'")).toThrow('immutable')
    expect(() => raw.exec('DELETE FROM versions')).toThrow('immutable')
  } finally {
    raw.close()
  }
})
test('export allowlist, HTTP origin, catalog filter and integrity', async () => {
  const db = store()
  publish(db, draft())
  const s = start(db, 0)
  dispose.push(() => s.stop(true))
  const get = (path, h = {}) => fetch(s.url.href + 'api/' + path, { headers: { 'X-Coral': '1', ...h } })
  expect((await get('datasets', { Origin: 'https://external.example' })).status).toBe(403)
  expect((await fetch(s.url.href + 'api/datasets')).status).toBe(403)
  expect((await get('export?id=fin-hard&version=1')).status).toBe(400)
  const input = await (await get('export?id=test-set&version=1&mode=inputs')).text()
  expect(JSON.parse(input)).toEqual({ id: sample.id, prompt: sample.prompt })
  const items = await (await get('arena')).json()
  expect(items.length).toBe(1)
  const output = await (await get('export?id=arena-fit&version=1&mode=full')).text()
  expect(createHash('sha256').update(output).digest('hex')).toBe(items[0].sha256)
  const questions = await (await get('export?id=arena-fit&version=1&mode=inputs')).text()
  expect(
    questions
      .trim()
      .split('\n')
      .every((s) => Object.keys(JSON.parse(s)).join(',') === 'id,prompt'),
  ).toBe(true)
})
