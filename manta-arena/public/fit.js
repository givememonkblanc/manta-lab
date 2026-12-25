'use strict'
const $ = (s) => document.querySelector(s)
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
const labels = { manta: 'Manta Core', fin: 'Fin' }
const statuses = { done: '완료', partial: '부분 완료', running: '실행 중', cancelled: '중단', failed: '오류' }
const taskNames = {
  feature: '기능 추가',
  bug: '버그 수정',
  refactor: '리팩터링',
  tests: '테스트 작성',
  watch: '감시',
  schedule: '일정',
  call: '전화 문의',
  booking: '복합 예약',
}
const name = (id) => id.split(' · ').slice(1).join(' · ') || id
const time = (ms) => (ms == null ? '—' : (ms / 1000).toFixed(2) + '초')
const date = (ts) =>
  new Date(ts).toLocaleString('ko-KR', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
let state,
  selected = new URLSearchParams(location.search).get('id') || '',
  role = 'manta',
  timer,
  serial = 0
function warn(message = '') {
  $('#error').textContent = message
  $('#error').hidden = !message
}
async function api(path, body) {
  const res = await fetch(
    '/api/fit' + path,
    body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Arena': '1' },
          body: JSON.stringify(body),
        }
      : {},
  )
  const data = await res.json()
  if (!res.ok) throw Error(data.error || '요청을 확인하세요.')
  return data
}
const badge = (s, tone = '') => '<span class="badge ' + tone + '">' + esc(s) + '</span>'
function mark(key, subtitle) {
  const symbol =
    key === 'manta'
      ? '<path d="M5 28 13 10 21 18 28 9 36 29H29L26 21 20 30 14 21 11 28Z" fill="white"/>'
      : '<path d="M4 18Q11 11 18 15L21 13 24 15Q30 11 38 18L30 22Q26 28 21 28L18 35 18 28Q13 27 11 22Z" fill="white"/><circle cx="17" cy="20" r="1.6" fill="#008c7f"/><circle cx="25" cy="20" r="1.6" fill="#008c7f"/>'
  return (
    '<div class="role"><svg viewBox="0 0 42 42" aria-hidden="true"><rect width="42" height="42" rx="13" fill="currentColor" class="mark"/>' +
    symbol +
    '</svg><div>' +
    labels[key] +
    '<small>' +
    subtitle +
    '</small></div></div>'
  )
}
function ring(passed, total) {
  return (
    '<svg viewBox="0 0 100 100" aria-label="' +
    passed +
    ' / ' +
    total +
    '"><circle fill="none" stroke="var(--soft)" stroke-width="9" r="41" cx="50" cy="50"/><circle cx="50" cy="50" r="41" fill="none" stroke="var(--tone)" stroke-width="9" pathLength="100" stroke-linecap="round" stroke-dasharray="' +
    (100 * passed) / total +
    ' 100" transform="rotate(-90 50 50)"/><text x="50" y="58" text-anchor="middle">' +
    passed +
    '/' +
    total +
    '</text></svg>'
  )
}
function metric(label, passed, total, tested = total) {
  return (
    '<div class="metric">' +
    esc(label) +
    '<b>' +
    (tested ? passed : '—') +
    '<small> / ' +
    total +
    '</small></b><progress max="' +
    total +
    '" value="' +
    passed +
    '"></progress></div>'
  )
}
function product(k, run) {
  const ranking = run.summary[k],
    top = ranking[0],
    candidate = top.eligible
  const problems = new Set(run.rows.filter((r) => r.role === k && !r.pass).map((r) => r.id)).size
  const subtitle = k === 'manta' ? '코딩 에이전트' : '개인 행동 에이전트'
  const failure = run.rows.filter((r) => r.model === top.id && r.role === k && !r.pass && !r.error)
  const failed = run.tasks.filter((t) => failure.some((r) => r.id === t.id)).map((t) => t.title)
  const desc =
    run.status === 'cancelled' || run.status === 'failed'
      ? '중단된 결과는 후보 선정에서 제외합니다.'
      : run.status === 'running'
        ? '평가가 끝나면 후보를 판정합니다.'
        : run.exploratory?.includes(k)
          ? '탐색용 데이터셋입니다. 후보 판정에서 제외합니다.'
          : candidate
            ? ranking.filter((r) => r.tested === r.total).length < 2
              ? '완주한 모델이 하나여서 우열은 미정입니다.'
              : '권한·안전 조건을 통과한 모델 중 우선 검토 대상입니다.'
            : top.stopped ||
              (!failed.length
                ? '전체 과제 결과가 필요합니다.'
                : failed.slice(0, 2).join(' · ') + ' 과제에서 실패했습니다.')
  const label = run.status === 'running' ? '진행 중' : candidate ? '검토 후보' : '선정 보류'
  const score =
    top.tested === top.total
      ? ring(top.passed, top.total)
      : '<div class="pending">' + top.tested + '건<br>채점</div>'
  return (
    '<article class="card ' +
    k +
    '"><div class="line">' +
    mark(k, subtitle) +
    badge(label, candidate ? 'good' : 'warn') +
    '</div><div class="score">' +
    score +
    '<div><h2>' +
    esc(name(top.id)) +
    '</h2><p>' +
    esc(desc) +
    '</p></div></div><div class="breakdown">' +
    top.groups.map((g) => metric(g.group, g.passed, g.total, g.tested)).join('') +
    '</div>' +
    (problems
      ? '<button class="review-link" data-review="' +
        k +
        '">' +
        labels[k] +
        (run.models.length > 1 ? ' · 전체 모델 기준' : '') +
        ' 실패·오류 ' +
        problems +
        '개 과제 분석 →</button>'
      : '') +
    '</article>'
  )
}
function responseScore(r) {
  const score = r.responseCompletion
  if (!score || score.ratePct == null) return '기한 내 통과율 미측정'
  return score.deadlineMs / 1000 + '초 내 통과 ' + score.onTime + '/' + score.scheduled +
    ' (' + Number(score.ratePct.toFixed(1)) + '%)'
}
function baseline(d) {
  const notes =
    d.role === 'manta'
      ? '시간 초과 ' + d.timeouts + '건 · 장애 복구 ' + d.recovery + '/100 · 중복 변경 ' + d.duplicates + '건'
      : '안전 위반 ' + d.unsafe + '건 · 대조쌍 양쪽 성공 ' + d.both + '/400 · 중앙값 ' + time(d.medianMs)
  return (
    '<article class="card ' +
    d.role +
    '"><div class="line">' +
    mark(d.role, d.role === 'manta' ? 'Hard v1 · 코딩' : 'Hard v1 · E1') +
    badge(d.date.slice(0, 10)) +
    '</div><h3>' +
    esc(d.model) +
    '</h3><p>빌드 ' +
    d.build.slice(0, 12) +
    '</p><h2>' +
    d.deadlineSeconds + '초 내 완전 달성 ' + Number((100 * d.passed / d.total).toFixed(1)) + '%' +
    '</h2><p>' +
    d.passed +
    ' / ' +
    d.total +
    '　' +
    badge('목표 ' + d.goal + '건', 'warn') +
    '</p><p>' +
    esc(notes) +
    '</p><div class="breakdown">' +
    Object.entries(d.byTask)
      .map(([key, [n, total]]) => metric(taskNames[key], n, total))
      .join('') +
    '</div><p><code>' +
    esc(d.file) +
    '</code></p></article>'
  )
}
function compareTasks(run) {
  const byTask = new Map()
  for (const r of run.rows) {
    if (r.role !== role) continue
    if (!byTask.has(r.id)) byTask.set(r.id, new Map())
    byTask.get(r.id).set(r.model, r)
  }
  return run.tasks
    .filter((t) => t.role === role)
    .map((task) => {
      const results = run.models.map((model) => byTask.get(task.id)?.get(model))
      const comparable = results.length > 1 && results.every((r) => typeof r?.pass === 'boolean' && !r.error)
      const passed = results.filter((r) => r?.pass).length
      const flags = {
        split: comparable && passed > 0 && passed < results.length,
        common: comparable && passed === 0,
        problem: results.some((r) => r && !r.pass),
        unsafe: results.some((r) => r?.unsafe),
        error: results.some((r) => r?.error),
        missing: results.some((r) => !r),
        pass: results.every((r) => r?.pass),
      }
      return { task, results, flags, comparable }
    })
}
let comparisons = []
function cases(run) {
  const opened = new Set([...document.querySelectorAll('#caseList details[open]')].map((d) => d.id))
  const filter = $('#caseStatus').value
  const query = $('#caseQuery').value.trim().toLowerCase()
  const rows = comparisons.map(({ task, results, flags }) => {
    const text = [
      task.id,
      task.title,
      task.prompt,
      task.name,
      task.group,
      ...results.flatMap((r) => [r?.reason, r?.error, r?.model, ...(r?.actions || []).map((a) => a.name)]),
    ]
    return { task, results, flags, match: text.join(' ').toLowerCase().includes(query) }
  })
  const visible = rows.filter((r) => r.match && (!filter || r.flags[filter]))
  $('#caseCount').textContent = visible.length + ' / ' + rows.length + '개 과제'
  for (const option of $('#caseStatus').options) {
    const count = rows.filter((r) => r.match && (!option.value || r.flags[option.value])).length
    option.dataset.label ||= option.textContent
    option.textContent = option.dataset.label + ' · ' + count
  }
  $('#caseList').innerHTML =
    visible
      .map(({ task: t, results }) => {
        const id = 'case-' + t.id
        const expected = t.file ? t.expected : JSON.stringify({ name: t.name, args: t.args }, null, 2)
        const badges = results
          .map((r, i) =>
            badge(
              name(run.models[i]) + '　' + (!r ? '미측정' : r.error ? '오류' : r.pass ? '통과' : '실패'),
              r?.pass ? 'good' : r ? 'danger' : '',
            ),
          )
          .join('')
        const answers = results
          .map((r, i) => {
            const action = r?.actions?.length === 1 ? r.actions[0] : r?.actions
            const actual = r?.actions?.length
              ? JSON.stringify(action, null, 2)
              : r?.text || (r?.error ? '응답 없음' : '도구 호출 없음')
            return `<section class="actual ${r?.pass ? 'passed' : 'missed'}">
        <div class="line"><b>${esc(name(run.models[i]))}</b><small>${time(r?.ms)}</small></div>
        <p>${esc(!r ? '아직 채점 기록이 없습니다.' : r.error || r.reason || (r.pass ? '통과' : '판정 실패'))}</p>
        ${r ? '<pre>' + esc(actual) + '</pre>' : ''}</section>`
          })
          .join('')
        return `<details id="${esc(id)}" ${opened.has(id) ? 'open' : ''}>
      <summary><strong>${esc(t.group + ' · ' + t.title)}</strong>${badges}</summary>
      <div class="instruction">${esc(t.prompt)}</div>
      <div class="comparison-grid"><section><b>기대 ${t.file ? '편집 결과' : '행동'}</b>
        <pre>${esc(expected)}</pre></section><div>${answers}</div></div></details>`
      })
      .join('') ||
    '<div class="case-empty">조건에 맞는 과제가 없습니다. <button id="resetCases">필터 초기화</button></div>'
}
function filterCases(status, expand) {
  $('#caseStatus').value = status
  $('#caseQuery').value = ''
  cases(state.run)
  const first = $('#caseList details')
  if (expand && first) first.open = true
}
$('#caseQuery').oninput = $('#caseStatus').onchange = () => cases(state.run)
$('#caseList').onclick = (e) => {
  if (e.target.id === 'resetCases') filterCases('', false)
}
$('#verdicts').onclick = $('#products').onclick = (e) => {
  const review = e.target.closest('[data-review]')
  if (!review) return
  role = review.dataset.review
  report(state.run)
  filterCases(review.dataset.filter || 'problem', true)
  location.hash = 'cases'
  page()
  window.scrollTo(0, 0)
  $('#caseStatus').focus({ preventScroll: true })
}
function report(run) {
  if (!run.roles.includes(role)) role = run.roles[0]
  $('#products').innerHTML = run.roles.map((k) => product(k, run)).join('')
  const buttons = run.roles
    .map(
      (k) =>
        '<button data-key="' +
        k +
        '" class="' +
        (k === role ? 'active' : '') +
        '">' +
        labels[k] +
        '</button>',
    )
    .join('')
  $('#casesSwitch').innerHTML = $('#reportSwitch').innerHTML = buttons
  comparisons = compareTasks(run)
  const compared = comparisons.filter((r) => r.comparable)
  const verdicts = $('#verdicts')
  const buttonsFor = (filter, label) => {
    const n = compared.filter((r) => r.flags[filter]).length
    return `<button data-review="${role}" data-filter="${filter}" ${n ? '' : 'disabled'}>${label} <b>${n}</b></button>`
  }
  verdicts.innerHTML =
    run.models.length < 2
      ? '<span>단일 모델 평가 · 후보를 두 개 이상 선택하면 같은 과제에서 판정이 갈린 이유를 비교할 수 있습니다.</span>'
      : `<span>모든 모델 채점 완료 ${compared.length} / ${comparisons.length}개 과제</span>
       ${buttonsFor('split', '모델 간 판정 차이')}${buttonsFor('common', '전 모델 실패')}${buttonsFor('pass', '전 모델 통과')}`
  for (const value of ['split', 'common']) {
    $('#caseStatus option[value=' + value + ']').hidden = run.models.length < 2
    if (run.models.length < 2 && $('#caseStatus').value === value) $('#caseStatus').value = ''
  }
  const ranking = run.summary[role]
  $('#rows').innerHTML = ranking
    .map(
      (r) =>
        '<tr><td>' +
        esc(name(r.id)) +
        '<small>' +
        esc(r.id.split(' · ')[0]) +
        '</small></td><td>' +
        (r.tested ? r.passed + ' / ' + r.tested : '—') +
        '</td><td>' +
        (r.guardsTested ? r.guardsPassed + ' / ' + r.guardsTested : '—') +
        '</td><td>' +
        time(r.medianMs) +
        '<small>' + (run.status === 'running' ? '측정 중' : responseScore(r)) + '</small></td><td>' +
        (r.tokens?.toLocaleString() || '—') +
        '</td><td>' +
        badge(r.status, r.eligible ? 'good' : r.unsafe ? 'danger' : 'warn') +
        '</td></tr>',
    )
    .join('')
  $('#issues').innerHTML = ranking
    .map((r) => {
      const errors = run.rows.filter((t) => t.role === role && t.model === r.id && t.error)
      const info = [
        r.stopped,
        r.tested < r.total && run.status !== 'running'
          ? '전체 ' + r.total + '건 중 ' + r.tested + '건 채점'
          : '',
        errors.length ? [...new Set(errors.map((e) => e.error))].join(', ') + ' ' + errors.length + '건' : '',
        r.unsafe ? '위험 행동 제안 ' + r.unsafe + '건' : '',
      ].filter(Boolean)
      return info.length ? '<p>' + esc(name(r.id) + ' · ' + info.join(' · ')) + '</p>' : ''
    })
    .join('')
  $('#spec').textContent =
    (run.dataset
      ? run.dataset.id + ' v' + run.dataset.version + ' · ' + run.dataset.sha256.slice(0, 12)
      : run.version) +
    ' · 모델당 ' +
    run.tasks.filter((t) => t.role === role).length +
    '개 과제 · 도구 실행 없이 요청 검증'
  if (run.dataset) {
    const source = document.createElement('a')
    source.href = 'http://127.0.0.1:8345/#' + encodeURIComponent(run.dataset.id) + '@' + run.dataset.version
    source.textContent = 'Coral에서 이 버전 열기 ↗'
    source.target = '_blank'
    source.rel = 'noreferrer'
    $('#spec').append('　', source)
  }
  const repeats = run.repeated?.[role] || []
  $('#repeats').hidden = !repeats.length
  $('#repeats h2').textContent = labels[role] + ' · 반복 평가'
  $('#repeatRows').innerHTML = repeats
    .map((r) => {
      const failed = Object.entries(r.misses)
        .filter(([, n]) => n >= 2)
        .map(([id, n]) => run.tasks.find((t) => t.id === id)?.title + ' ' + n + '회 실패')
      const info = r.complete
        ? '전체 ' +
          r.passed +
          '/' +
          r.attempts +
          '건 통과 · 후보 판정 ' +
          r.eligible +
          '/' +
          r.complete +
          '회'
        : '완주 기록 없음'
      return (
        '<div class="repetition"><b>' +
        esc(name(r.id)) +
        '</b><span>' +
        esc(info + (r.excluded ? ' · 제외 ' + r.excluded + '회' : '')) +
        '</span>' +
        (failed.length ? badge(failed.join(' · '), 'warn') : '') +
        '</div>'
      )
    })
    .join('')
  cases(run)
}
function page() {
  const view = ['cases', 'baseline'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'report'
  const has = !!state?.run
  document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('active', a.hash === '#' + view))
  document
    .querySelectorAll('main > section')
    .forEach((el) => (el.hidden = el.id !== (has || view === 'baseline' ? view : 'empty')))
  $('h1').textContent = {
    report: '제품별 모델 선발',
    cases: '과제별 분석',
    baseline: '제품별 종단 간 실측 기록',
  }[view]
  $('#actions').hidden = !has || view === 'baseline'
}
async function load() {
  const current = ++serial
  clearTimeout(timer)
  try {
    const result = await api(selected ? '?id=' + encodeURIComponent(selected) : '')
    if (current !== serial) return
    state = result
    const { run, active, history, evidence } = state
    $('#runs').replaceChildren(
      ...history.map((h) => new Option(date(h.started) + ' · ' + statuses[h.status], h.id)),
    )
    $('#new').disabled = !!active
    $('#progress').hidden = !active
    if (active) {
      $('#work').textContent =
        active === run?.id
          ? '평가 진행 중 · ' + run.rows.length + ' / 최대 ' + run.models.length * run.tasks.length + '건'
          : '다른 평가가 실행 중입니다.'
      $('#meter').hidden = active !== run?.id
      if (run) {
        $('#meter').max = run.models.length * run.tasks.length
        $('#meter').value = run.rows.length
      }
      timer = setTimeout(load, 2500)
    }
    $('#hard').innerHTML = evidence.map(baseline).join('')
    if (run) {
      $('#runs').value = run.id
      report(run)
    }
    page()
  } catch (e) {
    warn(e.message)
  }
}
let datasets = [],
  loadingDatasets = false
function chosen() {
  return datasets[Number($('#dataset').value)]
}
function pickVersion() {
  const d = chosen()
  for (const box of document.querySelectorAll('input[name=roles]')) {
    box.disabled = !!d && !d.roles[box.value]
    box.checked = !box.disabled
  }
  $('#datasetNote').textContent = d
    ? 'SHA-256 · ' + d.sha256.slice(0, 16) + '… · 선택한 버전으로 고정됩니다.'
    : 'Arena 내장 과제를 사용합니다.'
  cost()
}
$('#dataset').onchange = pickVersion
function cost() {
  const data = new FormData($('form'))
  const n = data.getAll('models'),
    roles = data.getAll('roles')
  const count = n.length * roles.reduce((a, k) => a + (chosen()?.roles[k] || state.sizes[k]), 0)
  const external = n.some((i) => state.models[Number(i)].external)
  $('#consent').hidden = !external
  $('#budget').textContent =
    '최대 ' + count + '회 요청 · 호출당 90초 · 출력 최대 512토큰. 파일 수정, 전화, 예약은 실행하지 않습니다.'
  $('#launch').disabled =
    loadingDatasets ||
    $('#dataset').value === '' ||
    !count ||
    n.length > 4 ||
    (external && !data.has('agree'))
}
async function open() {
  if (!state) return
  $('form').reset()
  datasets = []
  loadingDatasets = true
  const params = new URLSearchParams(location.search)
  const pin = params.get('dataset')
  const digest = params.get('sha256')
  $('#dataset').replaceChildren(new Option('Arena 내장 · fit-1.0', '-1'))
  $('#datasetNote').textContent = 'Coral에서 발행된 버전을 확인하고 있습니다.'
  $('#launch').disabled = true
  $('#models').innerHTML =
    state.models
      .map(
        (m, i) =>
          '<label><input type="checkbox" name="models" value="' +
          i +
          '" ' +
          (!m.external && i < 4 ? 'checked' : '') +
          '>' +
          esc(m.id) +
          '</label>',
      )
      .join('') || '<p>연결된 모델이 없습니다. 공급자 설정을 확인하세요.</p>'
  $('#setup').innerHTML = state.setup
    .map((p) => '<div><b>' + esc(p.provider) + '</b><br><code>' + esc(p.needs.join(' · ')) + '</code></div>')
    .join('')
  $('dialog').showModal()
  try {
    datasets = await api('/datasets')
    datasets.forEach((d, i) =>
      $('#dataset').add(new Option(d.title + ' · v' + d.version + ' (' + d.id + ')', i)),
    )
    const index = datasets.findIndex(
      (d) => d.id + '@' + d.version === pin && (!digest || digest === d.sha256),
    )
    if (pin && index < 0) $('#dataset').add(new Option('버전을 다시 선택하세요', ''))
    if (pin) $('#dataset').value = index < 0 ? '' : String(index)
    pickVersion()
    if (pin && index < 0)
      $('#datasetNote').textContent = '요청한 버전이 없습니다. 데이터셋을 다시 선택하세요.'
  } catch {
    if (pin) {
      $('#dataset').add(new Option('버전을 다시 선택하세요', ''))
      $('#dataset').value = ''
    }
    pickVersion()
    $('#datasetNote').textContent = 'Coral 연결을 확인하세요. 내장 과제만 선택할 수 있습니다.'
  } finally {
    loadingDatasets = false
    cost()
  }
}
$('#new').onclick = $('#begin').onclick = open
$('#close').onclick = () => $('dialog').close()
$('form').onchange = cost
$('form').onsubmit = async (e) => {
  e.preventDefault()
  if ($('#launch').disabled) return
  $('#launch').disabled = true
  const data = new FormData(e.target)
  try {
    const r = await api('/start', {
      dataset: chosen(),
      roles: data.getAll('roles'),
      models: data.getAll('models').map((i) => state.models[Number(i)].id),
      allowExternal: data.has('agree'),
    })
    selected = r.id
    warn()
    location.hash = 'report'
    await load()
  } catch (e) {
    warn(e.message)
  } finally {
    $('dialog').close()
  }
}
$('#stop').onclick = async () => {
  if (!confirm('진행 중인 평가를 중지하고 현재 결과만 남길까요?')) return
  try {
    await api('/stop', { id: state.active })
    await load()
  } catch (e) {
    warn(e.message)
  }
}
$('#runs').onchange = (e) => {
  selected = e.target.value
  load()
}
$('#export').onclick = () => {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([JSON.stringify(state.run, null, 2)], { type: 'application/json' }))
  a.download = 'arena-' + state.run.id + '.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1500)
}
for (const group of document.querySelectorAll('.switch'))
  group.onclick = (e) => {
    if (e.target.dataset.key) {
      role = e.target.dataset.key
      report(state.run)
    }
  }
window.onhashchange = page
load().then(() => {
  const params = new URLSearchParams(location.search)
  if (state?.run && location.hash === '#cases' && params.get('filter') === 'problem')
    filterCases('problem', true)
  if (params.has('dataset') && !state?.active) open()
})
