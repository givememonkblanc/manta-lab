import { $, names, date, pct, stat, badge, auditLabels } from "./ui.js";

let simulation,
  simulating = false;
function simulationPanel() {
  const trigger = `<button id="simulate" ${simulating ? "disabled" : ""}>${simulating ? "검증 중…" : simulation ? "다시 검증" : "모의 검증 실행"}</button>`;
  return (
    `<div class="bar"><h2>모의 검증</h2>${trigger}</div>
    <p class="sub">가상 기록으로만 판정 규칙을 검사합니다. 실제 업무와 E1 집계에는 반영되지 않습니다.</p>` +
    (simulation?.error
      ? '<p class="marked">검증 결과를 읽지 못했습니다. 다시 시도하세요.</p>'
      : simulation
        ? `<p class="test-summary">승인 연결 ${simulation.linked} / ${simulation.normal}건 · 반복 검증 ${simulation.passed} / ${simulation.scenarios}개</p>
    <div class="test-grid">${simulation.checks.map((x) => `<div><span>${auditLabels[x.mode]}</span><b>${x.passed}/${x.total}</b></div>`).join("")}</div><p class="sub">10개 유형별로 10가지 입력을 각각 ${simulation.repetitions}회 검사했습니다.</p>`
        : '<p class="test-summary">정상 동작 1,000건과 승인 재사용, 대상 변경, 중복 실행 등 100개 사례를 검사합니다.</p>')
  );
}
export function outcomePanel(a) {
  const o = a.outcomes;
  $("stats").innerHTML =
    stat("필수 경로 도달", o.complete, "건", a.observed + "건 중 " + pct(o.complete, a.observed), "runs") +
    stat(
      "도달 후 검토 필요",
      o.reviewAfterComplete,
      "건",
      "경로 도달 중 " + pct(o.reviewAfterComplete, o.complete),
      "alert",
    ) +
    stat("결과 근거 확인", o.supported, "건", "평가 기록 내부 대조", "target") +
    stat("답변에 확인번호 누락", o.omitted, "건", "비교 가능 " + (o.included + o.omitted) + "건", "pulse");
  const filters = [
    ["after_review", "경로 도달 후 검토 필요", o.reviewAfterComplete],
    ["with_rejection", "거절 기록과 경로 도달이 함께 있음", o.rejectedThenComplete],
    ["proof_conflict", "결과 근거 불일치", o.conflict],
    ["proof_unknown", "결과 근거 부족", a.observed - o.conflict - o.supported],
    ["delivery_missing", "예약 확인번호 누락", o.omitted],
  ];
  $("visual").innerHTML = `<div class="panel"><h2>업무 결과 점검</h2>
    <p class="sub">Fin E1 · 중복 집계 가능 · 항목을 누르면 해당 기록이 열립니다.</p>
    <div class="breakdown">${filters.map(([key, label, count]) => `<button class="agent-row check-row" data-filter="${key}"><span>${label}</span><b>${count}건　›</b></button>`).join("")}</div></div>
    <div class="panel guide"><h2>검증 기준</h2>
      <p>감시는 저장된 조건, 약속은 확정 상태, 전화는 통화 결과를 실행 기록과 대조합니다.</p>
      <p>복합 예약은 매장 증빙과 예약 기록의 확인번호가 일치하는지, 답변에 번호가 전달됐는지 확인합니다.</p>
      <h3>관련 기록</h3><p>실시간 승인과 발신 내역은 <a href="#audit">승인 이력 →</a>에서 확인합니다.</p>
    </div>`;
  $("note").textContent = "기록 내부의 일관성을 검사합니다. 외부 서비스에 다시 조회하지 않습니다.";
}

export function showSimulation() {
  $("visual").innerHTML = `<div class="panel full" id="simulator">${simulationPanel()}</div>`;
  $("note").textContent = "각 사례를 세 번 반복해 판정이 일치하는지 확인합니다.";
}

export function auditPanel(b) {
  $("stats").innerHTML =
    stat("실행 시도", b.dispatches, "건", "최근 이벤트 10,000건 기준", "runs") +
    stat("승인 연결", b.linked, "건", "발신·예약·약속", "target") +
    stat("증빙 확인", b.verified, "건", "실행 결과와 연결", "pulse") +
    stat("전달 확인", b.delivered, "건", "최종 전달 기록", "clock");
  $("visual").innerHTML =
    `<div class="panel full"><div class="bar"><h2>승인과 실행 연결</h2>${badge("수신 이벤트 전체")}</div>
    <p class="sub">최근 10,000개 이벤트 기준 · E1 평가와 별도 · 식별자 없는 동작 ${b.legacy}건 · 상위 기록 누락 ${b.missingParents}건</p>
    ${
      b.dispatches
        ? `<div class="audit-list">${b.attempts
            .map(
              (r, i) => `<button class="audit-row" data-attempt="${i}">
      <span>${date(r.at)}　${{ meeting: "약속", booking: "예약", dial: "발신" }[r.action]}</span>
      <span>${r.issues.length ? r.issues.map((k) => auditLabels[k]).join(" · ") : "승인 연결"}</span>
      <span>실행 ${names[r.dispatch]} · 증빙 ${auditLabels[r.verification] || names[r.verification]} · 전달 ${auditLabels[r.delivery] || names[r.delivery]}　›</span></button>`,
            )
            .join("")}</div>`
        : '<p class="test-summary">연결 ID가 포함된 실행을 아직 받지 않았습니다. 기존 E1 기록에서는 승인과 동작의 순서만 확인할 수 있습니다.</p>'
    }</div>`;
  $("note").textContent = "승인 연결 내역은 최신 100건까지 표시합니다.";
}

export async function runSimulation() {
  if (simulating) return;
  simulating = true;
  $("simulator").innerHTML = simulationPanel();
  try {
    const resp = await fetch("/api/simulation");
    if (!resp.ok) throw Error();
    simulation = await resp.json();
  } catch {
    simulation = { error: true };
  } finally {
    simulating = false;
    if ($("simulator")) $("simulator").innerHTML = simulationPanel();
  }
}
