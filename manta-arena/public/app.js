'use strict'
const $ = (s) => document.querySelector(s)
const LANG_KEY = 'manta_lang'
let lang = (() => {
  const p = new URLSearchParams(location.search).get('lang')
  if (p === 'ko' || p === 'en') return p
  return localStorage.getItem(LANG_KEY) === 'ko' ? 'ko' : 'en'
})()
const t = (en, ko) => (lang === 'ko' ? ko : en)
const loc = () => (lang === 'ko' ? 'ko-KR' : 'en-US')

const STATIC_I18N = {
  navBattle: ['Battle', '대결'],
  navRanking: ['Leaderboard', '리더보드'],
  navHistory: ['History', '대결 기록'],
  heroTitle: ['Blind Match', '블라인드 대결'],
  heroSub: ['Same prompt, two answers. Vote for the better response.', '같은 질문, 두 개의 답변. 더 나은 답변에 투표하세요.'],
  promptLabel: ['Prompt', '질문'],
  shuffle: ['Shuffle', '다른 질문'],
  import: ['Import answers', '답변 가져오기'],
  skip: ['Skip', '건너뛰기'],
  again: ['Ask again', '같은 질문 다시'],
  consentNote: ['Prompts will be sent to the selected external providers and may incur API charges.', '선택한 추가 공급자에 질문이 전송되며 API 비용이 발생할 수 있습니다.'],
  voteTitle: ['Which answer is better?', '어떤 답변이 더 좋은가요?'],
  voteA: ['A is better', 'A가 더 좋아요'],
  voteTie: ['Tie', '비슷해요'],
  voteBad: ['Both are bad', '둘 다 아쉬워요'],
  voteB: ['B is better', 'B가 더 좋아요'],
  nextMatch: ['Next match', '다음 대결'],
  privacy: ['Model names and latency are revealed after you vote.', '투표가 끝나면 모델 이름과 응답 시간이 공개됩니다.'],
  rankingIntro: ['Local Elo ranking for voted API matches on this machine. Starting rating is 1,000.', '이 기기에서 투표한 API 대결의 Elo 순위입니다. 초기 점수는 1,000점입니다.'],
  colRank: ['Rank', '순위'],
  colModel: ['Model', '모델'],
  colWins: ['Wins', '승'],
  colLosses: ['Losses', '패'],
  colTies: ['Ties', '무승부'],
  colBad: ['Both bad', '둘 다 아쉬움'],
  noRank: ['Vote on your first API match to see rankings here.', '첫 API 대결에 투표하면 여기에 순위가 표시됩니다.'],
  rankingFoot: ['Ties count as 0.5 wins each. "Both are bad" does not affect Elo. Small sample sizes can shift rankings significantly.', '무승부는 각 0.5승으로 계산합니다. 둘 다 아쉬움은 점수에 반영하지 않습니다. 표본이 적으면 순위가 크게 바뀔 수 있습니다.'],
  exportJsonl: ['Export JSONL', 'JSONL 저장'],
  historyIntro: ['Review the last 100 completed matches. Exporting includes prompts and answers from all completed matches.', '완료한 최근 100개 대결을 다시 볼 수 있습니다. 내보내기에는 모든 완료 대결의 질문과 답변이 포함됩니다.'],
  selectModels: ['Select battle models', '대결 모델 선택'],
  selectModelsDesc: ['Pick 2 for a head-to-head match, or 3+ to sample two models at random each round.', '둘을 고르면 지정 대결, 셋 이상이면 매번 두 모델을 무작위로 뽑습니다.'],
  connectSummary: ['Connect Claude · GPT · Gemini and other models', 'Claude · GPT · Gemini 및 다른 모델 연결'],
  connectDesc: ['Set API keys and model IDs in server environment variables and restart Arena. Separate multiple IDs with commas.', '서버의 환경 변수에 API 키와 모델 ID를 설정한 뒤 Arena를 다시 실행하세요. 여러 ID는 쉼표로 구분합니다.'],
  manualHint: ['To compare without API keys, use "Import answers" on a new match.', 'API 없이 비교하려면 새 대결의 ‘답변 가져오기’를 사용하세요.'],
  applyModels: ['Apply selection', '선택 적용'],
  importDesc: ['Paste responses from any chat service. Order is shuffled and excluded from the leaderboard.', '다른 채팅 서비스의 답변을 붙여 넣으세요. 순서는 섞이며 이 대결은 리더보드에서 제외됩니다.'],
  model1Label: ['First model', '첫 번째 모델'],
  model2Label: ['Second model', '두 번째 모델'],
  shuffleCompare: ['Shuffle & compare', '순서 섞고 비교하기'],
  detailTitle: ['Match details', '대결 상세'],
}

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
const questionsByLang = {
  en: [
    ['Logic', 'If you write down every integer from 1 to 100, how many times does the digit 9 appear? Explain your reasoning in two sentences or fewer.'],
    ['Coding', 'Write a Rust function that returns the longest common prefix of two UTF-8 strings, including multibyte characters, with two unit tests.'],
    ['Reasoning', 'You have 9 coins and one is lighter than the rest. Explain how to find the lighter coin using a balance scale in just two weighings.'],
    ['Writing', 'Describe a rainy bus stop in three sentences that convey quiet longing without ever using the word "sad".'],
    ['Embedded', 'An ESP32 reboots only when transmitting over Wi-Fi. Propose three diagnostic tests to distinguish a power supply issue from a memory bug.'],
    ['Design', 'Design an idempotent retry and server ingestion flow for an intermittent sensor network without duplicating readings.'],
    ['Math', 'You flip a fair coin three times. Given that at least one flip is heads, what is the probability of getting exactly two heads?'],
    ['Summary', 'Summarize into a one-sentence team notice: Deployment is Friday. Maintenance runs 10 minutes starting 2:00 PM. Login stays up, saving is disabled.'],
    ['Science', 'Explain to a middle schooler with one analogy why astronauts float on the ISS even though Earth gravity is still strong there.'],
  ],
  ko: [
    ['논리', '1부터 100까지의 수를 모두 적으면 숫자 9는 총 몇 번 등장할까요? 두 문장 이내로 풀이도 설명해 주세요.'],
    ['코딩', 'Rust에서 두 문자열의 공통 접두사를 찾는 함수를 작성해 주세요. 한글이 섞인 입력도 처리하고 테스트 두 개를 넣어 주세요.'],
    ['추론', '동전 9개 중 하나만 가볍습니다. 양팔저울을 두 번만 써서 찾는 방법을 설명해 주세요.'],
    ['글쓰기', '비 오는 날의 버스 정류장을 배경으로, 슬프다는 말 없이 아쉬움을 표현하는 세 문장을 써 주세요.'],
    ['임베디드', 'ESP32가 Wi-Fi로 데이터를 보낼 때만 재부팅됩니다. 전원 문제와 메모리 문제를 구별할 진단 실험을 세 개 제안해 주세요.'],
    ['설계', '네트워크가 자주 끊기는 센서에서 측정값을 중복 없이 수집하려고 합니다. 재시도와 서버 저장 방식을 예시로 설명해 주세요.'],
    ['수학', '공정한 동전을 세 번 던집니다. 앞면이 한 번 이상 나왔다는 조건에서 정확히 두 번 앞면이 나올 확률을 구해 주세요.'],
    ['요약', '다음 내용을 팀 공지 한 문장으로 요약해 주세요. 금요일에 배포합니다. 점검은 오후 2시부터 10분 동안입니다. 로그인은 되지만 저장은 불가능합니다.'],
    ['과학', '우주 정거장 안에 중력이 작용하는데도 우주인이 떠 있는 이유를 중학생에게 비유 하나로 설명해 주세요.'],
  ],
}
const verdictLabel = (v) =>
  ({ a: t('A wins', 'A 선택'), b: t('B wins', 'B 선택'), tie: t('Tie', '무승부'), bad: t('Both bad', '둘 다 아쉬움') })[v] || v
let state,
  round,
  pool = [],
  busy = false,
  category = questionsByLang[lang][0][0],
  index = 0

function applyStaticLang() {
  document.documentElement.lang = lang
  document.title = t('Manta Arena · Blind Match', 'Manta Arena · 블라인드 대결')
  for (const el of document.querySelectorAll('[data-i18n]')) {
    const pair = STATIC_I18N[el.dataset.i18n]
    if (pair) el.textContent = t(pair[0], pair[1])
  }
  $('#question').placeholder = t('Enter a prompt to send to both models.', '두 모델에게 보낼 질문을 입력하세요.')
  for (const s of document.querySelectorAll('#langToggle [data-l]')) {
    s.classList.toggle('active', s.dataset.l === lang)
  }
  $('#langToggle').title = lang === 'en' ? '한국어로 전환' : 'Switch to English'
}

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
  if (!res.ok) throw Error((await res.json()).error || t('Check the server request.', '서버 요청을 확인하세요.'))
  return path === 'export' ? res.blob() : res.json()
}
function route() {
  const page = ['ranking', 'history'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'battle'
  for (const el of document.querySelectorAll('main>section')) el.hidden = el.id !== page
  for (const el of document.querySelectorAll('nav a')) el.classList.toggle('active', el.hash === '#' + page)
}
const providerLabel = (p) =>
  ({
    Anthropic: 'Claude · Anthropic',
    OpenAI: 'GPT · OpenAI',
    Gemini: 'Gemini · Google',
    OpenRouter: 'OpenRouter',
    Ollama: t('Ollama · Local open models', 'Ollama · 로컬 오픈 모델'),
    '호환 API': t('vLLM · Compatible APIs', 'vLLM · 기타 호환 API'),
  })[p] || p
function modelSelection() {
  $('#poolLabel').textContent = t(`${pool.length} models`, '모델 ' + pool.length + '개')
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
      .join('') || '<p>' + t('No connected models. You can still import answers manually.', '연결된 모델이 없습니다. 답변을 직접 가져올 수 있습니다.') + '</p>'
  $('#providers').innerHTML = state.setup
    .map(
      (p) =>
        '<div><b>' +
        escapeHtml(providerLabel(p.provider)) +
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
  const name = revealed ? result.id : t('Response ' + letter, '답변 ' + letter)
  const meta = revealed
    ? result.ms == null
      ? t('Imported', '가져옴')
      : (result.ms / 1000).toFixed(2) + t('s', '초')
    : icon('hidden') + t('Model hidden', '모델 비공개')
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
      el.insertAdjacentHTML('beforeend', '<p class="note">' + t('Output token limit reached.', '출력 길이 한도에 도달했습니다.') + '</p>')
  } else
    el.insertAdjacentHTML(
      'beforeend',
      '<div class="placeholder">' +
        icon(busy ? 'time' : 'bubble') +
        (busy ? t('Waiting for both responses…', '두 답변을 기다리고 있습니다…') : t('Responses will appear once the match starts.', '대결을 시작하면 답변이 표시됩니다.')) +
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
  $('#go').innerHTML = busy || state.running ? t('Generating…', '생성 중…') : icon('play') + t('Start match', '대결 시작')
  if (round?.vote)
    $('#verdict').textContent =
      verdictLabel(round.vote) +
      ' · ' +
      (round.source === 'manual' ? t('Recorded as imported match.', '가져온 대결로 기록했습니다.') : t('Vote recorded.', '투표를 기록했습니다.'))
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
            new Date(r.voted).toLocaleString(loc()) +
              ' · ' +
              r.category +
              ' · ' +
              verdictLabel(r.vote) +
              (r.source === 'manual' ? t(' · Imported', ' · 가져옴') : ''),
          ) +
          '</span><span>' +
          escapeHtml('A ' + r.a + ' / B ' + r.b) +
          '</span></button>',
      )
      .join('') || '<div class="panel empty">' + t('No voted matches yet.', '아직 투표한 대결이 없습니다.') + '</div>'
}
async function sync(reset = false) {
  state = await api('state')
  if (reset) pool = state.models.filter((m) => !m.external).map((m) => m.id)
  if (!round?.vote) round = state.pending
  if (state.running && !busy) {
    warn(t('Another tab is generating responses. Results will appear here when ready.', '다른 화면에서 답변을 생성하고 있습니다. 완료되면 이 화면에 표시됩니다.'))
    setTimeout(() => sync().catch((e) => warn(e.message)), 2500)
  } else if ($('#alert').textContent.startsWith('다른 화면에서') || $('#alert').textContent.startsWith('Another tab')) warn()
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
  if (ids.length < 2) return alert(t('Select at least two models.', '모델을 두 개 이상 선택해 주세요.'))
  pool = ids
  $('#models').close()
  modelSelection()
  if (round && !round.vote) warn(t('The new model selection will apply to the next match.', '새로 선택한 모델은 다음 대결부터 적용됩니다.'))
}
document.querySelectorAll('.close').forEach((btn) => (btn.onclick = () => btn.closest('dialog').close()))
$('#question').oninput = () => {
  category = t('Custom', '자유')
  $('#category').textContent = category
}
$('#shuffle').onclick = () => {
  const qs = questionsByLang[lang]
  index = (index + 1 + Math.floor(Math.random() * (qs.length - 1))) % qs.length
  category = qs[index][0]
  $('#question').value = qs[index][1]
  render()
}
$('#ask').onsubmit = (e) => {
  e.preventDefault()
  if (pool.length < 2) return $('#pick').click()
  const prompt = $('#question').value
  if (
    external() &&
    !confirm(t('Send this prompt to two selected models? API charges may apply. Continue?', '선택한 모델 중 두 개에 질문을 전송합니다. 사용료가 발생할 수 있습니다. 계속할까요?'))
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
  if (values.model1.trim() === values.model2.trim()) return alert(t('Enter two different model names.', '서로 다른 모델 이름을 입력하세요.'))
  $('#manual').close()
  run(async () => {
    round = await api('battle', {
      prompt: values.prompt,
      source: 'manual',
      category: t('Imported', '가져옴'),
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
    category = t('Custom', '자유')
  }
  round = null
  warn()
  render()
  $('#question').focus()
}
$('#next').onclick = () => next()
$('#again').onclick = () => next(true)
$('#skip').onclick = () => {
  if (confirm(t('Discard this prompt and both answers without voting?', '투표하지 않고 이 질문과 두 답변을 삭제할까요?')))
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
      verdictLabel(r.vote) +
      '</small>' +
      [r.a, r.b]
        .map(
          (o, i) =>
            '<h3>' +
            (i ? 'B' : 'A') +
            ' · ' +
            escapeHtml(o.id) +
            (o.ms == null ? '' : ' · ' + (o.ms / 1000).toFixed(2) + t('s', '초')) +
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
$('#langToggle').onclick = () => {
  lang = lang === 'en' ? 'ko' : 'en'
  try {
    localStorage.setItem(LANG_KEY, lang)
  } catch {}
  category = questionsByLang[lang][index]?.[0] || t('Custom', '자유')
  if (!round) $('#question').value = questionsByLang[lang][index]?.[1] || ''
  applyStaticLang()
  if (state) {
    modelSelection()
    render()
  }
}
applyStaticLang()
$('#question').value = questionsByLang[lang][0][1]
window.onhashchange = () => {
  route()
  sync().catch((e) => warn(e.message))
}
route()
sync(true).catch((e) => warn(e.message))
