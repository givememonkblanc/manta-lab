import { Database } from 'bun:sqlite'
import { randomInt, randomUUID } from 'node:crypto'
import { complete } from './providers.js'

export class InputError extends Error {}
export function check(ok, msg = '요청을 확인해 주세요.') {
  if (!ok) throw new InputError(msg)
}
function content(value, max) {
  check(typeof value === 'string' && value.trim() && value.length <= max, '입력 길이와 빈 항목을 확인하세요.')
  return value.trim()
}

export function standings(rows) {
  const stats = new Map()
  function entry(id) {
    if (!stats.has(id)) stats.set(id, { id, rating: 1000, wins: 0, losses: 0, ties: 0, rejects: 0 })
    return stats.get(id)
  }
  for (const { a, b, vote, source } of rows) {
    if (source !== 'api' || !vote) continue
    const x = entry(a.id),
      y = entry(b.id)
    if (vote === 'bad') {
      x.rejects++
      y.rejects++
      continue
    }
    const score = vote === 'a' ? 1 : vote === 'b' ? 0 : 0.5
    const delta = 32 * (score - 1 / (1 + 10 ** ((y.rating - x.rating) / 400)))
    x.rating += delta
    y.rating -= delta
    x[score === 1 ? 'wins' : score === 0 ? 'losses' : 'ties']++
    y[score === 0 ? 'wins' : score === 1 ? 'losses' : 'ties']++
  }
  return [...stats.values()]
    .sort((a, b) => b.rating - a.rating)
    .map((x) => ({ ...x, rating: Math.round(x.rating) }))
}

const unpack = (row) => row && { ...row, a: JSON.parse(row.a), b: JSON.parse(row.b) }
function blind(round) {
  if (!round) return null
  const { id, prompt, source, category, a, b } = round
  const hide = ({ text, limited }) => ({ text, limited })
  return { id, prompt, source, category, a: hide(a), b: hide(b) }
}

export function createArena(path, roster, answer = complete) {
  const db = new Database(path, { create: true })
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS battles (
      id TEXT PRIMARY KEY, prompt TEXT, category TEXT, source TEXT,
      a TEXT,b TEXT,created INTEGER,vote TEXT CHECK(vote IN ('a','b','tie','bad')), voted INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS single_open ON battles((1)) WHERE vote IS NULL;`)
  const pending = () => unpack(db.query('SELECT * FROM battles WHERE vote IS NULL').get())
  const voted = () =>
    db.query('SELECT * FROM battles WHERE vote IS NOT NULL ORDER BY rowid').all().map(unpack)
  let running = false
  const cast = db.transaction(({ id, vote }) => {
    check(['a', 'b', 'tie', 'bad'].includes(vote) && typeof id === 'string')
    const r = db
      .query('UPDATE battles SET vote=?,voted=? WHERE id=? AND vote IS NULL RETURNING *')
      .get(vote, Date.now(), id)
    check(r, '이미 투표했거나 종료된 대결입니다.')
    return unpack(r)
  })
  return {
    close: () => db.close(),
    state() {
      const rows = voted()
      return {
        models: roster.models.map(({ id, provider, model, external }) => ({ id, provider, model, external })),
        setup: roster.setup,
        pending: blind(pending()),
        running,
        count: rows.length,
        ranking: standings(rows),
        history: rows
          .slice(-100)
          .reverse()
          .map(({ id, prompt, source, category, vote, voted, a, b }) => ({
            id,
            prompt: prompt.slice(0, 135),
            source,
            category,
            vote,
            voted,
            a: a.id,
            b: b.id,
          })),
      }
    },
    export: () =>
      voted()
        .map((r) => JSON.stringify(r) + '\n')
        .join(''),
    detail(id) {
      const r = unpack(db.query('SELECT * FROM battles WHERE id=? AND vote IS NOT NULL').get(id))
      check(r, '완료한 대결만 조회할 수 있습니다.')
      return r
    },
    vote: cast,
    discard(id) {
      check(
        typeof id === 'string' &&
          db.query('DELETE FROM battles WHERE id=? AND vote IS NULL').run(id).changes === 1,
        '대결 상태가 바뀌었습니다.',
      )
    },
    async battle(body, signal) {
      check(!running && !pending(), '진행 중인 대결을 먼저 마쳐 주세요.')
      const prompt = content(body.prompt, 4000),
        category = content(body.category || '자유', 24)
      const source = body.source === 'manual' ? 'manual' : 'api'
      let pair
      running = true
      try {
        if (source === 'manual') {
          check(Array.isArray(body.answers) && body.answers.length === 2)
          pair = body.answers.map((o) => ({
            id: content(o?.id, 160),
            text: content(o?.text, 30000),
            ms: null,
            limited: false,
          }))
          check(pair[0].id !== pair[1].id, '두 모델의 이름을 구분해 주세요.')
        } else {
          check(
            Array.isArray(body.pool) && body.pool.length >= 2 && new Set(body.pool).size === body.pool.length,
            '서로 다른 모델을 두 개 이상 선택하세요.',
          )
          const pool = body.pool.map((id) => roster.models.find((m) => m.id === id))
          check(pool.every(Boolean), '알 수 없는 모델이 포함되어 있습니다.')
          check(
            !pool.some((m) => m.external) || body.allowExternal === true,
            '추가 공급자 전송에 동의해 주세요.',
          )
          const first = pool.splice(randomInt(pool.length), 1)[0],
            second = pool[randomInt(pool.length)]
          const controller = new AbortController()
          const combined = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(105000)])
          try {
            pair = await Promise.all([first, second].map((target) => answer(target, prompt, combined)))
          } catch (e) {
            controller.abort()
            const reason = /^HTTP [0-9]{3}$/.test(e.message) ? ' (' + e.message + ')' : ''
            throw new InputError(
              '두 답변을 모두 받지 못했습니다' +
                reason +
                '. 모델 연결과 사용 한도를 확인해 주세요. 결과는 저장하지 않았습니다.',
            )
          }
        }
        signal.throwIfAborted()
        if (randomInt(2)) pair.reverse()
        const id = randomUUID()
        db.query('INSERT INTO battles(id,prompt,category,source,a,b,created) VALUES(?,?,?,?,?,?,?)').run(
          id,
          prompt,
          category,
          source,
          JSON.stringify(pair[0]),
          JSON.stringify(pair[1]),
          Date.now(),
        )
        return blind(pending())
      } finally {
        running = false
      }
    },
  }
}
