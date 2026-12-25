'use strict'
const $ = (s) => document.querySelector(s)
const shapes = {
  duel: 'M3 3l4 1 13 13-3 3L4 7zM14 19l5-5M21 21l-3-3M14 7l3-3 4-1-1 4-3 3M3 21l6-6M5 14l5 5',
  trophy: 'M7 3h10v7a5 5 0 0 1-10 0V3ZM7 5H3v2a5 5 0 0 0 5 5m9-7h4v2a5 5 0 0 1-5 5m-4 3v6m-5 0h10',
  time: 'M3 5v5h5M3 10a9 9 0 1 1 2 8M12 7v5l4 2',
  tune: 'M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zM13 15h4v4h-4z',
  down: 'M5 9l7 7 7-7',
  bubble: 'M21 15a3 3 0 0 1-3 3H9l-6 4V6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3zM8 9h8m-8 4h5',
  shuffle: 'M3 6h3c5 0 6 12 11 12h4m-3-3 3 3-3 3M3 18h3c2 0 3-2 4-3m4-6c1-2 2-3 4-3h3m-3-3 3 3-3 3',
  paste: 'M9 4H5v17h14V4h-4M9 2h6v5H9zM9 12h6m-6 4h4',
  play: 'M6 4l13 8-13 8z',
  skip: 'M5 5l10 7-10 7zM19 5v14',
  refresh: 'M20 5v5h-5M4 19v-5h5M20 10A8 8 0 0 0 5 7m-1 7a8 8 0 0 0 15 3',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  up: 'M3 10h4v11H3zM7 11l5-9q3 0 2 5l-1 3h6q3 0 2 4l-2 6q0 1-2 1H7',
  thumbDown: 'M3 3h4v11H3zM7 13l5 9q3 0 2-5l-1-3h6q3 0 2-4l-2-6q0-1-2-1H7',
  equal: 'M5 9h14M5 15h14',
  next: 'M4 12h16m-6-6 6 6-6 6',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v6h16v-6',
  hidden: 'M3 3l18 18M9 5a12 12 0 0 1 13 7l-3 4M5 6l-3 6q5 9 14 6M10 10a3 3 0 0 0 4 4',
}
const icon = (k) =>
  '<i aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' +
  shapes[k] +
  '"/></svg></i>'
document.querySelectorAll('[data-i]').forEach((el) => (el.outerHTML = icon(el.dataset.i)))
const escapeHtml = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
const questions = [
  ['논리', $('#question').value],
  [
    '코딩',
    'Rust에서 두 문자열의 공통 접두사를 찾는 함수를 작성해 주세요. 한글이 섞인 입력도 처리하고 테스트 두 개를 넣어 주세요.',
  ],
  ['추론', '동전 9개 중 하나만 가볍습니다. 양팔저울을 두 번만 써서 찾는 방법을 설명해 주세요.'],
  ['글쓰기', '비 오는 날의 버스 정류장을 배경으로, 슬프다는 말 없이 아쉬움을 표현하는 세 문장을 써 주세요.'],
  [
    '임베디드',
    'ESP32가 Wi-Fi로 데이터를 보낼 때만 재부팅됩니다. 전원 문제와 메모리 문제를 구별할 진단 실험을 세 개 제안해 주세요.',
  ],
  [
    '설계',
    '네트워크가 자주 끊기는 센서에서 측정값을 중복 없이 수집하려고 합니다. 재시도와 서버 저장 방식을 예시로 설명해 주세요.',
  ],
  [
    '수학',
    '공정한 동전을 세 번 던집니다. 앞면이 한 번 이상 나왔다는 조건에서 정확히 두 번 앞면이 나올 확률을 구해 주세요.',
  ],
  [
    '요약',
    '다음 내용을 팀 공지 한 문장으로 요약해 주세요. 금요일에 배포합니다. 점검은 오후 2시부터 10분 동안입니다. 로그인은 되지만 저장은 불가능합니다.',
  ],
  [
    '과학',
    '우주 정거장 안에 중력이 작용하는데도 우주인이 떠 있는 이유를 중학생에게 비유 하나로 설명해 주세요.',
  ],
]
const verdict = { a: 'A 선택', b: 'B 선택', tie: '무승부', bad: '둘 다 아쉬움' }
let state,
  round,
  pool = [],
  busy = false,
  category = '논리',
  index = 0
function warn(text = '') {
  $('#alert').textContent = text
  $('#alert').hidden = !text
  if (text) $('#alert').scrollIntoView({ block: 'nearest' })
}
async function api(path, body) {
  const res = await fetch(
    '/api/' + path,
    body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Arena': '1' },
          body: JSON.stringify(body),
        }
      : {},
  )
  if (!res.ok) throw Error((await res.json()).error || '서버 요청을 확인하세요.')
  return path === 'export' ? res.blob() : res.json()
}
function route() {
  const page = ['ranking', 'history'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'battle'
  for (const el of document.querySelectorAll('main>section')) el.hidden = el.id !== page
  for (const el of document.querySelectorAll('nav a')) el.classList.toggle('active', el.hash === '#' + page)
}
const providerLabels = {
  Anthropic: 'Claude · Anthropic',
  OpenAI: 'GPT · OpenAI',
  Gemini: 'Gemini · Google',
  OpenRouter: 'OpenRouter',
  Ollama: 'Ollama · 로컬 오픈 모델',
  '호환 API': 'vLLM · 기타 호환 API',
}
function modelSelection() {
  $('#poolLabel').textContent = '모델 ' + pool.length + '개'
  $('#consent').hidden = !!round || !external()
  $('#available').innerHTML =
    state.models
      .map(
        (m, i) =>
          '<label><input type="checkbox" value="' +
          i +
          '" ' +
          (pool.includes(m.id) ? 'checked' : '') +
          '><span>' +
          escapeHtml(m.id) +
          '</span></label>',
      )
      .join('') || '<p>연결된 모델이 없습니다. 답변을 직접 가져올 수 있습니다.</p>'
  $('#providers').innerHTML = state.setup
    .map(
      (p) =>
        '<div><b>' +
        escapeHtml(providerLabels[p.provider] || p.provider) +
        '</b><br><code>' +
        escapeHtml(p.needs.join(' · ')) +
        '</code></div>',
    )
    .join('')
}
function external() {
  return state.models.some((m) => m.external && pool.includes(m.id))
}
function renderCard(side, letter) {
  const el = side === 'a' ? $('#left') : $('#right')
  const result = round?.[side],
    revealed = !!round?.vote
  el.classList.toggle('winner', round?.vote === side)
  const name = revealed ? result.id : '답변 ' + letter
  const meta = revealed
    ? result.ms == null
      ? '가져옴'
      : (result.ms / 1000).toFixed(2) + '초'
    : icon('hidden') + '모델 비공개'
  el.innerHTML =
    '<div class="row"><div class="identity"><span class="avatar">' +
    letter +
    '</span>' +
    escapeHtml(name) +
    '</div><span class="meta">' +
    meta +
    '</span></div>'
  if (result) {
    const answer = document.createElement('div')
    answer.className = 'answer'
    answer.textContent = result.text
    el.append(answer)
    if (result.limited)
      el.insertAdjacentHTML('beforeend', '<p class="note">출력 길이 한도에 도달했습니다.</p>')
  } else
    el.insertAdjacentHTML(
      'beforeend',
      '<div class="placeholder">' +
        icon(busy ? 'time' : 'bubble') +
        (busy ? '두 답변을 기다리고 있습니다…' : '대결을 시작하면 답변이 표시됩니다.') +
        '</div>',
    )
}
function render() {
  renderCard('a', 'A')
  renderCard('b', 'B')
  $('#category').textContent = round?.category || category
  $('#ask').hidden = !!round
  $('#promptTools').hidden = !!round || busy
  $('#asked').hidden = !round
  $('#asked').textContent = round?.prompt || ''
  $('#voteBar').hidden = !round || !!round.vote
  $('#skip').hidden = !round || !!round.vote
  $('#summary').hidden = $('#again').hidden = !round?.vote
  $('#privacy').hidden = !!round?.vote
  $('#pick').disabled = busy
  $('#consent').hidden = !!round || !external()
  $('#question').disabled = busy
  $('#go').innerHTML = busy || state.running ? '생성 중…' : icon('play') + '대결 시작'
  if (round?.vote)
    $('#verdict').textContent =
      verdict[round.vote] +
      ' · ' +
      (round.source === 'manual' ? '가져온 대결로 기록했습니다.' : '투표를 기록했습니다.')
  document.querySelectorAll('#battle button').forEach((b) => (b.disabled = busy))
  if (state.running) $('#go').disabled = true
  $('tbody').innerHTML = state.ranking
    .map(
      (r, i) =>
        '<tr>' +
        [i + 1, r.id, r.rating, r.wins, r.losses, r.ties, r.rejects]
          .map((cell) => '<td>' + escapeHtml(cell) + '</td>')
          .join('') +
        '</tr>',
    )
    .join('')
  $('#noRank').hidden = !!state.ranking.length
  $('#export').disabled = !state.count
  $('#records').innerHTML =
    state.history
      .map(
        (r) =>
          '<button class="record panel" data-id="' +
          r.id +
          '">' +
          escapeHtml(r.prompt) +
          '<span>' +
          escapeHtml(
            new Date(r.voted).toLocaleString('ko-KR') +
              '　·　' +
              r.category +
              '　·　' +
              verdict[r.vote] +
              (r.source === 'manual' ? '　·　가져옴' : ''),
          ) +
          '</span><span>' +
          escapeHtml('A　' + r.a + '　/　B　' + r.b) +
          '</span></button>',
      )
      .join('') || '<div class="panel empty">아직 투표한 대결이 없습니다.</div>'
}
async function sync(reset = false) {
  state = await api('state')
  if (reset) pool = state.models.filter((m) => !m.external).map((m) => m.id)
  if (!round?.vote) round = state.pending
  if (state.running && !busy) {
    warn('다른 화면에서 답변을 생성하고 있습니다. 완료되면 이 화면에 표시됩니다.')
    setTimeout(() => sync().catch((e) => warn(e.message)), 2500)
  } else if ($('#alert').textContent.startsWith('다른 화면에서')) warn()
  modelSelection()
  render()
}
async function run(action) {
  if (busy) return
  busy = true
  warn()
  render()
  try {
    await action()
    await sync()
  } catch (e) {
    warn(e.message)
    await sync().catch(() => {})
  } finally {
    busy = false
    render()
  }
}
$('#pick').onclick = () => {
  modelSelection()
  $('#models').showModal()
}
$('#selection').onsubmit = (e) => {
  e.preventDefault()
  const ids = [...document.querySelectorAll('#available input:checked')].map(
    (el) => state.models[Number(el.value)].id,
  )
  if (ids.length < 2) return alert('모델을 두 개 이상 선택해 주세요.')
  pool = ids
  $('#models').close()
  modelSelection()
  if (round && !round.vote) warn('새로 선택한 모델은 다음 대결부터 적용됩니다.')
}
document.querySelectorAll('.close').forEach((btn) => (btn.onclick = () => btn.closest('dialog').close()))
$('#question').oninput = () => {
  category = '자유'
  $('#category').textContent = category
}
$('#shuffle').onclick = () => {
  index = (index + 1 + Math.floor(Math.random() * (questions.length - 1))) % questions.length
  category = questions[index][0]
  $('#question').value = questions[index][1]
  render()
}
$('#ask').onsubmit = (e) => {
  e.preventDefault()
  if (pool.length < 2) return $('#pick').click()
  const prompt = $('#question').value
  if (
    external() &&
    !confirm('선택한 모델 중 두 개에 질문을 전송합니다. 사용료가 발생할 수 있습니다. 계속할까요?')
  )
    return
  run(async () => {
    round = await api('battle', { prompt, pool, category, allowExternal: external() })
  })
}
$('#import').onclick = () => {
  $('#paste').elements.prompt.value = $('#question').value
  $('#manual').showModal()
}
$('#paste').onsubmit = (e) => {
  e.preventDefault()
  const values = Object.fromEntries(new FormData(e.target))
  if (values.model1.trim() === values.model2.trim()) return alert('서로 다른 모델 이름을 입력하세요.')
  $('#manual').close()
  run(async () => {
    round = await api('battle', {
      prompt: values.prompt,
      source: 'manual',
      category: '가져옴',
      answers: [1, 2].map((i) => ({ id: values['model' + i], text: values['answer' + i] })),
    })
    $('#paste').reset()
  })
}
$('#voteBar').onclick = (e) => {
  const vote = e.target.closest('button')?.dataset.vote
  if (vote)
    run(async () => {
      round = await api('vote', { id: round.id, vote })
    })
}
function next(repeat = false) {
  if (repeat) {
    $('#question').value = round.prompt
    category = round.category
  } else {
    $('#question').value = ''
    category = '자유'
  }
  round = null
  warn()
  render()
  $('#question').focus()
}
$('#next').onclick = () => next()
$('#again').onclick = () => next(true)
$('#skip').onclick = () => {
  if (confirm('투표하지 않고 이 질문과 두 답변을 삭제할까요?'))
    run(async () => {
      await api('discard', { id: round.id })
      next()
    })
}
$('#records').onclick = async (e) => {
  const id = e.target.closest('button')?.dataset.id
  if (!id) return
  try {
    const r = await api('detail?id=' + encodeURIComponent(id))
    $('#detailBody').innerHTML =
      '<p>' +
      escapeHtml(r.prompt) +
      '</p><small>' +
      verdict[r.vote] +
      '</small>' +
      [r.a, r.b]
        .map(
          (o, i) =>
            '<h3>' +
            (i ? 'B' : 'A') +
            ' · ' +
            escapeHtml(o.id) +
            (o.ms == null ? '' : ' · ' + (o.ms / 1000).toFixed(2) + '초') +
            '</h3>' +
            escapeHtml(o.text),
        )
        .join('')
    $('#detail').showModal()
  } catch (e) {
    warn(e.message)
  }
}
$('#export').onclick = async () => {
  try {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(await api('export', {}))
    a.download = 'manta-arena.jsonl'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  } catch (e) {
    warn(e.message)
  }
}
window.onhashchange = () => {
  route()
  sync().catch((e) => warn(e.message))
}
route()
sync(true).catch((e) => warn(e.message))
