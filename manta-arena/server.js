import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createArena, InputError, check } from './arena.js'
import { roster } from './providers.js'
import { createFit } from './fit.js'
import evidence from './evidence.json'
import { catalog, resolveDataset } from './coral.js'

const assets = new Set([
  '/index.html',
  '/app.js',
  '/style.css',
  '/manta.svg',
  '/duel.svg',
  '/blind.html',
  '/fit.css',
  '/fit.js',
])
export function start(arena, port, fit) {
  const headers = {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy':
      "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
    'Referrer-Policy': 'no-referrer',
  }
  const json = (obj, status = 200) => Response.json(obj, { headers, status })
  return Bun.serve({
    hostname: '127.0.0.1',
    port,
    idleTimeout: 120,
    maxRequestBodySize: 384000,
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
      try {
        if (request.method === 'GET') {
          if (assets.has(path)) return new Response(Bun.file(import.meta.dir + '/public' + path), { headers })
          if (fit && path === '/api/fit/datasets') return json(await catalog())
          if (fit && path === '/api/fit') {
            const run = fit.get(url.searchParams.get('id'))
            return json({ ...fit.info(), run, evidence })
          }
          if (path === '/api/state') return json(arena.state())
          if (path === '/api/detail') return json(arena.detail(url.searchParams.get('id') || ''))
        }
        if (request.method === 'POST') {
          if (
            request.headers.get('content-type') !== 'application/json' ||
            request.headers.get('x-arena') !== '1'
          )
            return json({}, 403)
          const body = await request.json().catch(() => null)
          check(body && typeof body === 'object')
          if (fit && path === '/api/fit/start') {
            const dataset = body.dataset == null ? undefined : await resolveDataset(body.dataset)
            const { id } = fit.start(body, dataset)
            return json({ id }, 202)
          }
          if (fit && path === '/api/fit/stop') {
            fit.cancel(body.id)
            return json({})
          }
          if (path === '/api/battle') return json(await arena.battle(body, request.signal))
          if (path === '/api/vote') return json(arena.vote(body))
          if (path === '/api/discard') {
            arena.discard(body.id)
            return json({})
          }
          if (path === '/api/export')
            return new Response(arena.export(), {
              headers: { ...headers, 'Content-Type': 'application/x-ndjson' },
            })
        }
        return json({}, 404)
      } catch (error) {
        return error instanceof InputError
          ? json({ error: error.message }, 400)
          : json({ error: '요청을 처리하지 못했습니다.' }, 500)
      }
    },
  })
}
if (import.meta.main) {
  process.umask(0o077)
  const dir = process.env.ARENA_DATA || join(homedir(), '.local/state/manta-arena')
  mkdirSync(dir, { mode: 0o700, recursive: true })
  const models = roster()
  const app = createArena(join(dir, 'matches.sqlite'), models)
  const fit = createFit(join(dir, 'fit.sqlite'), models)
  const server = start(app, Number(process.env.ARENA_PORT || 8344), fit)
  console.log('Manta Arena · ' + server.url)
}
