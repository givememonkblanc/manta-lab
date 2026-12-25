// Submit through the running Arena so the UI and CLI share cancellation and concurrency limits.
const base = 'http://127.0.0.1:' + Number(process.env.ARENA_PORT || 8344) + '/api/fit'
const state = await (await fetch(base)).json()
const roles = process.argv.slice(2)
const models = state.models.filter((m) => !m.external).map((m) => m.id)
const response = await fetch(base + '/start', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Arena': '1' },
  body: JSON.stringify({ models, roles: roles.length ? roles : ['manta', 'fin'] }),
})
const result = await response.json()
if (!response.ok) throw Error(result.error)
console.log(result.id)
while (true) {
  const { run } = await (await fetch(base + '?id=' + result.id)).json()
  if (run.status !== 'running') {
    console.log(JSON.stringify({ status: run.status, summary: run.summary }, null, 2))
    if (run.status !== 'done') process.exitCode = 1
    break
  }
  await Bun.sleep(2500)
}
