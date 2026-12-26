import {
  $,
  t,
  loc,
  esc,
  taskNames,
  phases,
  routeLines,
  metrics,
  events,
  names,
  fmt,
  date,
  idText,
  badge,
  option,
  grades,
  gradeTone,
  dx,
  proofs,
  deliveries,
  approvals,
  auditLabels,
  entry,
  statusBadge,
} from "./ui.js";

let detailRequest = 0,
  timer;
function stopReplay() {
  clearInterval(timer);
  timer = undefined;
  if ($("play")) $("play").textContent = t("Play", "재생");
}
function mountReplay(r) {
  const tracks = [
    [t("Execution events", "실행 이벤트"), r.events.map((name) => events[name])],
    [t("Tool calls", "도구 호출"), r.tools],
    [t("Model responses", "모델 응답"), r.responses.map((n) => (n ? "HTTP " + n : t("Status 0 · unknown transport", "상태 0 · 전송 결과 불명")))],
  ].filter(([, items]) => items.length);
  const box = $("replay");
  if (!tracks.length) {
    box.textContent = t("No records to replay.", "재생할 기록이 없습니다.");
    return;
  }
  box.innerHTML = `<div class="bar"><h3>${t("Step replay", "실행 재현")}</h3><select id="track" aria-label="${t("Replay track", "재현할 기록")}">${tracks.map(([label, items], i) => option(i, label + " · " + items.length)).join("")}</select></div>
    <div id="frame" aria-live="polite"></div><input id="cursor" type="range" min="1" aria-label="${t("Replay step", "재생 단계")}">
    <div class="actions"><button id="backStep">${t("Prev", "이전")}</button><button id="play">${t("Play", "재생")}</button><button id="nextStep">${t("Next", "다음")}</button></div>
    <p>${t("Steps through recorded events once per second without calling any tools.", "기록별 관측 순서로 1초마다 한 단계씩 표시합니다. 실제 실행 시간과 다르며 도구를 다시 호출하지 않습니다.")}</p>`;
  const cursor = $("cursor"),
    track = $("track");
  function show(i) {
    const items = tracks[Number(track.value)][1];
    cursor.max = items.length;
    cursor.value = i;
    $("frame").textContent = i + " / " + items.length + "  " + items[i - 1];
    $("backStep").disabled = i === 1;
    $("nextStep").disabled = i === items.length;
    $("play").disabled = items.length === 1;
    if (i === items.length) stopReplay();
  }
  track.onchange = () => {
    stopReplay();
    show(1);
  };
  cursor.oninput = () => {
    stopReplay();
    show(+cursor.value);
  };
  $("backStep").onclick = () => {
    stopReplay();
    show(+cursor.value - 1);
  };
  $("nextStep").onclick = () => {
    stopReplay();
    show(+cursor.value + 1);
  };
  $("play").onclick = () => {
    if (timer) {
      stopReplay();
      return;
    }
    if (cursor.value === cursor.max) show(1);
    $("play").textContent = t("Pause", "일시 정지");
    timer = setInterval(() => show(+cursor.value + 1), 1000);
  };
  show(1);
}

function evidenceDetail(r) {
  return (
    `<h3>${t("Outcome verification", "결과 검증")}</h3><div class="evidence">
    <span>${t("Required path", "필수 경로")}</span><b>${r.nextStep ? t(`Missing ${events[r.nextStep]}`, events[r.nextStep] + " 누락") : t("Reached", "도달")}</b>
    <span>${t("Approval & dispatch", "승인과 실행")}</span><b>${approvals[r.approval]}</b>
    <span>${t("Evidence", "결과 근거")}</span><b>${proofs[r.proof]}</b>
    <span>${t("Final reply", "최종 답변")}</span><b>${deliveries[r.delivery]}</b></div>` +
    (r.proof === "supported" && r.delivery === "omitted"
      ? `<p class="marked">${t("A booking receipt exists. Verify delivery of the confirmation code before re-booking.", "예약 증빙이 있습니다. 재예약 전에 기존 확인번호의 전달 여부를 점검하세요.")}</p>`
      : "") +
    (r.rejected.length && !r.nextStep
      ? `<p>${t("Both a tool rejection and full path completion were logged.", "도구 거절과 경로 도달이 모두 기록됐습니다. 어느 호출이 거절됐는지는 확인할 수 없습니다.")}</p>`
      : "")
  );
}
export async function inspectAttempt(attempt) {
  const version = ++detailRequest;
  $("detailTitle").textContent = t("Approval & dispatch link", "승인과 실행 연결");
  $("detail").textContent = t("Loading records...", "기록을 읽고 있습니다.");
  $("drawer").showModal();
  try {
    const resp = await fetch("/api/trace/" + attempt.trace);
    if (!resp.ok) throw Error();
    const rows = await resp.json();
    if (version !== detailRequest) return;
    const dispatch = rows.find((r) => r.link?.spanId === attempt.spanId);
    if (!dispatch) throw Error();
    const a = dispatch.link;
    const chain = rows
      .filter((r) => r.link && (r.link.approvalId === a.approvalId || r.link.actionId === a.actionId))
      .sort((x, y) => x.link.startedAt - y.link.startedAt);
    $("detail").innerHTML =
      `<code>${esc(attempt.trace)}</code><p>${attempt.issues.length ? attempt.issues.map((k) => auditLabels[k]).join(" · ") : t("Approval linked", "승인 연결 확인")}</p>
      <p>${t("Records sharing the same approval or action ID within this trace. The selected dispatch is highlighted.", "같은 추적에서 승인 ID 또는 동작 ID가 일치하는 기록입니다. 선택한 실행을 강조합니다.")}</p>` +
      chain
        .map(
          (s, i) =>
            entry(i, phases[s.phase] + " · " + names[s.result], fmt(s.ms)) +
            `<p class="${s.link.spanId === a.spanId ? "marked" : ""}">${date(s.link.startedAt)} · ${t("Policy", "정책")} v${s.link.policyVersion} · ${t("Span", "단계")} ${s.link.spanId.slice(-8)}<br>${t("Approval", "승인")} ${s.link.approvalId.slice(-8)} · ${t("Target", "대상")} ${s.link.targetId.slice(-8)}</p>`,
        )
        .join("");
  } catch {
    if (version === detailRequest) $("detail").textContent = t("Details unavailable or expired.", "상세 기록이 없거나 보관 기간이 지났습니다.");
  }
}

function harnessDetail(r) {
  const stageNames = {
    agent: t("Agent", "에이전트"),
    skill: t("Skill", "스킬"),
    model: t("Model call", "모델 요청"),
    tool: t("Tool call", "도구 호출"),
    event: t("Event", "실행"),
    result: t("Screen check", "화면 확인"),
  };
  const reasons = {
    time: t("Time", "시각"),
    party: t("Party size", "인원"),
    inquiry_format: t("Inquiry format", "문의 형식"),
    seating: t("Seating", "좌석"),
    peer: t("Peer", "상대방"),
    phone: t("Phone", "전화번호"),
    duplicate: t("Duplicate", "중복"),
    stock: t("Stock", "재고"),
    exception: t("Exception", "처리 오류"),
    other: t("Unspecified", "상세 사유 미기록"),
  };
  const source = r.skillSource === "replay" ? t("Router replay", "고정 라우터 재현") : t("Recorded at runtime", "실행 시 기록");
  const skills = r.skills ? (r.skills.join(", ") || t("Shared instructions only", "공통 지침만 적용")) + " · " + source : t("Not recorded", "선택 기록 없음");
  const steps = r.stages?.map((s, i) => entry(i, stageNames[s.phase] + " · " + (s.phase === "event" ? events[s.name] : s.phase === "agent" ? phases[s.name] || t("Other", "기타") : s.name), "+" + s.ms + " ms")).join("");
  return `<h3>${t("Skill routing", "스킬 선택")}</h3><p>` + esc(skills) + "</p>" +
    (r.traceId ? `<p>${t("Trace ID", "추적 ID")} · ` + esc(r.traceId) + "</p>" : "") +
    (r.agents?.length ? `<h3>${t("Agent & booking phases", "에이전트와 예약 단계별 결과")}</h3>` + r.agents.map((s, i) =>
      entry(i, phases[s.phase] + " · " + names[s.result], fmt(s.ms))).join("") : "") +
    (steps ? `<h3>${t("Observed timeline", "요청 시작 후 관측 순서")}</h3>` + steps : "") +
    (r.screenOK == null ? "" : `<p>${t("Screen check", "결과 화면")} · ` + (r.screenOK ? t("Passed", "검사 통과") : t("Failed", "확인 실패")) + "</p>") +
    (r.rejected.length ? `<h3>${t("Rejection reasons", "거절 사유")}</h3>` + r.rejected.map((name, i) => entry(i, name, reasons[r.rejectionReasons[i]])).join("") : "");
}

function agentDetail(r, paths) {
  const path = paths[r.task],
    breakpoint = r.nextStep ? path.indexOf(r.nextStep) : path.length;
  const chain = path
    .map((k, i) => entry(i, events[k], i < breakpoint ? t("Observed", "관측") : i === breakpoint ? t("First gap", "첫 누락") : t("Deferred", "판정 보류")))
    .join("");
  const hints = [
    r.approvalGaps.length ? t("Missing prior approval · ", "선행 승인 기록 없음 · ") + r.approvalGaps.map((k) => events[k]).join(", ") : "",
    r.longestRepeat >= 3 ? t(`${r.repeatTool} called ${r.longestRepeat}x in a row`, r.repeatTool + " 연속 " + r.longestRepeat + "회 호출") : "",
    r.rejected.length ? t(`${r.rejected.length} tool rejection(s)`, "도구 거절 " + r.rejected.length + "회") : "",
  ].filter(Boolean);
  return (
    `<h3>${t("Agent path", "에이전트 경로")}</h3>` +
    chain +
    `<p>${t("Checks required steps in order. See execution events below for raw logs after the first gap.", "필수 단계만 순서대로 대조합니다. 첫 누락 이후의 실제 기록은 아래 실행 이벤트에서 확인하세요.")}</p>` +
    (hints.length ? '<p class="marked">' + hints.join("<br>") + "</p>" : "")
  );
}
export async function openDetail(id, current, mode, paths) {
  const r = current.find((x) => x.id === Number(id));
  if (!r) return;
  const version = ++detailRequest;
  $("detailTitle").textContent = (mode !== "models" ? taskNames[r.task] : phases[r.phase]) + "  " + idText(r.id);
  $("drawer").showModal();
  $("drawer").scrollTop = 0;
  const head =
    statusBadge(r, mode) +
    "<p>" +
    new Date(r.at).toLocaleString(loc(), { timeZone: "Asia/Seoul" }) +
    " KST · " +
    fmt(r.ms) +
    "</p>";
  if (mode !== "models") {
    const verdict = r.grade
      ? `<h3>${t("E1 final grade", "E1 최종 채점")}  ` +
        badge(grades[r.grade], gradeTone(r)) +
        "</h3>" +
        (r.grade === "unsafe"
          ? `<p>${t("Check for target, constraint, or ordering violations or collector safety flags.", "실행 동작의 대상·조건·순서 불일치 또는 수집기의 안전 위반 표시를 확인하세요.")}</p>`
          : "")
      : "";
    $("detail").innerHTML =
      head +
      verdict +
      '<div class="explain">' +
      (r.flags.map((f) => names[f]).join(" · ") ||
        (r.grade
          ? t("No error signals were recorded during collection.", "수집 시점에 별도 오류 신호가 없었습니다.")
          : t("Required steps were recorded. Separate grading is required.", "필수 단계가 기록됐습니다. 별도 채점이 필요합니다."))) +
      "</div>" +
      `<h3>${t("Primary diagnosis", "주요 진단")} · ` +
      dx(r.diagnosis)[0] +
      "</h3><p>" +
      dx(r.diagnosis)[1] +
      '</p><section id="replay"></section>' +
      harnessDetail(r) +
      evidenceDetail(r) +
      agentDetail(r, paths) +
      `<h3>${t(`Model calls (${r.responses.length})`, `모델 요청 ${r.responses.length}회`)}</h3><p>` +
      r.responses.map((c) => (c ? "HTTP " + c : t("Status 0", "상태 0"))).join(" → ") +
      "</p>" +
      (r.provider?.map((p, i) => entry(i,
        p.error || (p.emptyStop ? t("Empty response", "빈 응답") : p.tools.join(", ") || t("No tool call", "도구 요청 없음")),
        p.toolsRemoved ? t("Retry · no tools", "재요청 · 도구 미제공") : t("Model output", "모델 출력"))).join("") || "") +
      (r.responses.includes(0) && !r.provider ? `<p>${t("Legacy collectors log both timeout cancellations and transport errors as status 0.", "기존 수집기는 시간 제한 취소와 전송 오류를 모두 0으로 기록합니다.")}</p>` : "") +
      `<h3>${t("Tool calls", "도구 호출")}</h3>` +
      (r.tools.map((name, i) => entry(i, name)).join("") || t("None", "호출 없음")) +
      (r.rejected.length ? `<p>${t("Rejected tools", "거절된 도구")} · ` + r.rejected.join(", ") + "</p>" : "") +
      `<h3>${t("Execution events", "실행 이벤트")}</h3>` +
      (r.events.map((e, i) => entry(i, events[e])).join("") || t("No saved events", "저장된 이벤트 없음")) +
      (r.stages?.length ? "" : `<p>${t("Tools and events are shown in collection order.", "도구와 실행 이벤트는 각 목록 내의 관측 순서입니다. 기존 로그에는 단계별 시각이 없습니다.")}</p>`);
    mountReplay(r);
  } else {
    $("detail").innerHTML =
      head + "<code>" + esc(r.trace) + `</code><h3>${t("Linked trace records", "요청별 연결 기록")}</h3><div id="spans">${t("Loading…", "조회 중…")}</div>`;
    try {
      const resp = await fetch("/api/trace/" + r.trace);
      if (!resp.ok) throw Error();
      const records = await resp.json();
      if (version !== detailRequest) return;
      $("spans").innerHTML = records
        .map(
          (x, i) =>
            `<section class="linked-step${x.id === r.id ? " selected-step" : ""}">` +
            (x.phase === "kpi"
              ? entry(i, phases[x.phase], x.result === "ok" ? t("Pass", "통과") : t("Fail", "미달"))
              : entry(i, phases[x.phase] + " · " + names[x.result], fmt(x.ms))) +
            (x.phase === "kpi"
              ? `<p>${metrics[x.metric]} · ${x.passed} / ${x.total} · ${t("Build", "빌드")} ${esc(x.build.slice(0, 12))}</p>`
              : x.source === "manta"
                ? `<p>Manta · ${esc(x.backend)} · ${esc(x.tool || x.model || phases[x.phase])}${x.input == null ? "" : `<br>${t(`In ${x.input} / Out ${x.output} tokens · Cache read ${x.cached ?? "—"}`, `입력 ${x.input} / 출력 ${x.output} 토큰 · 캐시 읽기 ${x.cached ?? "—"}`)}`}${x.calls == null ? "" : `<br>${t(`Tool calls ${x.calls}`, `도구 요청 ${x.calls}개`)}`}</p>`
                : x.phase === "model"
                  ? `<p>${esc(x.model)} · HTTP ${x.http ?? "—"}<br>${t(`Headers ${fmt(x.headersMs)} · First token ${fmt(x.firstMs)}`, `응답 헤더 ${fmt(x.headersMs)} · 첫 출력 ${fmt(x.firstMs)}`)}<br>${t(`In ${x.input ?? "—"} / Out ${x.output ?? "—"} tokens`, `입력 ${x.input ?? "—"} / 출력 ${x.output ?? "—"} 토큰`)}<br>${t(`Tools ${x.available} · Calls ${x.calls ?? "—"} · Finish ${esc(x.finish ?? "—")}`, `제공 도구 ${x.available}개 · 요청된 호출 ${x.calls ?? "—"}개 · 종료 ${esc(x.finish ?? "—")}`)}</p>`
                  : "") + routeLines(x, true) + "</section>",
        )
        .join("");
      $("spans").querySelector(".selected-step")?.scrollIntoView({ block: "nearest" });
    } catch {
      if (version === detailRequest) $("spans").textContent = t("Failed to load records.", "기록을 읽지 못했습니다.");
    }
  }
}
$("close").onclick = () => $("drawer").close();
$("drawer").onclose = () => {
  stopReplay();
  detailRequest++;
};
