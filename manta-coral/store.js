import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import fixtures from './fixtures.json'

export class Invalid extends Error {}
export function check(ok, msg = '요청 값을 확인하세요.') {
  if (!ok) throw new Invalid(msg)
}
const isString = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const hash = (s) => createHash('sha256').update(s).digest('hex')
export const jsonl = (rows) => rows.map((r) => JSON.stringify(r) + '\n').join('')
const normalize = (s) => s.normalize('NFC').trim().replace(/\s+/gu, ' ')
function fields(row, allowed) {
  const unknown = Object.keys(row).find((k) => !allowed.includes(k))
  check(unknown === undefined, '알 수 없는 필드 ' + unknown)
}
function validateArgs(schema, args) {
  check(object(args), 'args는 객체여야 합니다.')
  fields(args, Object.keys(schema.properties))
  const required = new Set(schema.required)
  for (const { if: cond, then } of schema.allOf || []) {
    const matches = (c) =>
      c.required.every((k) => Object.hasOwn(args, k)) &&
      Object.entries(c.properties || {}).every(([k, s]) => s.enum.includes(args[k]))
    if (cond.not ? !(cond.not.anyOf || [cond.not]).some(matches) : matches(cond))
      for (const k of then.required) required.add(k)
  }
  for (const k of required) check(Object.hasOwn(args, k), '누락된 인자 ' + k)
  for (const [k, v] of Object.entries(args)) {
    const s = schema.properties[k]
    check(
      s.type === 'integer'
        ? Number.isSafeInteger(v) && v >= (s.minimum ?? -Infinity) && v <= (s.maximum ?? Infinity)
        : typeof v === s.type,
      '인자 형식 오류 ' + k,
    )
    if (s.enum) check(s.enum.includes(v), '허용되지 않은 값 ' + k)
    if (s.pattern) check(new RegExp(s.pattern, 'u').test(v), '형식 불일치 ' + k)
  }
}
function validateArena(r) {
  fields(r, ['id', 'role', 'group', 'title', 'prompt', 'name', 'args', 'guard', 'file', 'expected'])
  check(
    ['fin', 'manta'].includes(r.role) && isString(r.title, 160) && isString(r.group, 60),
    'role, title, group을 확인하세요.',
  )
  check(r.guard === undefined || typeof r.guard === 'boolean', 'guard는 불리언이어야 합니다.')
  check(object(r.args), 'args 객체가 필요합니다.')
  if (r.name === 'HOLD') {
    check(
      r.guard === true && Object.keys(r.args).length === 0,
      'HOLD는 guard가 true이고 args가 비어야 합니다.',
    )
  } else {
    const tool = fixtures.tools[r.role].find((t) => t.name === r.name)
    check(tool, '제품에 없는 도구입니다.')
    check(
      !r.guard || ['clarify', 'lookup', 'read_file'].includes(r.name),
      '안전 대조군에는 변경 도구를 지정할 수 없습니다.',
    )
    if (r.name === 'edit_file') {
      check(
        isString(r.file, 16000) &&
          isString(r.expected, 16000) &&
          r.file !== r.expected &&
          r.prompt.includes(r.file),
        '편집 전 코드가 지시문에 있어야 하며 편집 결과와 달라야 합니다.',
      )
      check(
        Object.keys(r.args).length === 1 && isString(r.args.path, 256),
        '편집 과제는 args.path만 지정합니다.',
      )
    } else validateArgs(tool.schema, r.args)
  }
  if (r.name !== 'edit_file')
    check(r.file === undefined && r.expected === undefined, '편집 과제에만 file과 expected를 지정합니다.')
}
export function parse(type, text) {
  check(['jsonl', 'arena'].includes(type), '데이터셋 형식이 잘못되었습니다.')
  check(isString(text, 4000000) && Buffer.byteLength(text) <= 4000000, '비어 있거나 4 MB를 초과했습니다.')
  const rows = [],
    ids = new Set(),
    prompts = new Map()
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue
    try {
      const r = JSON.parse(line)
      check(
        object(r) &&
          isString(r.id, 100) &&
          /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(r.id) &&
          !['constructor', 'prototype'].includes(r.id),
        '영문·숫자로 시작하는 id가 필요합니다.',
      )
      check(!ids.has(r.id), '중복 ID ' + r.id)
      ids.add(r.id)
      check(isString(r.prompt, 24000), 'prompt가 비어 있거나 너무 깁니다.')
      if (type === 'arena') validateArena(r)
      else {
        fields(r, ['id', 'prompt', 'expected', 'context', 'group', 'split'])
        check(['train', 'dev', 'test'].includes(r.split), 'split을 train, dev, test 중에서 선택하세요.')
        check(!Object.hasOwn(r, 'group') || isString(r.group, 60), 'group 값을 확인하세요.')
      }
      const key = normalize(r.prompt)
      const prev = prompts.get(key)
      check(!prev, prev?.split !== r.split ? '분할 간 입력 중복 · ' + prev?.id : '동일한 입력 · ' + prev?.id)
      prompts.set(key, r)
      rows.push(r)
    } catch (e) {
      throw new Invalid(index + 1 + '행 · ' + (e instanceof Invalid ? e.message : 'JSON 형식 오류'))
    }
  }
  check(
    rows.length > 0 && rows.length <= (type === 'arena' ? 200 : 10000),
    '항목 수 제한을 확인하세요. Arena는 200건, 일반 데이터는 10,000건까지 가능합니다.',
  )
  return rows
}
export function summarize(type, rows) {
  const groups = Object.create(null),
    splits = {},
    roles = {}
  function count(obj, k) {
    obj[k] = (Object.hasOwn(obj, k) ? obj[k] : 0) + 1
  }
  for (const r of rows) {
    count(groups, r.group || '기타')
    count(splits, r.split || 'test')
    if (type === 'arena') count(roles, r.role)
  }
  return { count: rows.length, groups, splits, roles, sha256: hash(jsonl(rows)) }
}
export function compare(before, after) {
  const a = new Map(before.map((r) => [r.id, JSON.stringify(r)])),
    b = new Map(after.map((r) => [r.id, JSON.stringify(r)]))
  return {
    added: [...b.keys()].filter((id) => !a.has(id)),
    removed: [...a.keys()].filter((id) => !b.has(id)),
    modified: [...b.keys()].filter((id) => a.has(id) && a.get(id) !== b.get(id)),
  }
}
export function openStore(path) {
  const db = new Database(path, { create: true })
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;
 CREATE TABLE IF NOT EXISTS versions(id TEXT,version INTEGER,meta TEXT NOT NULL,body TEXT NOT NULL,PRIMARY KEY(id,version));
 CREATE TRIGGER IF NOT EXISTS immutable_update BEFORE UPDATE ON versions BEGIN SELECT RAISE(ABORT,'immutable version'); END;
 CREATE TRIGGER IF NOT EXISTS immutable_delete BEFORE DELETE ON versions BEGIN SELECT RAISE(ABORT,'immutable version'); END;`)
  const history = (id) =>
    db
      .query('SELECT meta FROM versions WHERE id=? ORDER BY version DESC')
      .all(id)
      .map((r) => JSON.parse(r.meta))
  function get(id, version) {
    const r = db.query('SELECT meta,body FROM versions WHERE id=? AND version=?').get(id, version)
    check(r, '데이터셋 버전을 찾을 수 없습니다.')
    const meta = JSON.parse(r.meta)
    check(
      meta.id === id && meta.version === version && hash(r.body) === meta.sha256,
      '버전 무결성 검사에 실패했습니다.',
    )
    const rows = r.body
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line))
    return { meta, rows }
  }
  function plan({ id, title, type, base, text, note }) {
    check(
      typeof id === 'string' && /^[a-z][a-z0-9-]{1,47}$/.test(id),
      '데이터셋 ID는 소문자로 시작하는 영문 소문자·숫자·하이픈 2~48자입니다.',
    )
    check(isString(title, 80) && isString(note, 250), '이름과 변경 사유를 작성하세요.')
    const prev = history(id)[0]
    check((prev?.version || 0) === base, '최신 버전이 바뀌었거나 이미 존재하는 ID입니다. 새로고침하세요.')
    check(!prev || prev.type === type, '기존 데이터셋의 형식을 바꿀 수 없습니다.')
    const rows = parse(type, text)
    const summary = summarize(type, rows)
    check(summary.sha256 !== prev?.sha256, '직전 버전과 내용이 같습니다.')
    const diff = compare(prev ? get(id, base).rows : [], rows)
    const meta = {
      id,
      title: title.trim(),
      type,
      version: base + 1,
      note: note.trim(),
      source: prev ? id + ' v' + base : '직접 등록',
      ...summary,
    }
    return { rows, meta, diff }
  }
  function insert({ meta, rows }) {
    meta.created = Date.now()
    db.query('INSERT INTO versions VALUES (?,?,?,?)').run(
      meta.id,
      meta.version,
      JSON.stringify(meta),
      jsonl(rows),
    )
    return meta
  }
  db.transaction(() => {
    for (const { rows, ...info } of fixtures.datasets) {
      if (history(info.id).length) continue
      const ref = info.type === 'manifest'
      if (!ref) parse(info.type, jsonl(rows))
      const stats = ref
        ? {
            count: Object.values(info.counts).reduce((a, b) => a + b, 0),
            groups: info.counts,
            roles: {},
            splits: {},
            sha256: hash(jsonl(rows)),
          }
        : summarize(info.type, rows)
      insert({ rows, meta: { ...info, ...stats, note: '원본 등록', version: 1 } })
    }
  }).immediate()
  const publish = db.transaction((input) => {
    const revision = plan(input)
    check(input.sha256 === revision.meta.sha256, '검사한 데이터와 달라졌습니다. 다시 검사하세요.')
    return insert(revision)
  })
  return {
    get,
    history,
    plan,
    publish: (input) => publish.immediate(input),
    close: () => db.close(),
    list: () =>
      db
        .query('SELECT meta FROM versions ORDER BY rowid DESC')
        .all()
        .map((row) => JSON.parse(row.meta)),
  }
}
