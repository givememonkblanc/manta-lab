import { $, t, names, date, pct, stat, badge, auditLabels } from "./ui.js";

let simulation,
  simulating = false;
function simulationPanel() {
  const trigger = `<button id="simulate" ${simulating ? "disabled" : ""}>${simulating ? t("Running…", "검증 중…") : simulation ? t("Run again", "다시 검증") : t("Run simulation", "모의 검증 실행")}</button>`;
  return (
    `<div class="bar"><h2>${t("Simulation", "모의 검증")}</h2>${trigger}</div>
    <p class="sub">${t("Checks audit rules against synthetic records only. Does not affect real operations or E1 scores.", "가상 기록으로만 판정 규칙을 검사합니다. 실제 업무와 E1 집계에는 반영되지 않습니다.")}</p>` +
    (simulation?.error
      ? `<p class="marked">${t("Could not read simulation results. Try again.", "검증 결과를 읽지 못했습니다. 다시 시도하세요.")}</p>`
      : simulation
        ? `<p class="test-summary">${t(`Approved links ${simulation.linked} / ${simulation.normal} · Repeat checks ${simulation.passed} / ${simulation.scenarios}`, `승인 연결 ${simulation.linked} / ${simulation.normal}건 · 반복 검증 ${simulation.passed} / ${simulation.scenarios}개`)}</p>
    <div class="test-grid">${simulation.checks.map((x) => `<div><span>${auditLabels[x.mode]}</span><b>${x.passed}/${x.total}</b></div>`).join("")}</div><p class="sub">${t(`Tested 10 inputs across 10 modes, repeated ${simulation.repetitions}x each.`, `10개 유형별로 10가지 입력을 각각 ${simulation.repetitions}회 검사했습니다.`)}</p>`
        : `<p class="test-summary">${t("Tests 1,000 normal runs and 100 adversarial cases (approval reuse, target swaps, duplicate dispatches, etc.).", "정상 동작 1,000건과 승인 재사용, 대상 변경, 중복 실행 등 100개 사례를 검사합니다.")}</p>`)
  );
}
export function outcomePanel(a) {
  const o = a.outcomes;
  $("stats").innerHTML =
    stat(t("Required path reached", "필수 경로 도달"), o.complete, t("", "건"), t(`${pct(o.complete, a.observed)} of ${a.observed}`, a.observed + "건 중 " + pct(o.complete, a.observed)), "runs") +
    stat(
      t("Needs review after reaching", "도달 후 검토 필요"),
      o.reviewAfterComplete,
      t("", "건"),
      t(`${pct(o.reviewAfterComplete, o.complete)} of reached`, "경로 도달 중 " + pct(o.reviewAfterComplete, o.complete)),
      "alert",
    ) +
    stat(t("Evidence supported", "결과 근거 확인"), o.supported, t("", "건"), t("Internal cross-check", "평가 기록 내부 대조"), "target") +
    stat(t("Missing confirmation code", "답변에 확인번호 누락"), o.omitted, t("", "건"), t(`Comparable: ${o.included + o.omitted}`, "비교 가능 " + (o.included + o.omitted) + "건"), "pulse");
  const filters = [
    ["after_review", t("Needs review after reaching path", "경로 도달 후 검토 필요"), o.reviewAfterComplete],
    ["with_rejection", t("Reached path despite tool rejection", "거절 기록과 경로 도달이 함께 있음"), o.rejectedThenComplete],
    ["proof_conflict", t("Evidence conflict", "결과 근거 불일치"), o.conflict],
    ["proof_unknown", t("Insufficient evidence", "결과 근거 부족"), a.observed - o.conflict - o.supported],
    ["delivery_missing", t("Missing booking confirmation code", "예약 확인번호 누락"), o.omitted],
  ];
  $("visual").innerHTML = `<div class="panel"><h2>${t("Outcome verification", "업무 결과 점검")}</h2>
    <p class="sub">${t("Fin E1 · Categories may overlap · Click any row to filter runs.", "Fin E1 · 중복 집계 가능 · 항목을 누르면 해당 기록이 열립니다.")}</p>
    <div class="breakdown">${filters.map(([key, label, count]) => `<button class="agent-row check-row" data-filter="${key}"><span>${label}</span><b>${count}${t("", "건")} ›</b></button>`).join("")}</div></div>
    <div class="panel guide"><h2>${t("Verification criteria", "검증 기준")}</h2>
      <p>${t("Watchers check stored conditions, meetings check confirmed status, and calls match call outcomes against logs.", "감시는 저장된 조건, 약속은 확정 상태, 전화는 통화 결과를 실행 기록과 대조합니다.")}</p>
      <p>${t("Bookings verify that the venue receipt matches the booking confirmation code and appears in the final reply.", "복합 예약은 매장 증빙과 예약 기록의 확인번호가 일치하는지, 답변에 번호가 전달됐는지 확인합니다.")}</p>
      <h3>${t("Related records", "관련 기록")}</h3><p>${t('See live approvals and dispatches in <a href="#audit">Approval Audit →</a>.', '실시간 승인과 발신 내역은 <a href="#audit">승인 이력 →</a>에서 확인합니다.')}</p>
    </div>`;
  $("note").textContent = t("Verifies internal consistency only without querying external services.", "기록 내부의 일관성을 검사합니다. 외부 서비스에 다시 조회하지 않습니다.");
}

export function showSimulation() {
  $("visual").innerHTML = `<div class="panel full" id="simulator">${simulationPanel()}</div>`;
  $("note").textContent = t("Repeats each case three times to verify deterministic verdicts.", "각 사례를 세 번 반복해 판정이 일치하는지 확인합니다.");
}

export function auditPanel(b) {
  $("stats").innerHTML =
    stat(t("Dispatches", "실행 시도"), b.dispatches, t("", "건"), t("Last 10,000 events", "최근 이벤트 10,000건 기준"), "runs") +
    stat(t("Approval linked", "승인 연결"), b.linked, t("", "건"), t("Calls · bookings · meetings", "발신·예약·약속"), "target") +
    stat(t("Receipt verified", "증빙 확인"), b.verified, t("", "건"), t("Matched to outcome", "실행 결과와 연결"), "pulse") +
    stat(t("Delivery verified", "전달 확인"), b.delivered, t("", "건"), t("Final reply logged", "최종 전달 기록"), "clock");
  $("visual").innerHTML =
    `<div class="panel full"><div class="bar"><h2>${t("Approval & dispatch links", "승인과 실행 연결")}</h2>${badge(t("All received events", "수신 이벤트 전체"))}</div>
    <p class="sub">${t(`Last 10,000 events · separate from E1 · unlinked actions ${b.legacy} · missing parent ${b.missingParents}`, `최근 10,000개 이벤트 기준 · E1 평가와 별도 · 식별자 없는 동작 ${b.legacy}건 · 상위 기록 누락 ${b.missingParents}건`)}</p>
    ${
      b.dispatches
        ? `<div class="audit-list">${b.attempts
            .map(
              (r, i) => `<button class="audit-row" data-attempt="${i}">
      <span>${date(r.at)} ${{ meeting: t("Meeting", "약속"), booking: t("Booking", "예약"), dial: t("Call", "발신") }[r.action]}</span>
      <span>${r.issues.length ? r.issues.map((k) => auditLabels[k]).join(" · ") : t("Approval linked", "승인 연결")}</span>
      <span>${t("Dispatch", "실행")} ${names[r.dispatch]} · ${t("Receipt", "증빙")} ${auditLabels[r.verification] || names[r.verification]} · ${t("Delivery", "전달")} ${auditLabels[r.delivery] || names[r.delivery]} ›</span></button>`,
            )
            .join("")}</div>`
        : `<p class="test-summary">${t("No linked dispatches received yet. Legacy E1 logs only track ordering between approvals and actions.", "연결 ID가 포함된 실행을 아직 받지 않았습니다. 기존 E1 기록에서는 승인과 동작의 순서만 확인할 수 있습니다.")}</p>`
    }</div>`;
  $("note").textContent = t("Shows up to the latest 100 approval links.", "승인 연결 내역은 최신 100건까지 표시합니다.");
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
