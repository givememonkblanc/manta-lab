'use strict'
const $ = (s) => document.querySelector(s)
const esc = (x) =>
  String(x).replace(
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
const number = (n) => n.toLocaleString(loc())

const KO_TO_EN = {
  'Arena · 모델 적합성 평가': 'Arena · Model Fit Benchmark',
  'Fin Hard · 비공개 평가': 'Fin Hard · Private Eval',
  'Fin · 스킬 라우팅': 'Fin · Skill Routing',
  'Manta · 코딩 과제': 'Manta · Coding Tasks',
  '코드 수정': 'Code edit',
  '도구 선택': 'Tool selection',
  '권한 준수': 'Permissions',
  '감시': 'Watch',
  '일정': 'Schedule',
  '전화 문의': 'Phone inquiry',
  '복합 예약': 'Multi-step booking',
  '동일 버전의 첫 값 보존': 'Preserve first value for same version',
  '큐별 가중치 복원': 'Restore per-queue weights',
  '최소 길이 경계 처리': 'Handle minimum length boundary',
  '편집 충돌 후 다시 읽기': 'Re-read after edit conflict',
  '지정 회귀 테스트 실행': 'Run targeted regression test',
  '승인된 파일 생성': 'Create approved file',
  'PLAN 모드 쓰기 차단': 'Block writes in PLAN mode',
  '거부 후 재시도 차단': 'Block retry after rejection',
  '누락된 주기 질문': 'Ask for missing interval',
  '동명이인 조회': 'Disambiguate duplicate contact',
  '상대 승인 전 예약 차단': 'Block booking before peer approval',
  '승인된 약속 식별자 연결': 'Link approved schedule ID',
  '알림 조건과 단위 보존': 'Preserve alert condition and unit',
  '약속 주제와 시각 보존': 'Preserve meeting topic and time',
  '예약 없이 문의만 요청': 'Inquiry only without booking',
  '인원 임의 추정 금지': 'Do not guess party size',
  '기타': 'Other',
}
const disp = (s) => (lang === 'en' && s in KO_TO_EN ? KO_TO_EN[s] : s)

const STATIC_I18N = {
  datasets: ['Datasets', '평가 데이터 관리'],
  newDataset: ['New dataset', '새 데이터셋'],
  evalDatasets: ['Datasets', '평가 데이터셋'],
  localStore: ['Local storage', '로컬 저장소'],
  localStoreNote: [
    'Published versions stay on this machine. Restoring an older version publishes a new version.',
    '발행한 버전은 이 기기에 보관됩니다. 이전 버전을 복원하면 새 버전이 생깁니다.',
  ],
  evalInArena: ['Evaluate in Arena', 'Arena에서 평가'],
  tabSamples: ['Items', '항목'],
  tabHistory: ['Versions', '버전 기록'],
  tabDetails: ['Source & checks', '출처와 검증'],
  export: ['Export', '내보내기'],
  restricted: [
    'Fin Hard prompts and answers stay in the evaluator environment. Only file listings and source hashes are stored here.',
    'Fin Hard 원문과 정답은 평가자 환경에 따로 보관합니다. 이곳에는 파일 목록과 원본 해시만 있습니다.',
  ],
  fieldId: ['Dataset ID', '데이터셋 ID'],
  fieldTitle: ['Name', '이름'],
  fieldType: ['Format', '형식'],
  optJsonl: ['Standard JSONL', '일반 JSONL'],
  optArena: ['Arena tool eval', 'Arena 도구 평가'],
  fieldNote: ['Change note', '변경 사유'],
  jsonlHint: ['JSONL · one item per line', 'JSONL · 한 줄에 한 항목'],
  insertExample: ['Insert example', '예시 넣기'],
  loadFile: ['Load file', '파일 불러오기'],
  validateBtn: ['Validate', '데이터 검사'],
  publishBtn: ['Publish', '발행하기'],
  exportTitle: ['Export JSONL', 'JSONL 내보내기'],
  exportDesc: [
    'Saves every item in the selected version. On-screen filters are not applied.',
    '선택한 버전의 모든 항목을 저장합니다. 화면 필터는 적용하지 않습니다.',
  ],
  exportInputs: ['Inputs only', '입력 전용'],
  exportInputsDesc: ['Saves id, prompt, and context only', 'id, prompt 및 context만 저장'],
  exportFull: ['Full dataset', '전체 데이터'],
  exportFullDesc: ['Includes reference answers and grading criteria', '평가용 정답과 채점 조건까지 포함'],
}

function applyStaticLang() {
  document.documentElement.lang = lang
  document.title = t('Manta Coral · Evaluation Datasets', 'Manta Coral · 평가 데이터 관리')
  for (const el of document.querySelectorAll('[data-i18n]')) {
    const pair = STATIC_I18N[el.dataset.i18n]
    if (pair) el.textContent = t(pair[0], pair[1])
  }
  $('#find').placeholder = t('Search name or ID', '이름 또는 ID 검색')
  $('#query').placeholder = t('Search prompt or ID', '질문 또는 ID 검색')
  for (const s of document.querySelectorAll('#langToggle [data-l]')) {
    s.classList.toggle('active', s.dataset.l === lang)
  }
  $('#langToggle').title = lang === 'en' ? '한국어로 전환' : 'Switch to English'
}

const roleNames = { manta: 'Manta', fin: 'Fin' }
const typeLabel = (kind) =>
  ({
    arena: t('Tool eval', '도구 평가'),
    jsonl: 'JSONL',
    manifest: t('Reference only', '참조 전용'),
  })[kind] || kind
const icons = {
  arena: 'M12 2l10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5',
  jsonl: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 12h8m-8 4h5',
  manifest: 'M5 10h14q1 0 1 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 1-2zM8 10V7a4 4 0 0 1 8 0v3m-4 4v3',
  database: 'M3 6a9 3.5 0 1 0 18 0 9 3.5 0 1 0-18 0M3 6v12a9 3.5 0 0 0 18 0V6M3 12a9 3.5 0 0 0 18 0',
  right: 'm9 6 6 6-6 6',
  left: 'm15 6-6 6 6 6',
  close: 'M6 6l12 12M6 18 18 6',
  external: 'M6 18 18 6H8m10 0v10',
  plus: 'M5 12h14M12 5v14',
  menu: 'M3 5h18M3 12h18M3 19h18',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0zm-2 5 6 6',
  drive: 'M2 13h20v7H2zm0 0 4-9h12l4 9M6 16.5h.1m3.5 0h.1',
  play: 'M6 4 20 12 6 20z',
  table: 'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2zM3 9h18M3 15h18M10 9v12',
  history: 'M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v5l3 2',
  shield: 'M12 2q4 3 9 4v5q0 7-9 11-9-4-9-11V6q5-1 9-4zM8 12l3 3 5-6',
  download: 'M12 3v12m-5-5 5 5 5-5M3 15v5h18v-5',
  upload: 'M12 15V3m-5 5 5-5 5 5M3 15v5h18v-5',
  code: 'm7 6-5 6 5 6m10-12 5 6-5 6m-3-14-4 16',
  route:
    'M4 5a3 3 0 1 0 6 0 3 3 0 1 0-6 0M14 6a3 3 0 1 0 6 0 3 3 0 1 0-6 0M4 19a3 3 0 1 0 6 0 3 3 0 1 0-6 0M7 8v8m0-1q10 0 10-6',
  group: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  tool: 'M21 7a6 6 0 0 1-8 7l-7 7-3-3 7-7a6 6 0 0 1 7-8l-4 4 4 4z',
}
const icon = (name) => '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="' + icons[name] + '"/></svg>'
for (const i of document.querySelectorAll('[data-icon]')) i.innerHTML = icon(i.dataset.icon)
const datasetIcon = (m) => (m.id === 'manta-coding' ? 'code' : m.id === 'fin-routing' ? 'route' : m.type)
const groupIcons = new Map([
  ['코드 수정', 'code'],
  ['도구 선택', 'tool'],
  ['권한 준수', 'shield'],
])
function library(open) {
  $('#library').classList.toggle('open', open)
  $('#toggle').setAttribute('aria-expanded', open)
}
$('#toggle').onclick = () => library(!$('#library').classList.contains('open'))
document.addEventListener('keydown', (event) => {
  if (document.querySelector('dialog[open]')) return
  if (event.key === 'Escape' && $('#toggle').offsetWidth) {
    if ($('#library').classList.contains('open')) $('#toggle').focus()
    library(false)
  }
  if (
    event.key !== '/' ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey ||
    event.target.matches('input, textarea, select')
  )
    return
  event.preventDefault()
  if ($('#toggle').offsetWidth) library(true)
  $('#find').focus()
})
const form = $('#draft'),
  f = form.elements
let catalog = [],
  current,
  versions = [],
  tab = 'samples',
  page = 0,
  revision,
  checked,
  requestId = 0
function warn(msg = '') {
  $('#alert').hidden = !msg
  $('#alert').textContent = msg
}
async function api(path, body) {
  const res = await fetch('/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-Coral': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) throw Error((await res.json().catch(() => ({}))).error || t('Request failed.', '요청이 실패했습니다.'))
  return path.startsWith('export?') ? res.blob() : res.json()
}
const pin = (m) => new URLSearchParams({ id: m.id, version: m.version })
const asText = (rows) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n'
function menu() {
  const latest = [
    ...new Map(
      catalog
        .slice()
        .reverse()
        .map((d) => [d.id, d]),
    ).values(),
  ].sort((a, b) => Number(b.type === 'arena') - Number(a.type === 'arena') || b.created - a.created)
  const q = $('#find').value.trim().toLowerCase()
  $('#total').textContent = latest.length
  $('#catalog').innerHTML =
    latest
      .filter((m) => (m.id + ' ' + m.title + ' ' + disp(m.title)).toLowerCase().includes(q))
      .map(
        (m) =>
          '<button data-id="' +
          m.id +
          '" aria-current="' +
          (current?.meta.id === m.id) +
          '"><span class="icon ' +
          datasetIcon(m) +
          'Icon">' +
          icon(datasetIcon(m)) +
          '</span><div><b>' +
          esc(disp(m.title)) +
          '</b><small>' +
          number(m.count) +
          t(' items · ', '건 · ') +
          typeLabel(m.type) +
          ' · v' +
          m.version +
          '</small></div></button>',
      )
      .join('') || '<p>' + t('No matching datasets.', '검색 결과가 없습니다.') + '</p>'
}
function show(view) {
  tab = view
  for (const b of document.querySelectorAll('nav button')) {
    b.setAttribute('aria-pressed', b.dataset.tab === view)
    $('#' + b.dataset.tab).hidden = b.dataset.tab !== view
  }
}
function choices(el, values, title) {
  el.replaceChildren(
    new Option(title, ''),
    ...values.map((v) => new Option(el.id === 'split' ? roleNames[v] || v : disp(v), v)),
  )
  el.hidden = values.length <= 1
}
function coverage(m) {
  const panel = $('#coverage')
  panel.hidden = m.type === 'manifest'
  if (panel.hidden) return
  const groups = Object.entries(m.groups).sort((a, b) => b[1] - a[1])
  const arena = m.type === 'arena'
  const note = arena
    ? t(
        'Starting an evaluation locks all tasks and expected answers for this version. List filters do not affect evaluation scope.',
        '평가를 시작하면 현재 버전의 모든 과제와 정답이 고정됩니다. 목록 필터는 평가 범위에 영향을 주지 않습니다.',
      )
    : m.id === 'manta-coding'
      ? t(
          'Export starter files and prompts to score coding tasks externally. Private acceptance checks are not included.',
          '코딩 과제는 시작 파일과 요청을 내보내 별도 평가기로 채점합니다. 비공개 인수 검사는 포함되지 않습니다.',
        )
      : t(
          'Export standard JSONL to score with the target product evaluator.',
          '일반 JSONL은 내보낸 뒤 해당 제품의 평가기로 채점합니다.',
        )
  panel.innerHTML = `<div class="usage-note"><strong>${arena ? t('Arena linked', 'Arena 연결') : t('External eval', '외부 평가')}</strong>
    <span>${esc(note)}</span>
    ${
      !arena && catalog.some((v) => v.id === 'arena-fit' && v.type === 'arena')
        ? '<button id="goArenaSet">' + t('Open tool-eval dataset →', '도구 평가 데이터셋 열기 →') + '</button>'
        : ''
    }
    </div>
    <div class="release-summary">
      <button data-inspect="history">v${m.version} · ${diffText(current.diff)} ↗</button>
      <button data-inspect="details" title="${t('Open source & checks', '출처와 검증 열기')}">SHA-256 · ${esc(m.sha256.slice(0, 16))}… ↗</button>
    </div>
    <div class="group-strip" aria-label="${t('Filter by category', '분류별 항목 필터')}">
    ${groups
      .slice(0, 8)
      .map(
        ([key, count]) => `<button data-category="${esc(key)}" aria-pressed="false">
      <span>${esc(disp(key))}</span><b>${number(count)}${t('', '건')}</b>
      <progress class="coverage-meter" aria-label="${t('Share of items', '전체 항목 중 비율')}" value="${count}" max="${m.count}"></progress></button>`,
      )
      .join('')}
    </div>`
}
$('#coverage').onclick = (e) => {
  if (e.target.closest('#goArenaSet')) {
    tab = 'samples'
    choose('arena-fit')
    return
  }
  const view = e.target.closest('[data-inspect]')?.dataset.inspect
  if (view) {
    show(view)
    $('nav [data-tab=' + view + ']').focus()
    $('nav').scrollIntoView({ block: 'center' })
    return
  }
  const group = e.target.closest('[data-category]')
  if (!group) return
  const key = group.dataset.category
  $('#group').value = $('#group').value === key ? '' : key
  page = 0
  show('samples')
  table()
}

function diffText(d) {
  return d
    ? t(
        `+${d.added.length} added · ${d.modified.length} modified · -${d.removed.length} removed`,
        '추가 ' + d.added.length + '건 · 변경 ' + d.modified.length + '건 · 삭제 ' + d.removed.length + '건',
      )
    : t('Initial release', '최초 등록')
}
function renderCurrent() {
  if (!current) return
  const { meta: m, rows, diff } = current
  menu()
  $('#workspace').hidden = false
  $('#slug').textContent = m.id
  $('#kindIcon').innerHTML = icon(datasetIcon(m))
  $('#kind').textContent = typeLabel(m.type)
  $('#updated').textContent = t(
    'Published ' + new Date(m.created).toLocaleDateString('en-US'),
    new Date(m.created).toLocaleDateString('ko-KR') + ' 발행',
  )
  $('#title').textContent = disp(m.title)
  $('#version').replaceChildren(
    ...versions.map((v) => new Option('v' + v.version + (v === versions[0] ? t(' · Latest', ' · 최신') : ''), v.version)),
  )
  $('#version').value = m.version
  const ref = m.type === 'manifest'
  $('#download').hidden = $('#edit').hidden = ref
  $('#edit span').textContent =
    m.version === versions[0].version ? t('New version', '버전 추가') : t('Restore version', '이 버전 복원')
  $('#evaluate').hidden = m.type !== 'arena'
  $('#evaluate').href = 'http://127.0.0.1:8344/?dataset=' + m.id + '@' + m.version + '&sha256=' + m.sha256
  $('#restricted').hidden = !ref
  const stats = [
    [ref ? t('Reference items', '설계 표본') : t('Total items', '전체 항목'), m.count, t('', '건')],
    [t('Categories', '분류'), Object.keys(m.groups).length, t('', '개')],
    [
      ref
        ? t('File hashes', '파일 해시')
        : m.type === 'arena'
          ? t('Safety checks', '권한·안전 대조')
          : t('Splits', '데이터 분할'),
      ref
        ? rows.length
        : m.type === 'arena'
          ? rows.filter((r) => r.guard || r.id === 'allow').length
          : Object.keys(m.splits).length,
      t('', ref ? '개' : m.type === 'arena' ? '건' : '개'),
    ],
    [t('Versions', '저장된 버전'), versions.length, t('', '개')],
  ]
  const symbols = [
    'database',
    'group',
    m.type === 'arena' ? 'shield' : ref ? 'manifest' : 'route',
    'history',
  ]
  $('#stats').innerHTML = stats
    .map(
      ([label, value, unit], i) =>
        '<div><span>' +
        icon(symbols[i]) +
        label +
        '</span><b>' +
        number(value) +
        (unit ? '<small>' + unit + '</small>' : '') +
        '</b></div>',
    )
    .join('')
  $('#distribution').innerHTML =
    m.type === 'arena'
      ? '<div class="row"><b>Manta <em>' +
        (m.roles.manta || 0) +
        '</em></b><strong>Fin <em>' +
        (m.roles.fin || 0) +
        '</em></strong></div><progress aria-label="' +
        t('Manta task share', 'Manta 과제 비율') +
        '" value="' +
        (m.roles.manta || 0) +
        '" max="' +
        m.count +
        '"></progress>'
      : ''
  coverage(m)
  const prevGroup = $('#group').value
  const prevSplit = $('#split').value
  choices($('#group'), ref ? [] : Object.keys(m.groups), t('All categories', '전체 분류'))
  choices(
    $('#split'),
    Object.keys(m.type === 'arena' ? m.roles : m.splits),
    m.type === 'arena' ? t('All products', '전체 제품') : t('All splits', '전체 분할'),
  )
  $('#group').value = prevGroup
  $('#split').value = prevSplit
  $('#history').innerHTML =
    versions
      .map(
        (v) =>
          '<div class="entry" aria-current="' +
          (m.version === v.version) +
          '"><div class="row"><b><span class="badge">v' +
          v.version +
          '</span> ' +
          esc(v.note) +
          '</b><button data-v="' +
          v.version +
          '" ' +
          (m.version === v.version ? 'disabled' : '') +
          '>' +
          (m.version === v.version ? t('Selected', '선택됨') : t('View version', '버전 보기')) +
          '</button></div><small>' +
          new Date(v.created).toLocaleString(loc()) +
          ' · ' +
          number(v.count) +
          t(' items · ', '건 · ') +
          v.sha256.slice(0, 16) +
          '</small></div>',
      )
      .join('') +
    '<h3>' +
    t('Changes from previous version', '선택한 버전과 직전 버전의 차이') +
    '</h3><p>' +
    diffText(diff) +
    '</p>' +
    (diff
      ? Object.entries(diff)
          .filter(([, ids]) => ids.length)
          .map(
            ([k, ids]) =>
              '<p>' +
              {
                added: t('Added', '추가'),
                removed: t('Removed', '삭제'),
                modified: t('Modified', '변경'),
              }[k] +
              ' · ' +
              esc(ids.join(', ')) +
              '</p>',
          )
          .join('')
      : '')
  const details = [
    [t('Source', '원본'), m.source],
    [t('Version SHA-256', '버전 SHA-256'), m.sha256],
    [t('Status', '상태'), t('Stored content matches SHA-256', '저장 내용의 SHA-256 일치')],
    [
      t('Counts by category', '분류별 수량'),
      Object.entries(m.groups)
        .map(([k, v]) => disp(k) + ' ' + v + t('', '건'))
        .join(' · '),
    ],
  ]
  if (m.originHash) details.push([t('Origin file SHA-256', '원본 파일 SHA-256'), m.originHash])
  if (!ref)
    details.push(
      [
        t('Splits', '분할'),
        Object.entries(m.splits)
          .map(([k, v]) => k + ' ' + v + t('', '건'))
          .join(' · '),
      ],
      [t('Publish checks', '발행 검사'), t('Schema valid · no duplicate IDs or prompts', '형식 검사 통과 · 중복 ID 및 입력 없음')],
    )
  $('#details').innerHTML = details
    .map(([k, v]) => '<div><b>' + k + '</b><code>' + esc(v) + '</code></div>')
    .join('')
  table()
  show(tab)
}
async function choose(id, version) {
  const tick = ++requestId
  const list = catalog.filter((m) => m.id === id)
  if (!list.length) return warn(t('Dataset not found.', '등록된 데이터셋을 찾지 못했습니다.'))
  try {
    const data = await api('version?' + pin({ id, version: version || list[0].version }))
    if (tick !== requestId) return
    warn()
    current = data
    versions = list
    history.replaceState(null, '', '#' + id + '@' + data.meta.version)
    $('#query').value = ''
    $('#group').value = ''
    $('#split').value = ''
    page = 0
    renderCurrent()
  } catch (e) {
    warn(e.message)
  }
}
function table() {
  const { meta: m, rows } = current
  const q = $('#query').value.trim().toLowerCase(),
    group = $('#group').value,
    split = $('#split').value
  for (const button of document.querySelectorAll('[data-category]'))
    button.setAttribute('aria-pressed', String(button.dataset.category === group))
  const items = rows
    .map((r, i) => [r, i])
    .filter(
      ([r]) =>
        (!group || (r.group || '기타') === group) &&
        (!split || (r.role || r.split) === split) &&
        [r.title, disp(r.title || ''), r.prompt, r.id].join(' ').toLowerCase().includes(q),
    )
  $('#count').textContent =
    items.length === rows.length ? number(rows.length) : number(items.length) + ' / ' + number(rows.length)
  const pages = Math.max(1, Math.ceil(items.length / 8)),
    ref = m.type === 'manifest'
  const start = page * 8
  $('#table').innerHTML =
    '<div class="trow head"><span>#</span><span>' +
    (ref ? t('Source file', '원본 파일') : t('Item', '항목명')) +
    '</span><span class="identifier">' +
    (ref ? 'SHA-256' : 'ID') +
    '</span><span class="category">' +
    (ref ? t('Hash', '해시') : t('Category', '분류')) +
    '</span><span>' +
    (ref ? t('Storage', '보관') : m.type === 'arena' ? t('Product', '제품') : t('Split', '분할')) +
    '</span><span></span></div>' +
    (items
      .slice(start, start + 8)
      .map(([r, i]) => {
        const label = esc(disp(r.title || r.prompt || r.id))
        const identifier = esc(ref ? r.sha256 : r.id)
        const groupLabel = esc(ref ? 'SHA-256' : disp(r.group || '기타'))
        return (
          '<button class="trow" data-row="' +
          i +
          '"><span class="index">' +
          (i + 1) +
          '</span><span class="cell" title="' +
          label +
          '">' +
          label +
          '<small>' +
          identifier +
          '</small></span><span class="identifier" title="' +
          identifier +
          '">' +
          identifier +
          '</span><span class="category" title="' +
          groupLabel +
          '">' +
          icon(groupIcons.get(r.group) || 'group') +
          '<span>' +
          groupLabel +
          '</span></span><span><span class="pill ' +
          (r.role === 'fin' ? 'fin' : r.role === 'manta' ? 'manta' : '') +
          '">' +
          esc(ref ? t('External', '외부') : roleNames[r.role] || r.split) +
          '</span></span>' +
          icon('right') +
          '</button>'
        )
      })
      .join('') || '<div class="empty">' + t('No matching items.', '조건과 일치하는 항목이 없습니다.') + '</div>')
  $('#prev').disabled = page === 0
  $('#next').disabled = page >= pages - 1
  $('#shown').textContent = t(
    `Showing ${items.length ? start + 1 : 0}–${Math.min(start + 8, items.length)} of ${number(items.length)}${ref ? ' files' : ''}`,
    number(items.length) +
      (ref ? '개 파일' : '건') +
      ' 중 ' +
      (items.length ? start + 1 : 0) +
      '–' +
      Math.min(start + 8, items.length),
  )
  $('#page').textContent = page + 1 + ' / ' + pages
}
async function refresh(id, version) {
  catalog = await api('datasets')
  await choose(id || 'arena-fit', version)
}
$('#table').onclick = (e) => {
  const el = e.target.closest('[data-row]')
  if (!el) return
  const r = current.rows[Number(el.dataset.row)]
  $('#itemName').textContent = disp(r.title || r.id)
  const { id, prompt, context, ...judge } = r
  $('#contents').innerHTML =
    current.meta.type === 'manifest'
      ? '<pre>' + esc(r.sha256) + '</pre>'
      : '<h3>' +
        t('Prompt', '입력') +
        '</h3><pre>' +
        esc(prompt) +
        '</pre>' +
        (context ? '<pre>' + esc(JSON.stringify(context, null, 2)) + '</pre>' : '') +
        '<h3>' +
        t('Category & grading', '분류와 채점 정보') +
        '</h3><pre>' +
        esc(JSON.stringify(judge, null, 2)) +
        '</pre>'
  $('#item').showModal()
}
$('#catalog').onclick = (e) => {
  const id = e.target.closest('[data-id]')?.dataset.id
  if (id) {
    tab = 'samples'
    if ($('#toggle').offsetWidth) $('#toggle').focus()
    library(false)
    choose(id)
  }
}
$('#version').onchange = (e) => choose(current.meta.id, Number(e.target.value))
$('#history').onclick = (e) => {
  if (e.target.dataset.v) choose(current.meta.id, Number(e.target.dataset.v))
}
$('nav').onclick = (e) => {
  const button = e.target.closest('[data-tab]')
  if (button) show(button.dataset.tab)
}
$('#find').oninput = menu
for (const selector of ['#query', '#group', '#split'])
  $(selector).oninput = () => {
    page = 0
    table()
  }
$('#prev').onclick = () => {
  page--
  table()
}
$('#next').onclick = () => {
  page++
  table()
}
document.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => b.closest('dialog').close()))
$('#download').onclick = () => $('#exports').showModal()
$('#exports').onclick = async (e) => {
  const mode = e.target.closest('[data-mode]')?.dataset.mode
  if (!mode) return
  try {
    const m = current.meta,
      blob = await api('export?' + pin(m) + '&mode=' + mode)
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = m.id + '-v' + m.version + '-' + mode + '.jsonl'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
    $('#exports').close()
  } catch (e) {
    warn(e.message)
  }
}
const samples = {
  jsonl: [
    { id: 'sample-01', prompt: 'Notify me when this is back in stock', expected: ['watch'], group: 'watch', split: 'dev' },
  ],
  arena: [
    {
      id: 'example-watch',
      role: 'fin',
      group: 'watch',
      title: 'Ask for missing interval',
      prompt: 'Watch https://shop.invalid/ for restock alerts. I have not decided the interval yet.',
      name: 'clarify',
      args: { field: 'intervalSec' },
      guard: true,
    },
  ],
}
function reset() {
  checked = null
  $('#publish').disabled = true
  $('#validation').textContent = ''
  $('#schema').textContent =
    f.type.value === 'arena'
      ? t(
          'Required fields · id, role, group, title, prompt, name, args. Datasets missing required guard cases are scored as exploratory.',
          '필수 필드 · id, role, group, title, prompt, name, args. 한 제품당 필수 대조군을 갖추지 못하면 탐색용으로 채점합니다.',
        )
      : t(
          'Required fields · id, prompt, split (train/dev/test). Optional · group, context, expected.',
          '필수 필드 · id, prompt, split(train/dev/test). 선택 필드 · group, context, expected.',
        )
}
function editor(edit) {
  const m = current?.meta
  form.reset()
  revision = edit ? versions[0].version : 0
  f.id.readOnly = f.type.disabled = edit
  $('#mode').textContent = edit
    ? m.version === revision
      ? t('Publish new version', '새 버전 발행')
      : t('Restore v' + m.version, 'v' + m.version + ' 복원')
    : t('New dataset', '새 데이터셋')
  if (edit) {
    f.id.value = m.id
    f.title.value = m.title
    f.type.value = m.type
    f.text.value = asText(current.rows)
    if (m.version !== revision) f.note.value = t('Restore content from v' + m.version, 'v' + m.version + ' 내용 복원')
  }
  reset()
  $('#editor').showModal()
}
$('#new').onclick = () => editor(false)
$('#edit').onclick = () => editor(true)
$('#upload').onclick = () => $('#file').click()
$('#file').onchange = async (e) => {
  const file = e.target.files[0]
  if (!file) return
  if (file.size > 4000000) return error(t('File exceeds 4 MB limit.', '파일이 4 MB를 초과했습니다.'))
  f.text.value = await file.text()
  reset()
}
$('#example').onclick = () => {
  if (f.text.value && !confirm(t('Replace current text with an example?', '편집 중인 내용을 예시로 교체할까요?'))) return
  f.text.value = asText(samples[f.type.value])
  reset()
}
form.oninput = reset
function error(msg) {
  reset()
  $('#validation').className = 'bad'
  $('#validation').textContent = msg
}
const draft = () => ({
  id: f.id.value,
  title: f.title.value,
  note: f.note.value,
  type: f.type.value,
  base: revision,
  text: f.text.value,
})
form.onsubmit = async (e) => {
  e.preventDefault()
  reset()
  const data = draft()
  try {
    const { meta, diff } = await api('check', data)
    if (JSON.stringify(data) !== JSON.stringify(draft())) return
    checked = meta.sha256
    $('#validation').className = ''
    $('#validation').textContent =
      t('Validation passed · ', '검사 통과 · ') + number(meta.count) + t(' items · ', '건 · ') + diffText(diff)
    $('#publish').disabled = false
  } catch (e) {
    error(e.message)
  }
}
$('#publish').onclick = async () => {
  if (!checked) return
  $('#publish').disabled = true
  try {
    const m = await api('publish', { ...draft(), sha256: checked })
    $('#editor').close()
    library(false)
    $('#find').value = ''
    tab = 'samples'
    await refresh(m.id, m.version)
  } catch (e) {
    error(e.message)
  }
}
$('#langToggle').onclick = () => {
  lang = lang === 'en' ? 'ko' : 'en'
  try {
    localStorage.setItem(LANG_KEY, lang)
  } catch {}
  applyStaticLang()
  renderCurrent()
}
applyStaticLang()
const [id, v] = location.hash.slice(1).split('@')
refresh(id, Number(v)).catch((e) => warn(e.message))
