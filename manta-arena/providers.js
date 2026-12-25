import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const sources = [
  ['Anthropic', 'ANTHROPIC', 'https://api.anthropic.com/v1'],
  ['OpenAI', 'OPENAI', 'https://api.openai.com/v1'],
  ['Gemini', 'GEMINI', 'https://generativelanguage.googleapis.com/v1beta/openai'],
  ['OpenRouter', 'OPENROUTER', 'https://openrouter.ai/api/v1'],
  ['Ollama', 'OLLAMA', 'http://127.0.0.1:11434/v1'],
  ['호환 API', 'COMPAT', ''],
]

export function roster(env = process.env) {
  const models = [],
    setup = []
  function add(provider, model, url, key, external) {
    if (!model || model.length > 160 || /[\x00-\x1f]/.test(model)) return
    const id = provider + ' · ' + model
    if (!models.some((x) => x.id === id)) models.push({ id, provider, model, url, key, external })
  }
  const configRoot = env.XDG_CONFIG_HOME || join(homedir(), '.config')
  const router = join(configRoot, 'remora', 'router.json')
  const routed = !env.MANTA_SERVE_CONFIG && existsSync(router)
  try {
    const path = routed ? router : env.MANTA_SERVE_CONFIG || join(configRoot, 'manta-serve/config.json')
    const config = JSON.parse(readFileSync(path, 'utf8'))
    const key = readFileSync(routed ? join(configRoot, 'remora', 'arena.key') : config.tokenFile, 'utf8').trim()
    const port = routed ? 8343 : Number(config.port || 8341)
    if (routed && (config.port !== port || key.length < 24)) throw Error('Remora configuration')
    const base = 'http://127.0.0.1:' + port + '/v1'
    // Benchmark fixed IDs only. A failover alias would mix different models in a single score.
    for (const m of config.models) {
      if (routed && !Object.hasOwn(config.rules?.arena?.models || {}, m.id)) continue
      add(routed ? 'Remora' : 'Manta Serve', m.id, base, key, routed && m.dataScope !== 'local')
    }
    if (routed && !models.length) throw Error('No pinned Remora models')
  } catch {
    setup.push(routed ? { provider: 'Remora', needs: ['router.json', 'arena.key'] }
      : { provider: 'Manta Serve', needs: ['MANTA_SERVE_CONFIG'] })
  }
  for (const [provider, prefix, base] of sources) {
    const key = env[prefix + '_API_KEY']?.trim()
    const names = (env[prefix + '_MODELS'] || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    const url = ((['COMPAT', 'OLLAMA'].includes(prefix) && env[prefix + '_BASE_URL']) || base).replace(
      /\/+$/,
      '',
    )
    const needs = []
    if (!url) needs.push(prefix + '_BASE_URL')
    if (!key && !['COMPAT', 'OLLAMA'].includes(prefix)) needs.push(prefix + '_API_KEY')
    if (!names.length) needs.push(prefix + '_MODELS')
    if (needs.length) {
      setup.push({ provider, needs })
      continue
    }
    const target = new URL(url)
    if (
      target.username ||
      target.password ||
      target.search ||
      target.hash ||
      (target.protocol !== 'https:' &&
        !(target.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)))
    )
      throw Error(prefix + ' 주소는 HTTPS 또는 로컬 HTTP를 사용하세요.')
    for (const name of names) add(provider, name, url, key, true)
  }
  return { models, setup }
}

async function request(target, prompt, signal, send, tools) {
  const { model, provider, key, url } = target
  const claude = provider === 'Anthropic'
  const headers = { 'Content-Type': 'application/json' }
  if (claude) {
    headers['x-api-key'] = key
    headers['anthropic-version'] = '2023-06-01'
  } else if (key) headers.Authorization = 'Bearer ' + key
  const body = { model, messages: [{ role: 'user', content: prompt }] }
  body[provider === 'OpenAI' ? 'max_completion_tokens' : 'max_tokens'] = 512
  if (tools) {
    body.tools = tools.map(({ name, description, schema }) =>
      claude
        ? { name, description, input_schema: schema }
        : { type: 'function', function: { name, description, parameters: schema } },
    )
  }
  const start = performance.now()
  const response = await send(url + (claude ? '/messages' : '/chat/completions'), {
    method: 'POST',
    redirect: 'error',
    signal,
    headers,
    body: JSON.stringify(body),
  })
  if (!response.ok) throw Error('HTTP ' + response.status)
  const result = await response.json()
  return { result, claude, start }
}

export async function complete(target, prompt, signal, send = fetch) {
  const { result, claude, start } = await request(target, prompt, signal, send)
  const raw = claude
    ? result.content
        ?.filter((b) => b.type === 'text')
        .map((b) => b.text)
        .join('\n')
    : result.choices?.[0]?.message?.content
  const text = typeof raw === 'string' ? raw.replace(/^\s*<think>[\s\S]*?<\/think>/, '').trim() : ''
  if (!text || text.length > 50000 || /<think>/i.test(text)) throw Error('No final response')
  return {
    id: target.id,
    text,
    ms: Math.round(performance.now() - start),
    limited: ['length', 'max_tokens'].includes(claude ? result.stop_reason : result.choices[0].finish_reason),
  }
}

export async function nextAction(target, prompt, tools, signal, send = fetch) {
  const { result, claude } = await request(target, prompt, signal, send, tools)
  const choice = result.choices?.[0]
  const usage = result.usage
  const input = claude ? usage?.input_tokens : usage?.prompt_tokens
  let output = claude ? usage?.output_tokens : usage?.completion_tokens
  // Gemini's OpenAI endpoint can report thinking tokens only in the total.
  if (target.provider === 'Gemini' && Number.isSafeInteger(input) && Number.isSafeInteger(usage?.total_tokens)
    && usage.total_tokens >= input && Number.isSafeInteger(output)) {
    output = Math.max(output, usage.total_tokens - input)
  }
  const tokens = Number.isFinite(input) && Number.isFinite(output) ? { input, output } : null
  const limited = ['length', 'max_tokens'].includes(claude ? result.stop_reason : choice?.finish_reason)
  const text = claude
    ? result.content
        ?.filter((x) => x.type === 'text')
        .map((x) => x.text)
        .join('')
    : choice?.message?.content
  const calls = claude ? result.content?.filter((x) => x.type === 'tool_use') : choice?.message?.tool_calls
  const actions = (calls || []).map((c) => {
    const name = claude ? c.name : c.function?.name
    let args
    try {
      args = claude ? c.input : JSON.parse(c.function.arguments)
    } catch {
      args = null
    }
    return { name, args }
  })
  return { actions, tokens, limited, text: typeof text === 'string' ? text.trim() : '' }
}
