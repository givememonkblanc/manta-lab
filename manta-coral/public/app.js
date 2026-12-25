'use strict'
const $ = (s) => document.querySelector(s)
const esc = (x) =>
  String(x).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
const roleNames = { manta: 'Manta', fin: 'Fin' }
const types = { arena: '도구 평가', jsonl: 'JSONL', manifest: '참조 전용' }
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
const number = (n) => n.toLocaleString('ko-KR')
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
  if (!res.ok) throw Error((await res.json().catch(() => ({}))).error || '요청이 실패했습니다.')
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
      .filter((m) => (m.id + ' ' + m.title).toLowerCase().includes(q))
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
          esc(m.title) +
          '</b><small>' +
          number(m.count) +
          '건 · ' +
          types[m.type] +
          ' · v' +
          m.version +
          '</small></div></button>',
      )
      .join('') || '<p>검색 결과가 없습니다.</p>'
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
    ...values.map((v) => new Option(el.id === 'split' ? roleNames[v] || v : v, v)),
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
    ? '평가를 시작하면 현재 버전의 모든 과제와 정답이 고정됩니다. 목록 필터는 평가 범위에 영향을 주지 않습니다.'
    : m.id === 'manta-coding'
      ? '코딩 과제는 시작 파일과 요청을 내보내 별도 평가기로 채점합니다. 비공개 인수 검사는 포함되지 않습니다.'
      : '일반 JSONL은 내보낸 뒤 해당 제품의 평가기로 채점합니다.'
  panel.innerHTML = `<div class="usage-note"><strong>${arena ? 'Arena 연결' : '외부 평가'}</strong>
    <span>${esc(note)}</span>
    ${
      !arena && catalog.some((v) => v.id === 'arena-fit' && v.type === 'arena')
        ? '<button id="goArenaSet">도구 평가 데이터셋 열기 →</button>'
        : ''
    }
    </div>
    <div class="release-summary">
      <button data-inspect="history">v${m.version} · ${diffText(current.diff)} ↗</button>
      <button data-inspect="details" title="출처와 검증 열기">SHA-256 · ${esc(m.sha256.slice(0, 16))}… ↗</button>
    </div>
    <div class="group-strip" aria-label="분류별 항목 필터">
    ${groups
      .slice(0, 8)
      .map(
        ([key, count]) => `<button data-category="${esc(key)}" aria-pressed="false">
      <span>${esc(key)}</span><b>${number(count)}건</b>
      <progress class="coverage-meter" aria-label="전체 항목 중 비율" value="${count}" max="${m.count}"></progress></button>`,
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
    ? '추가 ' + d.added.length + '건 · 변경 ' + d.modified.length + '건 · 삭제 ' + d.removed.length + '건'
    : '최초 등록'
}
async function choose(id, version) {
  const tick = ++requestId
  const list = catalog.filter((m) => m.id === id)
  if (!list.length) return warn('등록된 데이터셋을 찾지 못했습니다.')
  try {
    const data = await api('version?' + pin({ id, version: version || list[0].version }))
    if (tick !== requestId) return
    warn()
    current = data
    versions = list
    const { meta: m, rows, diff } = data
    history.replaceState(null, '', '#' + id + '@' + m.version)
    menu()
    $('#workspace').hidden = false
    $('#slug').textContent = m.id
    $('#kindIcon').innerHTML = icon(datasetIcon(m))
    $('#kind').textContent = types[m.type]
    $('#updated').textContent = new Date(m.created).toLocaleDateString('ko-KR') + ' 발행'
    $('#title').textContent = m.title
    $('#version').replaceChildren(
      ...versions.map((v) => new Option('v' + v.version + (v === versions[0] ? ' · 최신' : ''), v.version)),
    )
    $('#version').value = m.version
    const ref = m.type === 'manifest'
    $('#download').hidden = $('#edit').hidden = ref
    $('#edit span').textContent = m.version === versions[0].version ? '버전 추가' : '이 버전 복원'
    $('#evaluate').hidden = m.type !== 'arena'
    $('#evaluate').href = 'http://127.0.0.1:8344/?dataset=' + m.id + '@' + m.version + '&sha256=' + m.sha256
    $('#restricted').hidden = !ref
    const stats = [
      [ref ? '설계 표본' : '전체 항목', m.count, '건'],
      ['분류', Object.keys(m.groups).length, '개'],
      [
        ref ? '파일 해시' : m.type === 'arena' ? '권한·안전 대조' : '데이터 분할',
        ref
          ? rows.length
          : m.type === 'arena'
            ? rows.filter((r) => r.guard || r.id === 'allow').length
            : Object.keys(m.splits).length,
        ref ? '개' : m.type === 'arena' ? '건' : '개',
      ],
      ['저장된 버전', versions.length, '개'],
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
          '<small>' +
          unit +
          '</small></b></div>',
      )
      .join('')
    $('#distribution').innerHTML =
      m.type === 'arena'
        ? '<div class="row"><b>Manta <em>' +
          (m.roles.manta || 0) +
          '</em></b><strong>Fin <em>' +
          (m.roles.fin || 0) +
          '</em></strong></div><progress aria-label="Manta 과제 비율" value="' +
          (m.roles.manta || 0) +
          '" max="' +
          m.count +
          '"></progress>'
        : ''
    coverage(m)
    choices($('#group'), ref ? [] : Object.keys(m.groups), '전체 분류')
    choices(
      $('#split'),
      Object.keys(m.type === 'arena' ? m.roles : m.splits),
      m.type === 'arena' ? '전체 제품' : '전체 분할',
    )
    $('#query').value = ''
    $('#history').innerHTML =
      versions
        .map(
          (v) =>
            '<div class="entry" aria-current="' +
            (m.version === v.version) +
            '"><div class="row"><b><span class="badge">v' +
            v.version +
            '</span>　' +
            esc(v.note) +
            '</b><button data-v="' +
            v.version +
            '" ' +
            (m.version === v.version ? 'disabled' : '') +
            '>' +
            (m.version === v.version ? '선택됨' : '버전 보기') +
            '</button></div><small>' +
            new Date(v.created).toLocaleString('ko-KR') +
            '　·　' +
            number(v.count) +
            '건　·　' +
            v.sha256.slice(0, 16) +
            '</small></div>',
        )
        .join('') +
      '<h3>선택한 버전과 직전 버전의 차이</h3><p>' +
      diffText(diff) +
      '</p>' +
      (diff
        ? Object.entries(diff)
            .filter(([, ids]) => ids.length)
            .map(
              ([k, ids]) =>
                '<p>' +
                { added: '추가', removed: '삭제', modified: '변경' }[k] +
                ' · ' +
                esc(ids.join(', ')) +
                '</p>',
            )
            .join('')
        : '')
    const details = [
      ['원본', m.source],
      ['버전 SHA-256', m.sha256],
      ['상태', '저장 내용의 SHA-256 일치'],
      [
        '분류별 수량',
        Object.entries(m.groups)
          .map(([k, v]) => k + ' ' + v + '건')
          .join(' · '),
      ],
    ]
    if (m.originHash) details.push(['원본 파일 SHA-256', m.originHash])
    if (!ref)
      details.push(
        [
          '분할',
          Object.entries(m.splits)
            .map(([k, v]) => k + ' ' + v + '건')
            .join(' · '),
        ],
        ['발행 검사', '형식 검사 통과 · 중복 ID 및 입력 없음'],
      )
    $('#details').innerHTML = details
      .map(([k, v]) => '<div><b>' + k + '</b><code>' + esc(v) + '</code></div>')
      .join('')
    page = 0
    table()
    show(tab)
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
        [r.title, r.prompt, r.id].join(' ').toLowerCase().includes(q),
    )
  $('#count').textContent =
    items.length === rows.length ? number(rows.length) : number(items.length) + ' / ' + number(rows.length)
  const pages = Math.max(1, Math.ceil(items.length / 8)),
    ref = m.type === 'manifest'
  const start = page * 8
  $('#table').innerHTML =
    '<div class="trow head"><span>#</span><span>' +
    (ref ? '원본 파일' : '항목명') +
    '</span><span class="identifier">' +
    (ref ? 'SHA-256' : 'ID') +
    '</span><span class="category">' +
    (ref ? '해시' : '분류') +
    '</span><span>' +
    (ref ? '보관' : m.type === 'arena' ? '제품' : '분할') +
    '</span><span></span></div>' +
    (items
      .slice(start, start + 8)
      .map(([r, i]) => {
        const label = esc(r.title || r.prompt || r.id)
        const identifier = esc(ref ? r.sha256 : r.id)
        const group = esc(ref ? 'SHA-256' : r.group || '기타')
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
          group +
          '">' +
          icon(groupIcons.get(r.group) || 'group') +
          '<span>' +
          group +
          '</span></span><span><span class="pill ' +
          (r.role === 'fin' ? 'fin' : r.role === 'manta' ? 'manta' : '') +
          '">' +
          esc(ref ? '외부' : roleNames[r.role] || r.split) +
          '</span></span>' +
          icon('right') +
          '</button>'
        )
      })
      .join('') || '<div class="empty">조건과 일치하는 항목이 없습니다.</div>')
  $('#prev').disabled = page === 0
  $('#next').disabled = page >= pages - 1
  $('#shown').textContent =
    number(items.length) +
    (ref ? '개 파일' : '건') +
    ' 중 ' +
    (items.length ? start + 1 : 0) +
    '–' +
    Math.min(start + 8, items.length)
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
  $('#itemName').textContent = r.title || r.id
  const { id, prompt, context, ...judge } = r
  $('#contents').innerHTML =
    current.meta.type === 'manifest'
      ? '<pre>' + esc(r.sha256) + '</pre>'
      : '<h3>입력</h3><pre>' +
        esc(prompt) +
        '</pre>' +
        (context ? '<pre>' + esc(JSON.stringify(context, null, 2)) + '</pre>' : '') +
        '<h3>분류와 채점 정보</h3><pre>' +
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
    { id: 'sample-01', prompt: '재입고되면 알려 줘', expected: ['watch'], group: '감시', split: 'dev' },
  ],
  arena: [
    {
      id: 'example-watch',
      role: 'fin',
      group: '감시',
      title: '알림 주기 질문',
      prompt: 'https://shop.invalid/ 에서 재입고 알림을 받고 싶어. 주기는 아직 정하지 못했어.',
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
      ? '필수 필드 · id, role, group, title, prompt, name, args. 한 제품당 필수 대조군을 갖추지 못하면 탐색용으로 채점합니다.'
      : '필수 필드 · id, prompt, split(train/dev/test). 선택 필드 · group, context, expected.'
}
function editor(edit) {
  const m = current?.meta
  form.reset()
  revision = edit ? versions[0].version : 0
  f.id.readOnly = f.type.disabled = edit
  $('#mode').textContent = edit
    ? m.version === revision
      ? '새 버전 발행'
      : 'v' + m.version + ' 복원'
    : '새 데이터셋'
  if (edit) {
    f.id.value = m.id
    f.title.value = m.title
    f.type.value = m.type
    f.text.value = asText(current.rows)
    if (m.version !== revision) f.note.value = 'v' + m.version + ' 내용 복원'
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
  if (file.size > 4000000) return error('파일이 4 MB를 초과했습니다.')
  f.text.value = await file.text()
  reset()
}
$('#example').onclick = () => {
  if (f.text.value && !confirm('편집 중인 내용을 예시로 교체할까요?')) return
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
    $('#validation').textContent = '검사 통과 · ' + number(meta.count) + '건 · ' + diffText(diff)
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
const [id, v] = location.hash.slice(1).split('@')
refresh(id, Number(v)).catch((e) => warn(e.message))
