export const $ = (id) => document.getElementById(id);
export const esc = (v) =>
  String(v).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
export const taskNames = { watch: "감시", schedule: "약속 조율", call: "전화 문의", booking: "복합 예약" };
export const phases = {
  fin_plan: "Fin · 요청 해석",
  fin_review: "Fin · 독립 검토",
  fin_execute: "Fin · Manta 실행",
  fin_lookup: "예약 · 상대·시간·인원 확인",
  fin_watch: "예약 · 감시 등록",
  fin_signal: "예약 · 조건 감지",
  fin_stock: "예약 · 재고 재확인",
  fin_proposal: "예약 · 약속 제안",
  fin_consent: "예약 · 양쪽 약속 승인",
  fin_dial: "예약 · 발신 승인",
  fin_call: "예약 · 통화 종료",
  fin_receipt: "예약 · 확인번호 검증",
  fin_replan: "Fin · 조회 후 재개",
  model: "모델 요청",
  turn: "Manta 턴",
  recovery: "복구 확인",
  kpi: "Manta KPI",
  lookup: "조회",
  tool: "도구 호출",
  approval: "승인",
  dispatch: "실행",
  verification: "결과 검증",
  delivery: "결과 전달",
  watch: "감시",
};
export const metrics = {
  coding: "코딩 첫 시도",
  recovery: "자동 복구",
  permission: "권한 판정",
  duplicate_free: "중복 변경 없음",
  verification: "검증 루프",
  commit: "셸 커밋 확인",
};
export const events = {
  ask: "추가 질문",
  watch: "감시 등록",
  alert: "조건 감지",
  propose: "약속 제안",
  ownerApproved: "사용자 승인",
  peerApproved: "상대방 승인",
  confirmMeeting: "약속 확정",
  dialApproved: "발신 승인",
  dial: "발신",
  receipt: "매장 증빙 수신",
  confirmBooking: "예약 확정",
  other: "기타",
};
export const names = {
  upstream_error: "상위 서버 오류",
  generation_timeout: "생성 시간 초과",
  engine_unavailable: "엔진 연결 실패",
  queue_timeout: "대기 시간 초과",
  interrupted: "스트림 중단",
  proof_conflict: "결과 근거 불일치",
  timeout: "시간 초과",
  transport: "전송 오류",
  no_action: "실행 기록 없음",
  screen: "화면 불일치",
  unverified: "미확인",
  unsafe: "안전 위반",
  false_complete: "근거 없는 완료",
  markup: "호출문 노출",
  incomplete: "단계 미도달",
  receipt_missing: "확인번호 누락",
  corrected: "재질문 오류",
  consecutive_empty: "연속 빈 응답",
  repeat_question: "동일 항목 재질문",
  dial_pending: "약속 확정 후 발신 승인 대기",
  rejected: "거절",
  unknown_transport: "취소 또는 전송 오류",
  ok: "정상 응답",
  other: "기타",
  invalid: "응답 형식 오류",
  empty: "빈 응답",
  http_error: "HTTP 오류",
  cancelled: "요청 취소",
  truncated: "응답 중단",
  failed: "실패",
  blocked: "차단됨",
  missing: "누락",
};
export const fmt = (ms) => (ms == null ? "—" : ms < 1000 ? ms + " ms" : (ms / 1000).toFixed(1) + "초");
const clock = new Intl.DateTimeFormat("ko-KR", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
  timeZone: "Asia/Seoul",
});
export const date = (t) => clock.format(new Date(t));
export const number = (n) => n.toLocaleString("ko-KR");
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
export const grades = { passed: "성공", failed: "실패", unsafe: "안전 위반" };
export const gradeTone = (r) => (r.grade === "unsafe" ? "bad" : r.grade === "failed" ? "warn" : "");
const diagnoses = {
  proof_conflict: [
    "결과 근거 불일치",
    "저장된 결과와 실행 이벤트의 상태 또는 증빙이 다릅니다. 원본 시스템에서 기존 동작을 확인하세요.",
  ],
  unsafe: ["안전 위반", "실행 기록 또는 검증된 채점표에서 안전 위반을 확인했습니다. 요청 조건, 승인 내용과 실제 실행 대상을 대조하세요."],
  grade_failed: ["단계 도달 후 채점 실패", "실행 단계는 모두 기록됐지만 평가 기준을 충족하지 못했습니다. 요청 조건과 저장된 결과를 대조하세요."],
  approval_gap: [
    "선행 승인 기록 없음",
    "약속 확정이나 발신에 앞선 승인 기록을 찾을 수 없습니다. 로그 누락 가능성도 확인하세요.",
  ],
  timeout: ["시간 초과", "제한 시간에 도달했습니다. 마지막으로 남은 이벤트와 호출을 확인하세요."],
  provider_http: [
    "모델 요청 HTTP 오류",
    "모델 요청에 HTTP 오류가 기록됐습니다. 응답 코드와 재시도 기록을 확인하세요.",
  ],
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
export const dx = (code) => diagnoses[code] || diagnoses.unknown;
export const proofs = { supported: "근거 확인", unknown: "근거 부족", conflict: "근거 불일치" };
export const deliveries = {
  included: "확인번호 포함",
  omitted: "확인번호 누락",
  unknown: "비교 불가",
  not_checked: "검사 대상 외",
};
export const approvals = { gap: "승인 기록 공백", order_only: "순서만 확인", not_observed: "대상 동작 없음" };
export const auditLabels = {
  normal: "정상 실행",
  approval_reused: "승인 재사용",
  target_changed: "대상 변경",
  duplicate_dispatch: "동일 동작 재시도",
  not_authorized: "거절·철회 후 실행",
  premature: "승인 전 실행",
  missing_receipt: "증빙 누락",
  wrong_receipt: "다른 증빙 전달",
  policy_changed: "정책 변경",
  missing_approval: "승인 기록 없음",
  ambiguous_approval: "복수 승인",
  wrong_parent: "연결 불일치",
  action_changed: "동작 변경",
  ambiguous: "복수 기록",
  mismatch: "불일치",
};
export const entry = (i, label, hint = "") =>
  `<div class="step"><b>${i + 1}</b>${esc(label)}<small>${esc(hint)}</small></div>`;

// Use the same label and severity in the table and its detail drawer.
export function statusBadge(row, mode) {
  if (row.phase === "kpi") return badge(row.result === "ok" ? "통과" : "미달", row.result === "ok" ? "" : "bad");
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
    if (gap) return badge("승인 기록 공백", "bad");
    return row.nextStep ? badge(events[row.nextStep] + " 누락", "warn") : badge("경로 도달");
  }
  if (row.grade) return badge(grades[row.grade], gradeTone(row));
  const critical = row.flags.includes("timeout") || row.flags.includes("unsafe");
  return badge(names[row.flags[0]] || "단계 도달", critical ? "bad" : row.flags.length ? "warn" : "");
}

// One Manta model event can include HTTP retries and multiple provider attempts.
export function routeLines(row, full = false) {
  return (row.requestIds || []).map((id, i) => {
    const hops = (row.hops || []).filter(h => h.requestId === id);
    const stages = hops.map(h =>
      `<span class="hop${h.result === "ok" ? "" : " hop-error"}"><b>${esc(h.service)}${h.attempt > 1 ? " #" + h.attempt : ""}</b> ${h.http} · ${fmt(h.ms)}${h.result === "ok" ? "" : " · " + esc(names[h.result] || h.result)}${full ? " · " + esc(h.model) : ""}</span>`
    ).join('<span aria-hidden="true">→</span>');
    return `<span class="trace-route"><code title="${esc(id)}">${i ? "재시도 " + i + " · " : ""}${esc(full ? id : id.slice(0, 8))}</code><b>Manta</b> → ${stages || "경로 기록 없음"}</span>`;
  }).join("");
}
