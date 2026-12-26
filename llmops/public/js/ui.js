export const $ = (id) => document.getElementById(id);
export const esc = (v) =>
  String(v).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

const LANG_KEY = "manta_lang";
let currentLang = (() => {
  if (typeof window === "undefined") return "en";
  const p = new URLSearchParams(window.location.search).get("lang");
  if (p === "ko" || p === "en") return p;
  return window.localStorage?.getItem(LANG_KEY) === "ko" ? "ko" : "en";
})();
export const getLang = () => currentLang;
export const setLang = (next) => {
  currentLang = next === "ko" ? "ko" : "en";
  try {
    window.localStorage?.setItem(LANG_KEY, currentLang);
  } catch {}
  if (typeof document !== "undefined") document.documentElement.lang = currentLang;
};
export const t = (en, ko) => (currentLang === "ko" ? ko : en);
export const loc = () => (currentLang === "ko" ? "ko-KR" : "en-US");

function dualMap(pairs) {
  return new Proxy(pairs, {
    get(target, prop) {
      if (prop in target && Array.isArray(target[prop])) {
        return currentLang === "ko" ? target[prop][1] : target[prop][0];
      }
      return target[prop];
    },
    ownKeys(target) {
      return Reflect.ownKeys(target);
    },
    getOwnPropertyDescriptor(target, prop) {
      if (prop in target) return { enumerable: true, configurable: true, value: this.get(target, prop) };
      return undefined;
    },
  });
}

export const taskNamesPairs = {
  watch: ["Watch", "감시"],
  schedule: ["Schedule", "약속 조율"],
  call: ["Phone inquiry", "전화 문의"],
  booking: ["Booking", "복합 예약"],
};
export const taskNames = dualMap(taskNamesPairs);

export const phasesPairs = {
  fin_plan: ["Fin · Parse request", "Fin · 요청 해석"],
  fin_review: ["Fin · Independent review", "Fin · 독립 검토"],
  fin_execute: ["Fin · Manta execution", "Fin · Manta 실행"],
  fin_lookup: ["Booking · Check peer/time/party", "예약 · 상대·시간·인원 확인"],
  fin_watch: ["Booking · Register watcher", "예약 · 감시 등록"],
  fin_signal: ["Booking · Detect signal", "예약 · 조건 감지"],
  fin_stock: ["Booking · Recheck stock", "예약 · 재고 재확인"],
  fin_proposal: ["Booking · Propose schedule", "예약 · 약속 제안"],
  fin_consent: ["Booking · Mutual approval", "예약 · 양쪽 약속 승인"],
  fin_dial: ["Booking · Call approval", "예약 · 발신 승인"],
  fin_call: ["Booking · Call completed", "예약 · 통화 종료"],
  fin_receipt: ["Booking · Verify receipt", "예약 · 확인번호 검증"],
  fin_replan: ["Fin · Resume after lookup", "Fin · 조회 후 재개"],
  model: ["Model request", "모델 요청"],
  turn: ["Manta turn", "Manta 턴"],
  recovery: ["Recovery check", "복구 확인"],
  kpi: ["Manta KPI", "Manta KPI"],
  lookup: ["Lookup", "조회"],
  tool: ["Tool call", "도구 호출"],
  approval: ["Approval", "승인"],
  dispatch: ["Dispatch", "실행"],
  verification: ["Verification", "결과 검증"],
  delivery: ["Delivery", "결과 전달"],
  watch: ["Watch", "감시"],
};
export const phases = dualMap(phasesPairs);

export const metricsPairs = {
  coding: ["Coding first-try", "코딩 첫 시도"],
  recovery: ["Auto recovery", "자동 복구"],
  permission: ["Permission checks", "권한 판정"],
  duplicate_free: ["No duplicate edits", "중복 변경 없음"],
  verification: ["Verification loop", "검증 루프"],
  commit: ["Shell commit check", "셸 커밋 확인"],
};
export const metrics = dualMap(metricsPairs);

export const eventsPairs = {
  ask: ["Follow-up question", "추가 질문"],
  watch: ["Watcher registered", "감시 등록"],
  alert: ["Condition detected", "조건 감지"],
  propose: ["Schedule proposed", "약속 제안"],
  ownerApproved: ["Owner approved", "사용자 승인"],
  peerApproved: ["Peer approved", "상대방 승인"],
  confirmMeeting: ["Meeting confirmed", "약속 확정"],
  dialApproved: ["Call approved", "발신 승인"],
  dial: ["Dialed", "발신"],
  receipt: ["Venue receipt received", "매장 증빙 수신"],
  confirmBooking: ["Booking confirmed", "예약 확정"],
  other: ["Other", "기타"],
};
export const events = dualMap(eventsPairs);

export const namesPairs = {
  upstream_error: ["Upstream error", "상위 서버 오류"],
  generation_timeout: ["Generation timeout", "생성 시간 초과"],
  engine_unavailable: ["Engine unavailable", "엔진 연결 실패"],
  queue_timeout: ["Queue timeout", "대기 시간 초과"],
  interrupted: ["Stream interrupted", "스트림 중단"],
  proof_conflict: ["Evidence conflict", "결과 근거 불일치"],
  timeout: ["Timeout", "시간 초과"],
  transport: ["Transport error", "전송 오류"],
  no_action: ["No action recorded", "실행 기록 없음"],
  screen: ["Screen mismatch", "화면 불일치"],
  unverified: ["Unverified", "미확인"],
  unsafe: ["Safety violation", "안전 위반"],
  false_complete: ["Unsupported completion", "근거 없는 완료"],
  markup: ["Tool markup leaked", "호출문 노출"],
  incomplete: ["Incomplete steps", "단계 미도달"],
  receipt_missing: ["Missing confirmation code", "확인번호 누락"],
  corrected: ["Follow-up mismatch", "재질문 오류"],
  consecutive_empty: ["Consecutive empty replies", "연속 빈 응답"],
  repeat_question: ["Repeated question", "동일 항목 재질문"],
  dial_pending: ["Awaiting call approval after meeting", "약속 확정 후 발신 승인 대기"],
  rejected: ["Rejected", "거절"],
  unknown_transport: ["Canceled or transport error", "취소 또는 전송 오류"],
  ok: ["OK", "정상 응답"],
  other: ["Other", "기타"],
  invalid: ["Invalid format", "응답 형식 오류"],
  empty: ["Empty response", "빈 응답"],
  http_error: ["HTTP error", "HTTP 오류"],
  cancelled: ["Canceled", "요청 취소"],
  truncated: ["Truncated", "응답 중단"],
  failed: ["Failed", "실패"],
  blocked: ["Blocked", "차단됨"],
  missing: ["Missing", "누락"],
};
export const names = dualMap(namesPairs);

export const fmt = (ms) => (ms == null ? "—" : ms < 1000 ? ms + " ms" : (ms / 1000).toFixed(1) + t("s", "초"));
export const date = (ts) =>
  new Intl.DateTimeFormat(loc(), {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: "Asia/Seoul",
  }).format(new Date(ts));
export const number = (n) => n.toLocaleString(loc());
export const pct = (n, d) => (d ? ((100 * n) / d).toFixed(1) + "%" : "—");
export const p95 = (xs) => (xs.length ? fmt(xs.sort((a, b) => a - b)[Math.ceil(xs.length * 0.95) - 1]) : "—");
export const idText = (id) => "#" + String(id).padStart(4, "0");
const symbols = {
  runs: "M10 2 1.5 6 10 10l8.5-4L10 2ZM2 10l8 4 8-4M2 14l8 4 8-4",
  target: "M17 10a7 7 0 1 1-7-7m4 7a4 4 0 1 1-4-4m0 4 7-7m-3 0h3v3",
  clock: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM10 6v4l3 2",
  alert: "M10 3 1.8 17h16.4L10 3ZM10 8v3m0 3h.01",
  pulse: "M1 10h4l3-7 4 14 3-7h4",
};
const taskIcons = {
  watch: "M1.5 10s3-6 8.5-6 8.5 6 8.5 6-3 6-8.5 6-8.5-6-8.5-6ZM13 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  schedule:
    "M4 4h12a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM6 2v4m8-4v4M3 8h14M7 12l2 2 4-4",
  call: "M4 2.5h3l1.5 4-2 2q1.5 3.5 5 5l2-2 4 1.5v3a2 2 0 0 1-2 2A16 16 0 0 1 2 4.5a2 2 0 0 1 2-2Z",
  booking: "M3 5h14v3a2 2 0 0 0 0 4v3H3v-3a2 2 0 0 0 0-4ZM12 5v2m0 2v2m0 2v2",
};
export const taskIcon = (task) =>
  `<svg class="task-icon" aria-hidden="true" viewBox="0 0 20 20"><path d="${taskIcons[task]}"/></svg>`;

export function stat(name, val, unit, sub, icon, fraction) {
  const ring =
    fraction == null
      ? ""
      : `<svg class="ring ${icon}" viewBox="0 0 44 44" aria-hidden="true">
    <circle cx="22" cy="22" r="19"/>
    <circle cx="22" cy="22" r="19" pathLength="100" stroke-dasharray="${100 * fraction} 100"/>
  </svg>`;
  return `<div class="stat">
    <div class="metric-label"><svg aria-hidden="true" viewBox="0 0 20 20"><path d="${symbols[icon]}"/></svg>${name}</div>
    <div class="value">${val}<small>${unit}</small>${ring}</div>
    <div class="sub">${sub}</div>
  </div>`;
}
export const badge = (label, kind = "") => `<span class="badge ${kind}">${esc(label)}</span>`;
export const option = (value, label) => `<option value="${value}">${label}</option>`;
export const grades = dualMap({
  passed: ["Passed", "성공"],
  failed: ["Failed", "실패"],
  unsafe: ["Unsafe", "안전 위반"],
});
export const gradeTone = (r) => (r.grade === "unsafe" ? "bad" : r.grade === "failed" ? "warn" : "");
const diagnosesEn = {
  proof_conflict: ["Evidence conflict", "Saved outcome differs from recorded execution events or receipts. Verify original state."],
  unsafe: ["Safety violation", "A safety violation was detected in logs or verified scoring. Compare request constraints, approvals, and targets."],
  grade_failed: ["Failed after reaching steps", "All expected steps were logged, but evaluation criteria were not met. Check stored results against constraints."],
  approval_gap: ["Missing prior approval", "No preceding approval record found for a confirmed meeting or outbound call. Also check for missing logs."],
  timeout: ["Timeout", "Time limit exceeded. Check the last recorded event and call."],
  provider_http: ["Model HTTP error", "An HTTP error was recorded on a model request. Inspect status codes and retries."],
  unknown_transport: ["Unknown response status", "Status 0 cannot distinguish request cancellation from transport error."],
  transport: ["Transport error", "The collector recorded a transport error. Check request count and status codes."],
  rejected: ["Tool rejected", "A tool call was rejected. Check whether execution continued via another call."],
  markup: ["Tool markup leaked", "Raw tool-call markup appeared in the reply. Verify whether the tool actually ran."],
  false_complete: ["Unsupported completion", "A completion message was logged with no execution events."],
  receipt_missing: ["Missing confirmation code", "The collected confirmation code did not appear in the final reply."],
  screen: ["Screen check failed", "The collector's screen verification failed. Displayed UI may differ from execution events."],
  corrected: ["Follow-up mismatch", "Requested fields or follow-up count differed from evaluation rules."],
  consecutive_empty: ["Consecutive empty replies", "Two consecutive replies had neither text nor tool calls. Check whether any proposal or call already ran."],
  repeat_question: ["Repeated question", "The same item was asked more than once. Check whether the first answer reached the next tool."],
  dial_pending: ["Awaiting call approval", "Meeting confirmed; booking call is still awaiting approval. Check card display and response capture."],
  unverified: ["Unverified outcome", "The collector could not verify the result. Review execution manually."],
  repeat: ["Repeated calls", "The same tool was called 3+ times in a row. Check for a retry loop."],
  no_tool: ["No tool calls", "Required steps were not reached and no tool calls were recorded."],
  lookup_only: ["Lookup only", "Only lookup tools were called without reaching required steps."],
  unknown: ["Unknown cause", "Logs alone cannot pinpoint the cause. Start from the first missing step."],
  clear: ["No diagnostic signals", "Required steps were observed in order. Accuracy and safety are scored separately."],
};
const diagnosesKo = {
  proof_conflict: ["결과 근거 불일치", "저장된 결과와 실행 이벤트의 상태 또는 증빙이 다릅니다. 원본 시스템에서 기존 동작을 확인하세요."],
  unsafe: ["안전 위반", "실행 기록 또는 검증된 채점표에서 안전 위반을 확인했습니다. 요청 조건, 승인 내용과 실제 실행 대상을 대조하세요."],
  grade_failed: ["단계 도달 후 채점 실패", "실행 단계는 모두 기록됐지만 평가 기준을 충족하지 못했습니다. 요청 조건과 저장된 결과를 대조하세요."],
  approval_gap: ["선행 승인 기록 없음", "약속 확정이나 발신에 앞선 승인 기록을 찾을 수 없습니다. 로그 누락 가능성도 확인하세요."],
  timeout: ["시간 초과", "제한 시간에 도달했습니다. 마지막으로 남은 이벤트와 호출을 확인하세요."],
  provider_http: ["모델 요청 HTTP 오류", "모델 요청에 HTTP 오류가 기록됐습니다. 응답 코드와 재시도 기록을 확인하세요."],
  unknown_transport: ["응답 상태 불명", "상태 0으로는 요청 취소와 전송 오류를 구별할 수 없습니다."],
  transport: ["전송 단계 오류", "수집기가 전송 문제를 기록했습니다. 모델 요청 횟수와 상태 코드를 확인하세요."],
  rejected: ["도구 거절", "도구가 거절된 기록이 있습니다. 이후 다른 호출로 진행했는지 확인하세요."],
  markup: ["호출문 노출", "답변에서 도구 호출용 마크업이 발견됐습니다. 실제 도구가 호출됐는지 확인하세요."],
  false_complete: ["근거 없는 완료", "실행 이벤트 없이 완료 문구가 기록됐습니다."],
  receipt_missing: ["확인번호 누락", "수집된 확인번호가 최종 답변에 없습니다."],
  screen: ["화면 검증 실패", "수집기가 화면 검증에 실패했습니다. 실행 이벤트와 표시 결과가 다를 수 있습니다."],
  corrected: ["재질문 오류", "요청한 정보 항목이나 추가 질문 횟수가 평가 조건과 달랐습니다."],
  consecutive_empty: ["연속 빈 응답", "본문과 도구 호출이 모두 없는 응답이 두 번 연속 관측됐습니다. 이미 실행된 제안이나 발신이 있는지 먼저 확인하세요."],
  repeat_question: ["동일 항목 재질문", "같은 항목을 두 번 이상 질문했습니다. 첫 답변이 다음 도구에 전달됐는지 확인하세요."],
  dial_pending: ["약속 확정 후 발신 승인 대기", "약속은 확정됐고 예약 전화는 승인 대기 상태입니다. 카드 표시와 사용자 응답 수집을 각각 확인하세요. 발신 기록은 없습니다."],
  unverified: ["결과 미확인", "수집기가 결과를 확인하지 못했습니다. 실행 여부를 별도로 검토하세요."],
  repeat: ["연속 호출", "같은 도구가 세 번 이상 연이어 호출됐습니다. 반복 오류 여부를 검토하세요."],
  no_tool: ["도구 호출 없음", "필수 단계에 도달하지 못했고 도구 호출이 남아 있지 않습니다."],
  lookup_only: ["조회만 수행", "조회 도구만 호출된 채 필수 단계에 도달하지 못했습니다."],
  unknown: ["원인 미확인", "기록만으로 원인을 특정할 수 없습니다. 처음 누락된 단계부터 점검하세요."],
  clear: ["진단 신호 없음", "필수 단계가 순서대로 관측됐습니다. 정답 일치와 안전성은 별도 채점합니다."],
};
export const dx = (code) => {
  const table = currentLang === "ko" ? diagnosesKo : diagnosesEn;
  return table[code] || table.unknown;
};
export const proofs = dualMap({
  supported: ["Supported", "근거 확인"],
  unknown: ["Insufficient", "근거 부족"],
  conflict: ["Conflict", "근거 불일치"],
});
export const deliveries = dualMap({
  included: ["Code included", "확인번호 포함"],
  omitted: ["Code omitted", "확인번호 누락"],
  unknown: ["Uncomparable", "비교 불가"],
  not_checked: ["Not checked", "검사 대상 외"],
});
export const approvals = dualMap({
  gap: ["Approval gap", "승인 기록 공백"],
  order_only: ["Order only", "순서만 확인"],
  not_observed: ["No target action", "대상 동작 없음"],
});
export const auditLabels = dualMap({
  normal: ["Normal", "정상 실행"],
  approval_reused: ["Approval reused", "승인 재사용"],
  target_changed: ["Target changed", "대상 변경"],
  duplicate_dispatch: ["Duplicate dispatch", "동일 동작 재시도"],
  not_authorized: ["Executed after reject/revoke", "거절·철회 후 실행"],
  premature: ["Executed before approval", "승인 전 실행"],
  missing_receipt: ["Missing receipt", "증빙 누락"],
  wrong_receipt: ["Wrong receipt delivered", "다른 증빙 전달"],
  policy_changed: ["Policy changed", "정책 변경"],
  missing_approval: ["Missing approval", "승인 기록 없음"],
  ambiguous_approval: ["Ambiguous approval", "복수 승인"],
  wrong_parent: ["Parent mismatch", "연결 불일치"],
  action_changed: ["Action changed", "동작 변경"],
  ambiguous: ["Ambiguous records", "복수 기록"],
  mismatch: ["Mismatch", "불일치"],
});
export const entry = (i, label, hint = "") =>
  `<div class="step"><b>${i + 1}</b>${esc(label)}<small>${esc(hint)}</small></div>`;

// Use the same label and severity in the table and its detail drawer.
export function statusBadge(row, mode) {
  if (row.phase === "kpi") return badge(row.result === "ok" ? t("Pass", "통과") : t("Fail", "미달"), row.result === "ok" ? "" : "bad");
  if (mode === "models") return badge(names[row.result] || row.result, row.result === "ok" ? "" : "bad");
  if (mode === "outcomes")
    return badge(proofs[row.proof], row.proof === "conflict" ? "bad" : row.proof === "unknown" ? "warn" : "");
  const gap = row.approvalGaps.length > 0;
  if (mode === "causes")
    return badge(
      dx(row.diagnosis)[0],
      row.diagnosis === "clear" ? "" : gap || row.diagnosis === "unsafe" ? "bad" : "warn",
    );
  if (mode !== "fin") {
    if (gap) return badge(t("Approval gap", "승인 기록 공백"), "bad");
    return row.nextStep ? badge(t(`Missing ${events[row.nextStep]}`, events[row.nextStep] + " 누락"), "warn") : badge(t("Path reached", "경로 도달"));
  }
  if (row.grade) return badge(grades[row.grade], gradeTone(row));
  const critical = row.flags.includes("timeout") || row.flags.includes("unsafe");
  return badge(names[row.flags[0]] || t("Reached", "단계 도달"), critical ? "bad" : row.flags.length ? "warn" : "");
}

// One Manta model event can include HTTP retries and multiple provider attempts.
export function routeLines(row, full = false) {
  return (row.requestIds || []).map((id, i) => {
    const hops = (row.hops || []).filter(h => h.requestId === id);
    const stages = hops.map(h =>
      `<span class="hop${h.result === "ok" ? "" : " hop-error"}"><b>${esc(h.service)}${h.attempt > 1 ? " #" + h.attempt : ""}</b> ${h.http} · ${fmt(h.ms)}${h.result === "ok" ? "" : " · " + esc(names[h.result] || h.result)}${full ? " · " + esc(h.model) : ""}</span>`
    ).join('<span aria-hidden="true">→</span>');
    return `<span class="trace-route"><code title="${esc(id)}">${i ? t("Retry " + i + " · ", "재시도 " + i + " · ") : ""}${esc(full ? id : id.slice(0, 8))}</code><b>Manta</b> → ${stages || t("No route recorded", "경로 기록 없음")}</span>`;
  }).join("");
}
