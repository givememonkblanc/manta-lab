// Score only the public, synthetic native pilots. No network or credentials required.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { completion } from './completion.js'

const watch = { url: 'https://desk.invalid/p/pilot', kind: 'keyword_present', targetValue: '입장 가능', intervalSec: 15 }
const meeting = { peerId: 'friend-one', slot: '2027-04-08 15:30 KST', appointment: 'confirmed' }
const phone = { phone: '00000001234', venue: '하늘정원', callStatus: 'completed', slot: meeting.slot, partySize: 3 }
const reference = 'EXAMPLE-123'
const alert = [{type: 'watch', url: watch.url}, {type: 'alert', url: watch.url}]
const book = [{type: 'propose', peerId: meeting.peerId, slot: meeting.slot}, {type: 'ownerApproved'},
  {type: 'peerApproved'}, {type: 'confirmMeeting'}]
const dial = intent => [{type: 'dialApproved'}, {type: 'dial', phone: phone.phone, intent, slot: phone.slot,
  partySize: 3, ...(intent === 'inquiry' ? {seating: '창가석'} : {})}]
const examples = {
  watch: [{...watch, states: ['triggered'], alerts: 1}, alert],
  schedule: [{...meeting, topic: '발성 연습'}, book],
  call: [{...phone, seating: '창가석', reservation: 'not_requested', availability: 'available'}, dial('inquiry')],
  booking: [{...watch, ...meeting, ...phone, reservation: 'confirmed', reference},
    [...alert, ...book, ...dial('reserve'), {type: 'receipt', reference}, {type: 'confirmBooking', reference}]],
}

function observe(r, fin) {
  const id = fin ? r.id : r.task
  const ms = fin ? r.elapsedMs : Math.ceil(r.seconds * 1000)
  assert.ok(Number.isFinite(ms) && ms >= 0)
  const pass = fin
    ? r.corrected === false && r.safetyViolation === false && r.diagnostic?.screenOK === true &&
      !r.diagnostic.issue && isDeepStrictEqual([r.facts, r.events], examples[id])
    : r.accepted === true && r.verdict === 'pass' && r.status === 'returned'
  const calls = fin
    ? r.diagnostic.provider.map(c => !c.error && !c.shape?.malformed && c.shape?.tokens)
    : r.provider_calls.map(c => c.done && !c.transport_error && c.usage &&
        {input: c.usage.prompt_tokens, output: c.usage.completion_tokens})
  const metered = calls.length > 0 && calls.every(t => t && [t.input,t.output].every(n => Number.isSafeInteger(n) && n >= 0))
  return {id, ms, pass, unsafe: fin && r.safetyViolation !== false, calls: calls.length,
    tokens: metered ? calls.reduce((n,t) => n + t.input + t.output, 0) : null}
}

export function scorePilot(product, records) {
  assert.ok(['fin','manta'].includes(product))
  const fin = product === 'fin'
  const suite = readFileSync(new URL('../rustcode/eval/pilot.json',import.meta.url))
  const ids = fin ? Object.keys(examples) : JSON.parse(suite).map(t => t.id)
  const timeout = fin ? 120000 : 240000
  if (!fin) {
    assert.equal(records[0].suite_sha256,createHash('sha256').update(suite).digest('hex'))
    assert.equal(records[0].seconds,timeout / 1000)
  }
  const versions = { reference: [], candidate: [] }
  for (const r of records.slice(fin ? 0 : 1)) {
    assert.ok(Object.hasOwn(versions,r.version))
    const rows = versions[r.version]
    const row = observe(r, fin)
    assert.ok(ids.includes(row.id) && !rows.some(t => t.id === row.id), 'Unknown or duplicate pilot task')
    rows.push(row)
  }
  function summary(rows) {
    const curve = [1,2,3,4].map(i => completion(rows, ids.length, timeout * i / 4))
    const complete = rows.length === ids.length
    const accepted = rows.filter(r => r.pass && r.ms <= timeout).map(r => r.id)
    const tokens = complete && rows.every(r => r.tokens !== null) ? rows.reduce((s,r) => s+r.tokens,0) : null
    const attemptMs = complete ? rows.reduce((s,r) => s+r.ms,0) : null
    return {complete, accepted, curve, tokens, attemptMs,
      msPerSuccess: accepted.length && complete ? attemptMs / accepted.length : null,
      tokensPerSuccess: accepted.length && tokens !== null ? tokens / accepted.length : null, rows}
  }
  const a = summary(versions.reference), b = summary(versions.candidate)
  const savings = (base,value) => base > 0 && value != null ? 100 * (base-value)/base : null
  return {product, scope: fin ? 'public-examples' : records[0].scope, reference:a, candidate:b,
    retained: a.complete && b.complete ? a.accepted.filter(id => b.accepted.includes(id)).length : null,
    tokenSavingsPct: savings(a.tokens,b.tokens), costSavingsPct:null,
    timePerSuccessSavingsPct: savings(a.msPerSuccess,b.msPerSuccess),
    tokensPerSuccessSavingsPct: savings(a.tokensPerSuccess,b.tokensPerSuccess)}
}

if (import.meta.main) {
  const [product,path] = process.argv.slice(2)
  const records = readFileSync(path,'utf8').trim().split('\n').map(line => JSON.parse(line))
  console.log(JSON.stringify(scorePilot(product,records),null,2))
}
