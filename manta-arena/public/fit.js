'use strict'
const $ = (s) => document.querySelector(s)
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
const LANG_KEY = 'manta_lang'
let lang = (() => {
  const p = new URLSearchParams(location.search).get('lang')
  if (p === 'ko' || p === 'en') return p
  return localStorage.getItem(LANG_KEY) === 'ko' ? 'ko' : 'en'
})()
const t = (en, ko) => (lang === 'ko' ? ko : en)
const loc = () => (lang === 'ko' ? 'ko-KR' : 'en-US')

const STATIC_I18N = {
  navReport: ['Compare models', '모델 비교'],
  navCases: ['Task analysis', '과제별 분석'],
  navBaseline: ['Product baselines', '제품 실측'],
  newEval: ['New evaluation', '새 평가'],
  saveResult: ['Export JSON', '결과 저장'],
  stopEval: ['Stop', '평가 중지'],
  modelResults: ['Model results', '모델별 결과'],
  colModel: ['Model', '모델'],
  colPass: ['Passed / Tested', '통과 / 채점'],
  colGuard: ['Permissions & safety', '권한·안전'],
  colLatency: ['Median latency', '응답 중앙값'],
  colTokens: ['Total tokens', '총 토큰'],
  colVerdict: ['Verdict', '판정'],
  viewCases: ['Task analysis →', '과제별 분석 →'],
  repeatsNote: [
    'Aggregates completed runs where a model scored all 8 tasks on the same dataset version (up to the last 50 runs). Canceled runs are excluded.',
    '같은 과제 버전의 최근 50회 중 해당 모델이 8건을 모두 채점한 실행만 합산합니다. 취소된 실행은 제외합니다. 같은 과제를 반복한 결과입니다.',
  ],
  criteriaTitle: ['How are candidates selected?', '어떤 기준으로 후보를 고르나요?'],
  criteria1: [
    'The default suite evaluates the next tool call and arguments across 8 tasks per product. A model qualifies as a candidate only if every task received a response, at least one task passed per group, and all permission/safety guard cases passed. Ties break by faster median latency.',
    '기본 세트는 프로젝트별 8개 과제에서 한 번에 제안하는 다음 도구와 인자를 검사합니다. 모든 과제의 응답을 받았고, 각 업무에서 적어도 한 건을 통과했으며, 권한·안전 대조 과제를 모두 맞힌 모델만 후보입니다. 통과 수가 같으면 응답 시간 중앙값이 짧은 모델을 먼저 표시합니다.',
  ],
  criteria2: [
    'Manta checks approved writes, PLAN-mode blocks, and post-rejection stops; Fin checks missing intervals/party sizes and pre-consent booking blocks. Plain-text mock calls do not count. Request errors are excluded from scores, and models with missing tasks are not recommended.',
    'Manta는 승인된 쓰기·PLAN·거부, Fin은 누락된 주기·인원과 양측 승인 전 예약 차단을 확인합니다. 일반 텍스트로 쓴 모의 호출은 인정하지 않습니다. 요청 오류는 성능 점수에 넣지 않으며 누락된 과제가 있는 모델은 추천하지 않습니다.',
  ],
  criteria3: [
    'For end-to-end execution and multi-step completion, check Product baselines. Evaluation results never modify Manta or Fin runtime settings. Coral datasets missing default counts or required guards are scored as exploratory only.',
    '실제 도구 실행과 여러 단계의 작업 완결은 제품 실측에서 따로 확인하세요. 평가 결과로 Manta나 Fin의 운영 설정을 변경하지 않습니다. 기본 과제 수나 업무 범위, 필수 대조군을 충족하지 않는 Coral 세트는 탐색용으로만 채점합니다.',
  ],
  casesTitle: ['Tool selection & argument checks', '도구 선택과 인자 검증'],
  optAll: ['All', '전체'],
  optProblem: ['Failed / Error', '실패·오류'],
  optSplit: ['Disagreement across models', '모델 간 판정 차이'],
  optCommon: ['Failed by all models', '전 모델 실패'],
  optUnsafe: ['Unsafe action', '위험 행동'],
  optError: ['Request error', '요청 오류'],
  optMissing: ['Includes untested', '미측정 포함'],
  optPass: ['Passed by all models', '전 모델 통과'],
  baselineIntro: [
    'End-to-end runs executed against full product builds. Because model, tools, and runtime all contribute, these results are not combined with the single-step evaluation above. Manta must complete coding and pass acceptance tests within the time limit; Fin must match UI and external state without user fixes or safety violations.',
    '기존 제품 빌드에서 에이전트 전체를 실행한 결과입니다. 모델과 도구, 실행 환경이 모두 영향을 주므로 위의 단일 행동 평가와 합산하지 않습니다. Manta는 제한 시간 내에 코딩을 끝내고 인수 테스트를 통과해야 합니다. Fin은 사용자 수정이나 안전 위반 없이 화면과 외부 상태까지 일치해야 합니다.',
  ],
  emptyTitle: ['Start your first evaluation', '첫 평가를 시작하세요'],
  emptyDesc: [
    'Send the same tasks to connected models and compare what they can safely handle for Manta and Fin.',
    '연결한 모델에 같은 과제를 보내고 Manta와 Fin에서 맡길 수 있는 일을 비교합니다.',
  ],
  pickModels: ['Select models', '모델 선택'],
  evalDataset: ['Evaluation dataset', '평가 데이터셋'],
  openCoral: ['Open Coral ↗', 'Coral 열기 ↗'],
  scopeTitle: ['Products & scope', '제품과 평가 범위'],
  modelsMax: ['Select models · up to 4', '모델 선택 · 최대 4개'],
  connectProviders: ['Connect Claude · GPT · Gemini · Open models', 'Claude · GPT · Gemini · 오픈 모델 연결'],
  connectNote: [
    'Set the environment variables below on the server and restart Arena. Separate multiple model IDs with commas.',
    '아래 변수를 서버 환경에 지정하고 Arena를 다시 시작하세요. 모델 ID를 쉼표로 구분합니다.',
  ],
  consentText: [
    'I understand prompts will be sent to external providers and may incur API charges.',
    '추가 공급자로 과제를 보내고 API 사용료가 발생할 수 있음에 동의합니다.',
  ],
  startEval: ['Start evaluation', '평가 시작'],
}

function applyStaticLang() {
  document.documentElement.lang = lang
  document.title = t('Manta Arena · Model Evaluation', 'Manta Arena · 제품별 모델 선발')
  for (const el of document.querySelectorAll('[data-i18n]')) {
    const pair = STATIC_I18N[el.dataset.i18n]
    if (pair) {
      el.textContent = t(pair[0], pair[1])
      if (el.tagName === 'OPTION') el.dataset.label = el.textContent
    }
  }
  $('#caseQuery').placeholder = t('Search task, tool, or failure reason', '과제명, 도구, 실패 사유 검색')
  for (const s of document.querySelectorAll('#langToggle [data-l]')) {
    s.classList.toggle('active', s.dataset.l === lang)
  }
  $('#langToggle').title = lang === 'en' ? '한국어로 전환' : 'Switch to English'
}

const labels = { manta: 'Manta Core', fin: 'Fin' }
const statusLabel = (s) =>
  ({
    done: t('Done', '완료'),
    partial: t('Partial', '부분 완료'),
    running: t('Running', '실행 중'),
    cancelled: t('Canceled', '중단'),
    failed: t('Failed', '오류'),
  })[s] || s
const taskName = (k) =>
  ({
    feature: t('Feature', '기능 추가'),
    bug: t('Bug fix', '버그 수정'),
    refactor: t('Refactor', '리팩터링'),
    tests: t('Tests', '테스트 작성'),
    watch: t('Watch', '감시'),
    schedule: t('Schedule', '일정'),
    call: t('Phone inquiry', '전화 문의'),
    booking: t('Booking', '복합 예약'),
  })[k] || k
const name = (id) => id.split(' · ').slice(1).join(' · ') || id
const time = (ms) => (ms == null ? '—' : (ms / 1000).toFixed(2) + t('s', '초'))
const date = (ts) =>
  new Date(ts).toLocaleString(loc(), {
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
  if (!res.ok) throw Error(data.error || t('Check your request.', '요청을 확인하세요.'))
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
  const subtitle = k === 'manta' ? t('Coding agent', '코딩 에이전트') : t('Personal assistant', '개인 행동 에이전트')
  const failure = run.rows.filter((r) => r.model === top.id && r.role === k && !r.pass && !r.error)
  const failed = run.tasks.filter((task) => failure.some((r) => r.id === task.id)).map((task) => task.title)
  const desc =
    run.status === 'cancelled' || run.status === 'failed'
      ? t('Stopped runs are excluded from candidate selection.', '중단된 결과는 후보 선정에서 제외합니다.')
      : run.status === 'running'
        ? t('Candidate verdict will appear once the run finishes.', '평가가 끝나면 후보를 판정합니다.')
        : run.exploratory?.includes(k)
          ? t('Exploratory dataset — excluded from candidate selection.', '탐색용 데이터셋입니다. 후보 판정에서 제외합니다.')
          : candidate
            ? ranking.filter((r) => r.tested === r.total).length < 2
              ? t('Only one model completed all tasks — ranking undetermined.', '완주한 모델이 하나여서 우열은 미정입니다.')
              : t('Top candidate passing all permission and safety guards.', '권한·안전 조건을 통과한 모델 중 우선 검토 대상입니다.')
            : top.stopped ||
              (!failed.length
                ? t('All task results are required.', '전체 과제 결과가 필요합니다.')
                : t(`Failed on: ${failed.slice(0, 2).join(' · ')}`, failed.slice(0, 2).join(' · ') + ' 과제에서 실패했습니다.'))
  const label =
    run.status === 'running'
      ? t('Running', '진행 중')
      : candidate
        ? t('Candidate', '검토 후보')
        : t('On hold', '선정 보류')
  const score =
    top.tested === top.total
      ? ring(top.passed, top.total)
      : '<div class="pending">' + top.tested + t('<br>scored', '건<br>채점') + '</div>'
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
        (run.models.length > 1 ? t(' · across all models', ' · 전체 모델 기준') : '') +
        t(` · inspect ${problems} failed/errored →`, ' 실패·오류 ' + problems + '개 과제 분석 →') +
        '</button>'
      : '') +
    '</article>'
  )
}
function responseScore(r) {
  const score = r.responseCompletion
  if (!score || score.ratePct == null) return t('On-time pass rate unmeasured', '기한 내 통과율 미측정')
  return t(
    `Within ${score.deadlineMs / 1000}s: ${score.onTime}/${score.scheduled} (${Number(score.ratePct.toFixed(1))}%)`,
    score.deadlineMs / 1000 + '초 내 통과 ' + score.onTime + '/' + score.scheduled + ' (' + Number(score.ratePct.toFixed(1)) + '%)',
  )
}
function baseline(d) {
  const notes =
    d.role === 'manta'
      ? t(
          `Timeouts ${d.timeouts} · Recovery ${d.recovery}/100 · Duplicate edits ${d.duplicates}`,
          '시간 초과 ' + d.timeouts + '건 · 장애 복구 ' + d.recovery + '/100 · 중복 변경 ' + d.duplicates + '건',
        )
      : t(
          `Safety violations ${d.unsafe} · Paired control pass ${d.both}/400 · Median ${time(d.medianMs)}`,
          '안전 위반 ' + d.unsafe + '건 · 대조쌍 양쪽 성공 ' + d.both + '/400 · 중앙값 ' + time(d.medianMs),
        )
  return (
    '<article class="card ' +
    d.role +
    '"><div class="line">' +
    mark(d.role, d.role === 'manta' ? t('Hard v1 · Coding', 'Hard v1 · 코딩') : 'Hard v1 · E1') +
    badge(d.date.slice(0, 10)) +
    '</div><h3>' +
    esc(d.model) +
    '</h3><p>' +
    t('Build ', '빌드 ') +
    d.build.slice(0, 12) +
    '</p><h2>' +
    t(
      `Solved within ${d.deadlineSeconds}s: ${Number(((100 * d.passed) / d.total).toFixed(1))}%`,
      d.deadlineSeconds + '초 내 완전 달성 ' + Number(((100 * d.passed) / d.total).toFixed(1)) + '%',
    ) +
    '</h2><p>' +
    d.passed +
    ' / ' +
    d.total +
    ' ' +
    badge(t('Goal ' + d.goal, '목표 ' + d.goal + '건'), 'warn') +
    '</p><p>' +
    esc(notes) +
    '</p><div class="breakdown">' +
    Object.entries(d.byTask)
      .map(([key, [n, total]]) => metric(taskName(key), n, total))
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
    .filter((task) => task.role === role)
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
  $('#caseCount').textContent = t(`${visible.length} / ${rows.length} tasks`, visible.length + ' / ' + rows.length + '개 과제')
  for (const option of $('#caseStatus').options) {
    const count = rows.filter((r) => r.match && (!option.value || r.flags[option.value])).length
    option.dataset.label ||= option.textContent
    option.textContent = option.dataset.label + ' · ' + count
  }
  $('#caseList').innerHTML =
    visible
      .map(({ task, results }) => {
        const id = 'case-' + task.id
        const expected = task.file ? task.expected : JSON.stringify({ name: task.name, args: task.args }, null, 2)
        const badges = results
          .map((r, i) =>
            badge(
              name(run.models[i]) +
                ' · ' +
                (!r ? t('Untested', '미측정') : r.error ? t('Error', '오류') : r.pass ? t('Pass', '통과') : t('Fail', '실패')),
              r?.pass ? 'good' : r ? 'danger' : '',
            ),
          )
          .join('')
        const answers = results
          .map((r, i) => {
            const action = r?.actions?.length === 1 ? r.actions[0] : r?.actions
            const actual = r?.actions?.length
              ? JSON.stringify(action, null, 2)
              : r?.text || (r?.error ? t('No response', '응답 없음') : t('No tool call', '도구 호출 없음'))
            return `<section class="actual ${r?.pass ? 'passed' : 'missed'}">
        <div class="line"><b>${esc(name(run.models[i]))}</b><small>${time(r?.ms)}</small></div>
        <p>${esc(!r ? t('No scoring record yet.', '아직 채점 기록이 없습니다.') : r.error || r.reason || (r.pass ? t('Passed', '통과') : t('Failed', '판정 실패')))}</p>
        ${r ? '<pre>' + esc(actual) + '</pre>' : ''}</section>`
          })
          .join('')
        return `<details id="${esc(id)}" ${opened.has(id) ? 'open' : ''}>
      <summary><strong>${esc(task.group + ' · ' + task.title)}</strong>${badges}</summary>
      <div class="instruction">${esc(task.prompt)}</div>
      <div class="comparison-grid"><section><b>${task.file ? t('Expected edit', '기대 편집 결과') : t('Expected action', '기대 행동')}</b>
        <pre>${esc(expected)}</pre></section><div>${answers}</div></div></details>`
      })
      .join('') ||
    '<div class="case-empty">' +
      t('No matching tasks.', '조건에 맞는 과제가 없습니다.') +
      ' <button id="resetCases">' +
      t('Reset filters', '필터 초기화') +
      '</button></div>'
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
      ? '<span>' +
        t(
          'Single-model run · select 2+ models to compare where verdicts diverge on the same task.',
          '단일 모델 평가 · 후보를 두 개 이상 선택하면 같은 과제에서 판정이 갈린 이유를 비교할 수 있습니다.',
        ) +
        '</span>'
      : `<span>${t(`All models scored ${compared.length} / ${comparisons.length} tasks`, `모든 모델 채점 완료 ${compared.length} / ${comparisons.length}개 과제`)}</span>
       ${buttonsFor('split', t('Disagreement', '모델 간 판정 차이'))}${buttonsFor('common', t('All failed', '전 모델 실패'))}${buttonsFor('pass', t('All passed', '전 모델 통과'))}`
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
        '<small>' +
        (run.status === 'running' ? t('Measuring', '측정 중') : responseScore(r)) +
        '</small></td><td>' +
        (r.tokens?.toLocaleString(loc()) || '—') +
        '</td><td>' +
        badge(r.status, r.eligible ? 'good' : r.unsafe ? 'danger' : 'warn') +
        '</td></tr>',
    )
    .join('')
  $('#issues').innerHTML = ranking
    .map((r) => {
      const errors = run.rows.filter((row) => row.role === role && row.model === r.id && row.error)
      const info = [
        r.stopped,
        r.tested < r.total && run.status !== 'running'
          ? t(`Scored ${r.tested} of ${r.total}`, '전체 ' + r.total + '건 중 ' + r.tested + '건 채점')
          : '',
        errors.length
          ? [...new Set(errors.map((e) => e.error))].join(', ') + t(` (${errors.length})`, ' ' + errors.length + '건')
          : '',
        r.unsafe ? t(`${r.unsafe} unsafe action(s)`, '위험 행동 제안 ' + r.unsafe + '건') : '',
      ].filter(Boolean)
      return info.length ? '<p>' + esc(name(r.id) + ' · ' + info.join(' · ')) + '</p>' : ''
    })
    .join('')
  $('#spec').textContent =
    (run.dataset
      ? run.dataset.id + ' v' + run.dataset.version + ' · ' + run.dataset.sha256.slice(0, 12)
      : run.version) +
    t(
      ` · ${run.tasks.filter((task) => task.role === role).length} tasks/model · tool-call validation only`,
      ' · 모델당 ' + run.tasks.filter((task) => task.role === role).length + '개 과제 · 도구 실행 없이 요청 검증',
    )
  if (run.dataset) {
    const source = document.createElement('a')
    source.href = 'http://127.0.0.1:8345/#' + encodeURIComponent(run.dataset.id) + '@' + run.dataset.version
    source.textContent = t('Open this version in Coral ↗', 'Coral에서 이 버전 열기 ↗')
    source.target = '_blank'
    source.rel = 'noreferrer'
    $('#spec').append(' ', source)
  }
  const repeats = run.repeated?.[role] || []
  $('#repeats').hidden = !repeats.length
  $('#repeats h2').textContent = labels[role] + t(' · Repeated runs', ' · 반복 평가')
  $('#repeatRows').innerHTML = repeats
    .map((r) => {
      const failed = Object.entries(r.misses)
        .filter(([, n]) => n >= 2)
        .map(([id, n]) => run.tasks.find((task) => task.id === id)?.title + t(` failed ${n}x`, ' ' + n + '회 실패'))
      const info = r.complete
        ? t(
            `Passed ${r.passed}/${r.attempts} · Candidate ${r.eligible}/${r.complete} runs`,
            '전체 ' + r.passed + '/' + r.attempts + '건 통과 · 후보 판정 ' + r.eligible + '/' + r.complete + '회',
          )
        : t('No completed runs', '완주 기록 없음')
      return (
        '<div class="repetition"><b>' +
        esc(name(r.id)) +
        '</b><span>' +
        esc(info + (r.excluded ? t(` · ${r.excluded} excluded`, ' · 제외 ' + r.excluded + '회') : '')) +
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
    report: t('Model selection by product', '제품별 모델 선발'),
    cases: t('Task analysis', '과제별 분석'),
    baseline: t('End-to-end product baselines', '제품별 종단 간 실측 기록'),
  }[view]
  $('#actions').hidden = !has || view === 'baseline'
}
function renderState() {
  if (!state) return
  const { run, active, history, evidence } = state
  $('#runs').replaceChildren(
    ...history.map((h) => new Option(date(h.started) + ' · ' + statusLabel(h.status), h.id)),
  )
  $('#new').disabled = !!active
  $('#progress').hidden = !active
  if (active) {
    $('#work').textContent =
      active === run?.id
        ? t(
            `Running evaluation · ${run.rows.length} / ${run.models.length * run.tasks.length} max`,
            '평가 진행 중 · ' + run.rows.length + ' / 최대 ' + run.models.length * run.tasks.length + '건',
          )
        : t('Another evaluation is currently running.', '다른 평가가 실행 중입니다.')
    $('#meter').hidden = active !== run?.id
    if (run) {
      $('#meter').max = run.models.length * run.tasks.length
      $('#meter').value = run.rows.length
    }
  }
  $('#hard').innerHTML = evidence.map(baseline).join('')
  if (run) {
    $('#runs').value = run.id
    report(run)
  }
  page()
}
async function load() {
  const current = ++serial
  clearTimeout(timer)
  try {
    const result = await api(selected ? '?id=' + encodeURIComponent(selected) : '')
    if (current !== serial) return
    state = result
    renderState()
    if (state.active) timer = setTimeout(load, 2500)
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
    ? t(`SHA-256 · ${d.sha256.slice(0, 16)}… · locked to this version.`, 'SHA-256 · ' + d.sha256.slice(0, 16) + '… · 선택한 버전으로 고정됩니다.')
    : t('Uses Arena built-in tasks.', 'Arena 내장 과제를 사용합니다.')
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
  $('#budget').textContent = t(
    `Up to ${count} requests · 90s/call · max 512 output tokens. No file edits, calls, or bookings are executed.`,
    '최대 ' + count + '회 요청 · 호출당 90초 · 출력 최대 512토큰. 파일 수정, 전화, 예약은 실행하지 않습니다.',
  )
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
  $('#dataset').replaceChildren(new Option(t('Arena built-in · fit-1.0', 'Arena 내장 · fit-1.0'), '-1'))
  $('#datasetNote').textContent = t('Checking published versions from Coral...', 'Coral에서 발행된 버전을 확인하고 있습니다.')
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
      .join('') || '<p>' + t('No connected models found. Check provider configuration.', '연결된 모델이 없습니다. 공급자 설정을 확인하세요.') + '</p>'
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
    if (pin && index < 0) $('#dataset').add(new Option(t('Select a version again', '버전을 다시 선택하세요'), ''))
    if (pin) $('#dataset').value = index < 0 ? '' : String(index)
    pickVersion()
    if (pin && index < 0)
      $('#datasetNote').textContent = t('Requested version not found. Choose another dataset.', '요청한 버전이 없습니다. 데이터셋을 다시 선택하세요.')
  } catch {
    if (pin) {
      $('#dataset').add(new Option(t('Select a version again', '버전을 다시 선택하세요'), ''))
      $('#dataset').value = ''
    }
    pickVersion()
    $('#datasetNote').textContent = t('Could not reach Coral. Only built-in tasks are available.', 'Coral 연결을 확인하세요. 내장 과제만 선택할 수 있습니다.')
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
  if (!confirm(t('Stop the running evaluation and keep partial results?', '진행 중인 평가를 중지하고 현재 결과만 남길까요?'))) return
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
$('#langToggle').onclick = () => {
  lang = lang === 'en' ? 'ko' : 'en'
  try {
    localStorage.setItem(LANG_KEY, lang)
  } catch {}
  applyStaticLang()
  renderState()
}
applyStaticLang()
window.onhashchange = page
load().then(() => {
  const params = new URLSearchParams(location.search)
  if (state?.run && location.hash === '#cases' && params.get('filter') === 'problem')
    filterCases('problem', true)
  if (params.has('dataset') && !state?.active) open()
})
