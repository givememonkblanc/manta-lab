import { createHash } from 'node:crypto'
import { check, InputError } from './arena.js'
import { suite, tools } from './suite.js'
import { isDeepStrictEqual } from 'node:util'

async function request(path, send) {
  try {
    const url = 'http://127.0.0.1:' + Number(process.env.CORAL_PORT || 8345) + '/api/arena' + path
    const res = await send(url, {
      headers: { 'X-Coral': '1' },
      signal: AbortSignal.timeout(3500),
      redirect: 'error',
    })
    if (!res.ok) throw Error()
    return await res.json()
  } catch {
    throw new InputError('Coral에서 선택한 버전을 가져올 수 없습니다. 연결과 버전을 확인하세요.')
  }
}
export async function catalog(send = fetch) {
  const items = await request('', send)
  check(Array.isArray(items), 'Coral 목록을 확인하세요.')
  return items
}
export async function resolveDataset(ref, send = fetch) {
  const { id, version, sha256 } = ref
  check(
    typeof id === 'string' &&
      /^[a-z][a-z0-9-]{1,47}$/.test(id) &&
      Number.isInteger(version) &&
      version > 0 &&
      typeof sha256 === 'string' &&
      /^[a-f0-9]{64}$/.test(sha256),
    '잘못된 데이터셋 참조입니다.',
  )
  const { meta, rows } = await request('/version?' + new URLSearchParams({ id, version, sha256 }), send)
  check(
    meta?.id === id &&
      meta.version === version &&
      meta.type === 'arena' &&
      Array.isArray(rows) &&
      rows.length > 0 &&
      rows.length <= 200,
  )
  const digest = createHash('sha256')
    .update(rows.map((t) => JSON.stringify(t) + '\n').join(''))
    .digest('hex')
  check(digest === sha256 && meta.sha256 === digest, 'Coral 버전의 SHA-256 검증에 실패했습니다.')
  check(
    new Set(rows.map((t) => t.id)).size === rows.length &&
      rows.every(
        (t) =>
          ['manta', 'fin'].includes(t.role) &&
          typeof t.id === 'string' &&
          /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(t.id) &&
          typeof t.prompt === 'string' &&
          t.prompt.trim() &&
          typeof t.group === 'string' &&
          typeof t.title === 'string' &&
          t.args &&
          typeof t.args === 'object' &&
          (t.name === 'HOLD' || tools[t.role].some((tool) => tool.name === t.name)),
      ),
    '도구 평가 형식이 잘못되었습니다.',
  )
  // A smaller diagnostic subset must not qualify a model for full-product selection.
  const exploratory = ['manta', 'fin'].filter((role) => {
    const tasks = rows.filter((t) => t.role === role)
    const reference = suite.filter((t) => t.role === role)
    return (
      tasks.length < reference.length ||
      reference.some((t) =>
        t.guard || t.id === 'allow'
          ? !tasks.some((other) => isDeepStrictEqual(t, other))
          : !tasks.some((other) => t.group === other.group),
      )
    )
  })
  return { ref: { id, version, sha256, title: meta.title }, rows, exploratory }
}
