import { homedir } from 'node:os'
import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
import { check, Invalid, openStore, compare, jsonl } from './store.js'

const assets = new Set(['/index.html', '/style.css', '/app.js', '/manta.svg', '/reef.svg'])
export function start(store, port) {
  const headers = {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy':
      "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  }
  const json = (data, status = 200) => Response.json(data, { headers, status })
  return Bun.serve({
    hostname: '127.0.0.1',
    port,
    maxRequestBodySize: 10000000,
    async fetch(request, server) {
      const host = request.headers.get('host'),
        origin = request.headers.get('origin')
      if (
        !['localhost:' + server.port, '127.0.0.1:' + server.port].includes(host) ||
        (origin && origin !== 'http://' + host)
      )
        return json({}, 403)
      const url = new URL(request.url),
        path = url.pathname === '/' ? '/index.html' : url.pathname
      if (request.method === 'GET' && assets.has(path))
        return new Response(Bun.file(import.meta.dir + '/public' + path), { headers })
      if (request.headers.get('x-coral') !== '1') return json({}, 403)
      try {
        if (request.method === 'GET') {
          if (path === '/api/datasets') return json(store.list())
          if (path === '/api/arena')
            return json(
              store
                .list()
                .filter((m) => m.type === 'arena')
                .map(({ id, version, title, roles, sha256 }) => ({ id, version, title, roles, sha256 })),
            )
          const id = url.searchParams.get('id'),
            v = Number(url.searchParams.get('version'))
          if (path === '/api/version' || path === '/api/export' || path === '/api/arena/version') {
            check(id && Number.isSafeInteger(v) && v > 0, '버전을 지정하세요.')
            const { meta, rows } = store.get(id, v)
            if (path === '/api/arena/version') {
              check(
                meta.type === 'arena' && url.searchParams.get('sha256') === meta.sha256,
                'Arena 버전 불일치',
              )
              return json({ meta, rows })
            }
            if (path === '/api/export') {
              check(meta.type !== 'manifest', '원문이 없는 참조 자료입니다.')
              const mode = url.searchParams.get('mode') || 'inputs'
              check(['inputs', 'full'].includes(mode), '내보내기 형식을 확인하세요.')
              const inputs = mode === 'inputs'
              const lines = inputs ? rows.map(({ id, prompt, context }) => ({ id, prompt, context })) : rows
              return new Response(jsonl(lines), {
                headers: { ...headers, 'Content-Type': 'application/x-ndjson' },
              })
            }
            const from = Number(url.searchParams.get('from') ?? v - 1)
            const diff = from > 0 ? compare(store.get(id, from).rows, rows) : null
            return json({ meta, rows, diff })
          }
        }
        if (request.method === 'POST' && ['/api/check', '/api/publish'].includes(path)) {
          if (request.headers.get('content-type') !== 'application/json') return json({}, 415)
          const body = await request.json().catch(() => null)
          check(body && typeof body === 'object')
          if (path === '/api/check') {
            const { meta, diff } = store.plan(body)
            return json({ meta, diff })
          }
          return json(store.publish(body), 201)
        }
        return json({}, 404)
      } catch (e) {
        return e instanceof Invalid
          ? json({ error: e.message }, 400)
          : json({ error: '요청을 처리하지 못했습니다.' }, 500)
      }
    },
  })
}
if (import.meta.main) {
  process.umask(0o077)
  const dir = process.env.CORAL_DATA || join(homedir(), '.local/state/manta-coral')
  mkdirSync(dir, { mode: 0o700, recursive: true })
  const db = openStore(join(dir, 'catalog.sqlite'))
  const server = start(db, Number(process.env.CORAL_PORT || 8345))
  console.log('Manta Coral · ' + server.url)
}
