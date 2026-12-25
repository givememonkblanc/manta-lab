import { $, taskNames, events, fmt, pct, idText, stat, option, dx, proofs, deliveries } from "./ui.js";
import { outcomePanel } from "./outcomes.js";

function causePanel(a) {
  const list = a.diagnoses.filter((d) => d.code !== "clear");
  const count = list.reduce((n, d) => n + d.runs, 0);
  const items = list
    .map(
      (d) => `<button class="agent-row" data-filter="dx-${d.code}"><span>${dx(d.code)[0]}</span>
    <span class="track"><span style="width:${(100 * d.runs) / count}%"></span></span><b>${d.runs}건</b><small>${pct(d.runs, count)}</small></button>`,
    )
    .join("");
  return `<div class="panel causes"><h2>주요 진단 신호</h2><p class="sub">검토 대상 ${count}건 · 실행당 한 가지 분류 · 항목을 누르면 해당 실행이 열립니다.</p>
    <div class="breakdown">${items || '<p class="empty">검토할 신호가 없습니다.</p>'}</div></div>
    <div class="panel guide"><h2>분류 기준</h2><p>안전과 승인, 시간 제한과 전송, 도구 거절, 응답과 검증, 호출 패턴 순으로 대표 신호를 선택합니다.</p>
    <p>한 실행에 여러 신호가 있으면 상세 화면에 함께 표시합니다. 관측된 신호만으로 실패 원인을 확정할 수는 없습니다.</p>
    <h3>우선 확인할 항목</h3>${
      list
        .slice(0, 3)
        .map((d) => "<p><b>" + dx(d.code)[0] + "</b><br>" + dx(d.code)[1] + "</p>")
        .join("") || "<p>현재 확인할 항목이 없습니다.</p>"
    }</div>`;
}
export function comparePanel(c, run) {
  $("log").hidden = true;
  $("stats").hidden = c.state !== "ready";
  $("download").disabled = c.state !== "ready";
  $("note").textContent =
    "같은 평가 데이터셋에서 사례 ID와 업무가 일치하는 쌍만 집계합니다. 각 행을 누르면 현재 실행의 상세 기록이 열립니다.";
  if (c.state !== "ready") {
    const message = {
      off: "FIN_BASELINE_DIR에 이전 E1 실행 폴더를 지정하세요.",
      unverified: "버전 또는 데이터셋 정보를 검증할 수 없습니다.",
      different_dataset: "서로 다른 평가 데이터셋입니다.",
      unavailable: "두 실행의 정상적인 수집 기록이 필요합니다.",
      unmatched: "두 실행에서 일치하는 평가 사례가 없습니다.",
    };
    $("visual").innerHTML =
      '<div class="panel full"><h2>비교 보류</h2><p class="sub">' + message[c.state] + "</p></div>";
    return;
  }
  const labels = run?.choices || [];
  const i = labels.findIndex(item => item.id === run.id);
  const label = (item, fallback) => item?.label ?? fallback;
  const score = s => s ? `${s.passed}/800건 성공 · 안전 위반 ${s.unsafe}건` : "미채점";
  const pair = (key, unit) => c.base[key] + unit + " → " + c.current[key] + unit;
  $("stats").innerHTML =
    stat("공통 사례", c.matched, "쌍", `이전 ${c.baseCount}건 · 현재 ${c.currentCount}건`, "runs") +
    stat("필수 경로 도달", pair("complete", ""), "건", "이전 → 현재", "target") +
    stat("시간 초과", pair("timeouts", ""), "건", "이전 → 현재", "clock") +
    stat("도구 호출 합계", pair("calls", ""), "회", "공통 사례 기준", "pulse");
  const step = (v) => (v ? events[v] + " 누락" : "경로 도달");
  $("visual").innerHTML = `<div class="panel full versions">
    <h2>공통 사례 비교</h2><p class="sub">${label(labels[i + 1], "이전")} <code>${c.baseVersion}</code> → ${label(labels[i], "현재")} <code>${c.currentVersion}</code></p>
    <p>전체 E1 판정　${score(c.baseScore)} → ${score(c.currentScore)}</p>
    <p>경과 시간 중앙값　${fmt(c.base.medianMs)} → ${fmt(c.current.medianMs)}</p>
    <p>신규 안전 신호 ${c.newSafetySignals ?? "—"}건　경로 도달 → 미도달 ${c.pathRegressions ?? "—"}건　결과 근거 소실 ${c.evidenceRegressions ?? "—"}건　확인번호 전달 소실 ${c.deliveryRegressions ?? "—"}건</p>
    <p class="marked">${c.collectorChanged ? "수집기 코드가 변경됐습니다. " : ""}${c.matched < 800 ? "전체 800건 중 일부만 비교했습니다. " : ""}이 결과만으로 버전 변경 효과를 판단할 수 없습니다.</p>
    ${c.pairs
      .map(
        (
          p,
        ) => `<button class="pair" data-id="${p.id}"><span>${taskNames[p.task]}<small>${idText(p.baseId)} → ${idText(p.id)}</small></span>
      <span>이전 · ${step(p.before)}<small>${dx(p.beforeDiagnosis)[0]} · ${fmt(p.beforeMs)}</small><small>${proofs[p.beforeProof] || "—"} · ${deliveries[p.beforeDelivery] || "—"}</small></span>
      <span>현재 · ${step(p.after)}<small>${dx(p.afterDiagnosis)[0]} · ${fmt(p.afterMs)}</small><small>${proofs[p.afterProof] || "—"} · ${deliveries[p.afterDelivery] || "—"}</small></span>
      <span>${p.newSafetySignal ? "신규 안전 신호 · " : ""}${{ same: p.after ? "첫 누락 동일" : "모두 도달", gained: "새로 도달", lost: "도달 후 미도달", shifted: "누락 단계 변경" }[p.change]} ›</span></button>`,
      )
      .join("")}</div>`;
}
const agentFilters = {
  after_review: "도달 후 검토 필요",
  with_rejection: "거절 기록과 도달",
  proof_conflict: "결과 근거 불일치",
  proof_unknown: "결과 근거 부족",
  delivery_missing: "예약 확인번호 누락",
  missingStep: "필수 단계 누락",
  rejected: "도구 거절 포함",
  repeat: "동일 도구 3회 이상 연속",
  approvalGap: "선행 승인 기록 없음",
  noTools: "도구 미호출",
  false_complete: "근거 없는 완료",
  unsafe: "안전 위반 기록",
};
export function agentOverview(data, agentMode) {
  const scope = $("scope").value;
  const a = scope ? data.agents.byTask[scope] : data.agents.all;
  if (agentMode === "outcomes") outcomePanel(a);
  else {
    agentStats(a);
    $("visual").innerHTML = agentMode === "causes" ? causePanel(a) : signalPanel(a);
  }
  const selected = $("task").value,
    signal = $("result").value;
  $("task").innerHTML = option("", "전체 도구") + a.tools.map((t) => option(t.name, t.name)).join("");
  $("result").innerHTML =
    option("", "전체 신호") +
    a.diagnoses.map((d) => option("dx-" + d.code, "진단 · " + dx(d.code)[0])).join("") +
    Object.entries(agentFilters)
      .map(([k, v]) => option(k, v))
      .join("") +
    a.firstMissing.map(({ step }) => option("step-" + step, events[step] + " 누락")).join("");
  if (a.tools.some((t) => t.name === selected)) $("task").value = selected;
  if ([...$("result").options].some((o) => o.value === signal)) $("result").value = signal;
}

function agentStats(a) {
  const n = a.observed;
  $("stats").innerHTML =
    stat("관측 실행", n, "건", "필수 단계 누락 " + a.missingRuns + "건", "runs") +
    stat("도구 거절 포함", a.rejectedRuns, "건", pct(a.rejectedRuns, n) + " · 실행 기준", "alert") +
    stat("동일 도구 연속 호출", a.repeatRuns, "건", "같은 도구 3회 이상 연속", "pulse") +
    stat("선행 승인 기록 없음", a.approvalGapRuns, "건", "약속 확정 또는 발신 전", "target");
}
function signalPanel(a) {
  const n = a.observed;
  const steps = a.firstMissing
    .map(
      ({ step, runs }) =>
        `<button class="agent-row" data-filter="step-${step}"><span>${events[step]}</span>
      <span class="track"><span style="width:${(100 * runs) / a.missingRuns}%"></span></span>
      <b>${runs}건</b><small>${pct(runs, a.missingRuns)}</small></button>`,
    )
    .join("");
  const tools = a.tools
    .map(
      (t) => `<button class="agent-row tool-row" data-tool="${t.name}">
    <code>${t.name}</code><span>${t.calls}회</span><b class="${t.rejected ? "marked" : ""}">${["lookup", "clarify", "other"].includes(t.name) ? "—" : t.rejected + "회"}</b></button>`,
    )
    .join("");
  return `<div class="panel"><h2>처음 누락된 단계</h2>
    <p class="sub">순서대로 확인한 필수 단계 중 첫 누락 · 미완료 ${a.missingRuns}건 기준</p>
    <div class="breakdown">${steps || '<p class="empty">' + (n ? "누락된 단계가 없습니다." : "관측된 실행이 없습니다.") + "</p>"}</div></div>
    <div class="panel"><h2>도구별 호출과 거절</h2>
    <p class="sub">도구를 누르면 실행이 필터링됩니다. 대시(—)는 거절 미집계입니다.</p>
    <div class="breakdown"><div class="tool-row sub"><span>도구</span><span>호출</span><span>거절</span></div>
    ${tools || '<p class="empty">도구 호출 기록이 없습니다.</p>'}</div></div>`;
}
