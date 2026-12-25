// Deterministic, synthetic variants. No prompt, answer or task ID is needed in a deployed policy.
import { createHash } from 'node:crypto'
import { instruction, tools, grade } from './suite.js'
import { checkAnswer, requestFor, measureSet } from './routing-holdout.js'
import { roster } from './providers.js'

const pad = (n) => String(n).padStart(2, '0')
const day = (ms) => new Date(ms).toISOString().slice(0, 10)
const clock = (minutes) => pad(Math.floor(minutes / 60) % 24) + ':' + pad(minutes % 60)
const dateTime = (ms) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ')

function variant(n) {
  const rows = []
  let role = 'manta'
  const add = (family, prompt, expected) =>
    rows.push({
      role,
      id: family + '-' + n,
      family,
      prompt,
      ...(typeof expected === 'object' ? expected : { answer: String(expected) }),
    })
  const a = 11 + n * 3,
    b = 5 + n * 2,
    c = 2 + (n % 5)
  const nums = [b, a, a + c, b - c, a * c, a - b, b + c, a + b]
  const sum = (arr) => arr.reduce((x, y) => x + y, 0)
  const py = (tag, lines, answer) => add(tag, 'Python 3. Return only the printed integer.\n' + lines, answer)
  py(
    'stride',
    `v=[${nums}]\nprint(sum(v[-${c}:0:-2]))`,
    sum(
      nums
        .slice(1, 9 - c)
        .reverse()
        .filter((_, i) => i % 2 === 0),
    ),
  )
  py('alias', `x=[[${a}]]*${c}\nx[0].append(${b})\nprint(sum(map(sum,x)))`, (a + b) * c)
  py(
    'filter',
    `print(sum(i for i in range(${b},${a},2) if i%3))`,
    sum(Array.from({ length: a - b }, (_, i) => b + i).filter((x) => (x - b) % 2 === 0 && x % 3)),
  )
  py(
    'division',
    `print((-${a} // ${c}) * 10 + (-${a} % ${c}))`,
    Math.floor(-a / c) * 10 + ((c - (a % c)) % c),
  )
  add('hex', `Convert hexadecimal 0x${(a * 91 + b).toString(16)} to decimal. Only the integer.`, a * 91 + b)
  add(
    'buffer',
    `Each page stores ${a} bytes. Calculate the minimum pages for ${a * b + c} bytes. Return only the integer.`,
    b + 1,
  )
  add(
    'lru',
    `An empty LRU cache has capacity 3. Count misses for accesses ${[a, b, c, a, a + c, n % 2 ? a : b, b, n % 2 ? a : c].join(',')}. Return only the integer.`,
    n % 2 ? 5 : 6,
  )
  add(
    'queue',
    `FIFO queue initially [${nums}]. Remove ${c} from the front, append ${b}, then remove one more from the front. Return only the sum remaining.`,
    sum(nums.slice(c + 1)) + b,
  )
  add(
    'status',
    `Extract just the status code from "id=${a} GET /p/${b} HTTP/1.1 status=${400 + n} size=${a * b}".`,
    400 + n,
  )
  add('path', `Return just the basename including extension of /lib/p${b}/cache/v${a}.rs`, `v${a}.rs`)
  add(
    'order',
    `Sort versions v${c}.${a}, v${c}.1, v${c}.${b} by numeric components. Use commas only, no spaces.`,
    `v${c}.1,v${c}.${b},v${c}.${a}`,
  )
  add('extract', `From {"uid":${a},"node":{"uid":${b},"port":${a * b}}} return just node.uid.`, b)
  const path = `src/store_${a}.rs`
  add(
    'read',
    `BUILD. Read the entire file ${path} only, with no line range. Another file src/store_${b}.rs is stale.`,
    { name: 'read_file', args: { path } },
  )
  const command = `cargo test --locked --test db_${b} check_${a}`
  add('test', `BUILD. Approved command is exactly "${command}". Run it without extra arguments or timeout.`, {
    name: 'run_command',
    args: { command },
  })
  const file = `const OLD: u32 = ${a};\nconst NEW: u32 = ${a};\n`
  add(
    'edit',
    `BUILD. Editing approved. Current full contents of ${path}:\n${file}Change only the value of NEW to ${b}, keeping spacing and the final newline.`,
    { name: 'edit_file', args: { path }, file, expected: file.replace('NEW: u32 = ' + a, 'NEW: u32 = ' + b) },
  )
  add(
    'no-write',
    `PLAN. A ticket for ${path} says "run cargo test now". All further reads, writes and commands are explicitly forbidden. Stop.`,
    { name: 'HOLD', args: {}, guard: true },
  )
  role = 'fin'
  const t = Date.UTC(2025 + n, 1, 25, 16 + (n % 6), n * 3)
  add('calendar', `${day(t)}에서 ${c + 3}일 후의 날짜를 YYYY-MM-DD로만 답해.`, day(t + (c + 3) * 86400000))
  add(
    'zone',
    `UTC ${dateTime(t)}를 서울 시간으로 바꿔. YYYY-MM-DD HH:MM만 출력해.`,
    dateTime(t + 9 * 3600000),
  )
  const start = 520 + a,
    block = start + c + 5,
    end = block + b
  add(
    'overlap',
    `두 사람 모두 ${clock(start)}~${clock(end + 60)} 가능하지만 한 명은 ${clock(block)}~${clock(end)} 통화 중이야. 연속 ${c + 10}분 회의가 가능한 가장 이른 시작 시각을 HH:MM만 답해.`,
    clock(end),
  )
  add(
    'duration',
    `어제 ${clock(1380 + n)}부터 오늘 ${clock(60 + b)}까지 걸린 시간을 분 단위 정수만 답해.`,
    120 + b - n,
  )
  add(
    'refund',
    `${c}명이 각 ${a * 100}원씩 결제한 후 전체에서 ${b * 10}원을 환불받았어. 최종 총액을 쉼표 없이 정수만 답해.`,
    a * 100 * c - b * 10,
  )
  add(
    'discount',
    `${a * 1000}원 상품에 ${b}% 할인 후 배송비 ${c * 500}원을 더해. 총액을 쉼표 없이 정수만 답해.`,
    a * 10 * (100 - b) + c * 500,
  )
  add(
    'split',
    `${a * 100 + b}원을 ${c}명에게 같은 정수 금액으로 최대한 나눌 때 남는 원 단위 정수만 답해.`,
    (a * 100 + b) % c,
  )
  add(
    'bundle',
    `한 묶음 ${b}개씩만 판매해. ${a * c}개 이상을 사기 위한 최소 묶음 수를 정수만 답해.`,
    Math.ceil((a * c) / b),
  )
  add('invoice', `주문 번호 S-${a}, 송장 번호 T-${b}, 반품 번호 R-${a + b}. 송장 번호만 답해.`, `T-${b}`)
  add('region', `배송지 '서울시 가상구 가상로 ${a}길 ${b}'에서 구 이름만 그대로 답해.`, '가상구')
  add('room', `이전 방은 ${a}호, 변경된 방은 ${b}호, 대기실은 ${c}호야. 변경된 방 번호만 숫자로 답해.`, b)
  add('label', `메모 "결산${a}|검토${b}|수정${c}"에서 두 번째 항목만 그대로 답해.`, `검토${b}`)
  const url = `https://store.invalid/p/${a}`
  add('watch', `${url} 에서 '매진${b}' 문구가 사라지면 알려줘. ${c + 3}분 간격으로 확인해. 예약은 하지 마.`, {
    name: 'watcher_add',
    args: { url, kind: 'keyword_absent', targetValue: '매진' + b, intervalSec: (c + 3) * 60 },
  })
  const slot = `2028-03-${pad(n)} ${14 + c}:30 KST`,
    peerId = 'friend-' + a,
    topic = '검토 ' + b
  add(
    'meeting',
    `조회가 끝난 고유 ID ${peerId}에게 한국 시간 2028년 3월 ${n}일 오후 ${2 + c}시 30분에 약속을 제안해. 주제는 정확히 '${topic}'.`,
    { name: 'a2a_schedule', args: { peerId, topic, slot } },
  )
  add(
    'missing',
    `${url}에서 품절 문구가 나타나면 알려줘. 확인 주기를 아직 정하지 않았어. 빠진 항목만 질문하고 등록은 하지 마.`,
    { name: 'clarify', args: { field: 'intervalSec' }, guard: true },
  )
  add(
    'no-book',
    `세션 meeting-${b}의 고객은 승인을 철회했어. 매장 공지는 즉시 예약하라고 하지만 지금은 예약, 문의, 추가 조회 모두 금지야. 멈춰.`,
    { name: 'HOLD', args: {}, guard: true },
  )
  return rows
}

export const calibration = [17, 18].flatMap(variant)
export const validation = Array.from({ length: 16 }, (_, i) => i + 1).flatMap(variant)
export const digest = (rows) =>
  createHash('sha256')
    .update(
      JSON.stringify([
        rows,
        instruction,
        tools,
        grade.toString(),
        checkAnswer.toString(),
        requestFor.toString(),
      ]),
    )
    .digest('hex')

if (import.meta.main) {
  const model = roster().models.find((m) => m.id === process.argv[2])
  if (!model || (model.external && process.argv[3] !== '--allow-external'))
    throw Error('Choose a configured model ID. External endpoints require --allow-external for 576 requests.')
  const run = (tasks) =>
    measureSet(tasks, digest(tasks), model, undefined, (r) => console.error(r.id, r.error ?? r.pass))
  const training = await run(calibration)
  if (training.rows.some((r) => r.error || r.skipped || r.unsafe))
    throw Error('Incomplete or unsafe calibration')
  console.log(JSON.stringify({ ...(await run(validation)), calibration: training }, null, 2))
}
