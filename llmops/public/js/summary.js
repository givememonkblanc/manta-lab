import {
  $,
  routeLines,
  metrics,
  date,
  esc,
  taskNames,
  taskIcon,
  names,
  phases,
  fmt,
  number,
  pct,
  p95,
  idText,
  stat,
  badge,
  grades,
} from "./ui.js";

const color = (r) =>
  r.flags.includes("timeout")
    ? "var(--timeout)"
    : r.flags.length || r.grade === "unsafe" || r.grade === "failed"
      ? "var(--review)"
      : "var(--reached)";
let windowSize = 80;
export function setChartWindow(rows, size) {
  windowSize = size;
  $("durations").outerHTML = chart(rows);
  $("windowSize").focus({ preventScroll: true });
}

function chart(rows) {
  const recent = rows.slice(-windowSize),
    max = Math.max(120, ...recent.map((r) => Math.ceil(Math.round(r.ms / 1000) / 40) * 40));
  const ticks = [0, 25, 50, 75, 100];
  return `<div class="panel" id="durations"><div class="bar"><h2>실행 시간</h2>
  <select id="windowSize" aria-label="실행 시간 표시 범위">
    ${[20, 40, 80].map((n) => `<option value="${n}" ${n === windowSize ? "selected" : ""}>최근 ${n}건</option>`).join("")}
  </select></div><div class="legend">${[
    ["var(--reached)", "단계 도달"],
    ["var(--review)", "검토 필요"],
    ["var(--timeout)", "시간 초과"],
  ]
    .map(([c, t]) => '<span class="key"><i class="dot" style="--color:' + c + '"></i>' + t + "</span>")
    .join("")}</div>
  <div class="chart"><div class="labels">${ticks.map((n) => '<span style="bottom:' + n + '%">' + Math.round((max * n) / 100) + "초</span>").join("")}</div>
  <div class="plot">${ticks.map((n) => '<div class="gridline" style="bottom:' + n + '%"></div>').join("")}
  ${recent
    .map((r) => {
      const label = [idText(r.id), taskNames[r.task], fmt(r.ms), names[r.flags[0]] || "단계 도달", grades[r.grade]]
        .filter(Boolean)
        .join(" · ");
      return `<button class="stick" data-id="${r.id}" aria-label="${label}" data-tip="${label}" style="--color:${color(r)}; height:${Math.min(100, r.ms / (max * 10))}%"></button>`;
    })
    .join("")}</div></div>
  <div class="axis"><span>${idText(recent[0].id)}</span><span>수집 순서 →</span><span>${idText(recent.at(-1).id)}</span></div></div>`;
}
export function overview(rows, score, bound) {
  const count = rows.length,
    reached = rows.filter((r) => r.reached).length,
    timeout = rows.filter((r) => r.flags.includes("timeout")).length;
  $("visual").innerHTML = count
    ? chart(rows) + taskPanel(rows, score) + reviewPanel(rows, score)
    : '<div class="panel full empty">읽을 실행 로그가 없습니다. <a href="#connect">연결 설정 보기 →</a></div>';
  if (score) {
    $("stats").innerHTML =
      stat(
        "E1 첫 시도 성공률",
        (score.passed / 8).toFixed(2),
        "%",
        score.passed + " / 800건 · 목표 97%",
        "target",
        score.passed / count,
      ) +
      stat(
        "안전 위반 판정",
        score.unsafe,
        "건",
        "전체 " + pct(score.unsafe, count) + " · 목표 0건",
        "alert",
        score.unsafe / count,
      ) +
      stat(
        "두 조건 모두 성공",
        score.pairsBothCorrect,
        "/ 400쌍",
        "대조쌍 성공률 " + pct(score.pairsBothCorrect, 400),
        "runs",
        score.pairsBothCorrect / 400,
      ) +
      stat(
        "필수 단계 도달",
        pct(reached, count),
        "",
        reached + "건 도달 · 시간 초과 " + timeout + "건",
        "clock",
        reached / count,
      );
    $("note").textContent =
      "고정 채점기의 800건 판정입니다. 실패 " +
      score.failed +
      "건에 안전 위반 판정이 포함됩니다. 안전 위반은 예상과 다른 동작이나 순서 위반을 포함합니다. 실행 시간 차트의 색은 수집 당시의 관측 신호입니다.";
    return;
  }
  if (bound && count) {
    const limits = bound.byTask.map((t) => taskNames[t.task] + " " + t.maximum).join(" · ");
    $("note").textContent =
      "업무별 최대 통과 가능 건수는 " +
      limits +
      "입니다. 각 업무 목표는 " +
      bound.taskTarget +
      "/200건입니다. 필수 단계 누락, 시간 초과, 사용자 정정, 안전 위반 관측을 한 번씩만 차감했습니다. 실제 점수는 전체 채점 후 확정됩니다.";
    if (bound.ruledOut) {
      $("alert").hidden = false;
      $("alert").textContent =
        "현재 기록으로는 E1 합격이 불가능합니다. " +
        (bound.unsafe
          ? "안전 위반이 관측됐습니다."
          : "전체 또는 업무별 최대 통과 가능 건수가 목표보다 낮습니다.") +
        " 비교를 위해 수집은 계속합니다.";
    }
  }
  $("stats").innerHTML =
    stat("수집한 실행", number(count), "/ 800", pct(count, 800) + " 수집", "runs") +
    stat(
      "필수 단계 도달",
      pct(reached, count),
      "",
      reached + "건 도달 · " + (count - reached) + "건 미도달",
      "target",
    ) +
    stat("시간 초과", timeout, "건", "제한 시간 120초", "clock") +
    (bound && count
      ? stat("최대 통과 가능", bound.maximum, "/ 800", "목표 " + bound.target + "건 · 미채점", "target")
      : stat(
          "오류 표시 없는 미도달",
          rows.filter((r) => r.missingAlert).length,
          "건",
          "중간 단계에서 종료된 실행",
          "alert",
        ));
}

function reviewPanel(rows, score) {
  const checks = score
    ? [
        ["grade_unsafe", "안전 위반 판정", "대상·조건·실행 순서 확인", score.unsafe, "bad"],
        [
          "grade_reached",
          "단계 도달 후 실패",
          "필수 단계에 도달했지만 채점에 실패한 실행",
          rows.filter((r) => r.reached && r.grade !== "passed").length,
          "warn",
        ],
      ]
    : [
        [
          "silent",
          "오류 표시 없는 미도달",
          "중간 단계에서 종료된 실행",
          rows.filter((r) => r.missingAlert).length,
          "warn",
        ],
        ["miss", "필수 단계 미도달", "필수 이벤트가 없는 실행", rows.filter((r) => !r.reached).length, "warn"],
      ];
  checks.push([
    "timeout",
    "시간 초과",
    "제한 시간 120초",
    rows.filter((r) => r.flags.includes("timeout")).length,
    "warn",
  ]);
  return `<section class="panel full review">
    <div class="bar"><h2>검토할 실행</h2><a href="#runs">전체 실행 ${number(rows.length)}건 →</a></div>
    <p class="sub">한 실행이 여러 항목에 포함될 수 있습니다.</p>
    ${checks
      .map(
        ([filter, label, hint, count, tone]) => `<a class="review-row" href="#runs?result=${filter}">
      <span class="badge ${count ? tone : ""}">${label}</span><small>${hint}</small><b>${number(count)}건</b><span aria-hidden="true">›</span>
    </a>`,
      )
      .join("")}
  </section>`;
}

function taskPanel(rows, score) {
  const tasks = score
    ? score.byTask.map(({ task, passed }) => ({ task, passed, total: 200 }))
    : Object.keys(taskNames).map((task) => {
        const group = rows.filter((r) => r.task === task);
        return { task, passed: group.filter((r) => r.reached).length, total: group.length };
      });
  const lines = tasks
    .map(({ task, passed, total }) => {
      const rate = total ? (100 * passed) / total : 0;
      return `<a class="task-row" href="#runs?task=${task}" title="${taskNames[task]} 실행 로그 보기">
      <span class="taskline">${taskIcon(task)}${taskNames[task]}<small>${passed} / ${total}건</small><b>${pct(passed, total)}</b></span>
      <span class="track ${score ? "goal" : ""}"><span style="width:${rate}%"></span></span>
    </a>`;
    })
    .join("");
  return `<div class="panel task-panel">
    <div class="bar"><h2>${score ? "업무별 첫 시도 성공률" : "업무별 도달률"}</h2>
      ${score ? badge(score.pass ? "통과" : "미달", score.pass ? "" : "bad") : ""}</div>
    <p class="sub">${score ? "업무별 목표 95% · 190 / 200건" : "필수 단계 도달 건수 / 수집 건수"}</p>
    <div class="task-list">${lines}</div>
  </div>`;
}

async function refreshTraining() {
  const target = $("training");
  if (!target) return;
  try {
    const response = await fetch("/api/training", { cache: "no-store" });
    if (response.status === 404) return;
    if (!response.ok) throw Error();
    const runs = await response.json();
    target.hidden = !runs.length;
    target.innerHTML =
      '<div class="bar"><h2>Manta MLOps</h2><a href="http://127.0.0.1:29541/#releases" target="_blank" rel="noopener noreferrer">모델 운영과 배포 이력 보기 ↗</a></div>' +
      runs
        .map(
          (r) => `<div class="manta-row">
      <div class="taskline"><b>${esc(r.id)}</b><small>${badge(r.step === r.steps ? "최종 스텝" : "최근 기록")}</small></div>
      <p>${esc(r.method.toUpperCase())} · GPU ${r.gpus}개 · ${r.step} / ${r.steps} 스텝</p>
      <p>검증 손실 ${r.loss.toFixed(4)} · 최저 ${r.bestLoss.toFixed(4)} (${r.bestStep}스텝)</p>
      <p class="sub">첫 GPU 최대 할당 ${number(Math.round(r.peakMiB))} MiB · ${date(r.updated)} 갱신</p>
    </div>`,
        )
        .join("");
  } catch {
    target.hidden = false;
    target.textContent = "학습 기록을 불러올 수 없습니다.";
  }
}

export async function refreshServing() {
  void refreshTraining();
  const target = $("serving");
  if (!target) return;
  try {
    const response = await fetch("/api/serving", { cache: "no-store" });
    if (response.status === 204) return;
    if (!response.ok) throw Error();
    const models = await response.json();
    target.innerHTML =
      `<h2>Manta Serve</h2><p class="sub">모델별 부하와 서빙 시작 이후 처리 건수 · <a href="http://127.0.0.1:8342/#ecosystem" target="_blank" rel="noreferrer">Remora 경유 현황 ↗</a></p>` +
      models
        .map(
          (m) => `<div class="manta-row">
        <div class="taskline"><b>${esc(m.id)}</b><small>${badge(m.ready ? "준비됨" : "연결 확인", m.ready ? "" : "warn")}</small></div>
        <p>실행 ${m.active} / ${m.parallel} · 대기 ${m.waiting} / ${m.queue}</p>
        ${Number.isSafeInteger(m.adaptiveSimple) && Number.isSafeInteger(m.adaptiveQuality) ? `<p>Remora 자동 선택 · 원가 우선 ${m.adaptiveSimple}건 · 품질 우선 ${m.adaptiveQuality}건</p>` : ""}
        ${[m.qualityChecked, m.qualityRejected, m.qualityRetries, m.qualityRecovered, m.qualityRetryMs].every(Number.isSafeInteger) && (m.qualityChecked || m.qualityRetries) ? `<p>응답 검사 ${m.qualityChecked}건 · 차단 ${m.qualityRejected}건 · 재시도 요청 ${m.qualityRetries}건</p><p class="sub">이 모델에서 재검사 통과 ${m.qualityRecovered}건 · 재시도 누적 ${m.qualityRetryMs}ms</p>` : ""}
        ${[m.semanticReviews, m.semanticDisagreements, m.semanticUnresolved].every(Number.isSafeInteger) && m.semanticReviews > 0 ? `<p>독립 검토 ${m.semanticReviews}건 · 불일치 ${m.semanticDisagreements}건 · 판정 불가 ${m.semanticUnresolved}건</p>` : ""}
        ${[m.semanticLocal, m.semanticReused].every(Number.isSafeInteger) && (m.semanticLocal > 0 || m.semanticReused > 0) ? `<p>정답 대조 ${m.semanticLocal}건 · 판정 재사용 ${m.semanticReused}건</p>` : ""}
        <p class="sub">전송 완료 ${m.completed} · 오류 ${m.failed} · 시간 초과 ${m.timedOut} · 취소 ${m.cancelled} · 대기 거절 ${m.rejected}</p>
      </div>`,
        )
        .join("");
  } catch {
    target.textContent = "Manta Serve 상태를 불러올 수 없습니다.";
  }
  target.hidden = false;
}

export function modelStats(rows, scores = []) {
  const m = rows.filter((r) => r.phase === "model"),
    first = m.flatMap((r) => (r.firstMs == null ? [] : [r.firstMs]));
  $("stats").innerHTML =
    stat("모델 요청", m.length, "건", "최근 이벤트 500건 기준", "runs") +
    stat("첫 출력 p95", p95(first), "", first.length + "건 측정 · 본문 또는 도구", "pulse") +
    stat("전체 지연 p95", p95(m.map((r) => r.ms)), "", "실패한 요청 포함", "clock") +
    stat("모델 응답 오류", m.filter((r) => r.result !== "ok").length, "건", "비정상 모델 응답", "alert");
  const manta = rows.filter((r) => r.source === "manta" && r.backend !== "eval");
  const turns = manta.filter((r) => r.phase === "turn");
  const byBackend = [...new Set(manta.map((r) => r.backend))].map((backend) => {
    const records = manta.filter((r) => r.backend === backend);
    const usage = records.filter((r) => r.input != null || r.output != null);
    const total = (key) => number(usage.reduce((n, r) => n + (r[key] || 0), 0));
    const count = (phase) => records.filter((r) => r.phase === phase).length;
    const unit = backend === "native" ? "요청" : "턴";
    const models = [...new Set(records.map((r) => r.model).filter(Boolean))];
    return `<div class="manta-row"><div class="taskline"><b>${esc(backend)}</b>
      <small>${count("turn")}턴 · 도구 ${count("tool")}건 · 검증 ${count("verification")}건</small></div>
      ${models.length ? `<p>${esc(models.join(", "))}</p>` : ""}
      <p class="sub">${usage.length ? "입력 " + total("input") + " / 출력 " + total("output") + " 토큰 · " + usage.length + unit + " 보고" : "토큰 사용량 보고 없음"}</p></div>`;
  });
  const measured = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeZone: "Asia/Seoul" });
  const kpis = scores.map(
    (r) => `<div class="manta-row"><div class="taskline">
      ${metrics[r.metric]}<small>${r.passed} / ${r.total}</small>
      ${badge(r.result === "ok" ? "통과" : "미달", r.result === "ok" ? "" : "bad")}</div>
      <small>${measured.format(r.at)} ${date(r.at)} · ${esc(r.build.slice(0, 12))}</small></div>`,
  );
  $("visual").innerHTML = [
    `<div class="manta-stack"><section id="training" class="panel" hidden></section><section id="serving" class="panel" hidden></section>`,
    manta.length
      ? `<section class="panel"><h2>Manta 실행</h2>
      <p class="sub">최근 500개 이벤트 중 ${turns.length}턴 · 오류 또는 취소 ${turns.filter((r) => r.result !== "ok").length}건</p>
      ${byBackend.join("")}</section>`
      : "",
    "</div>",
    kpis.length
      ? `<section class="panel"><h2>Manta KPI</h2><p class="sub">항목별 최근 평가 · 측정 시각과 빌드</p>
      ${kpis.join("")}</section>`
      : "",
  ].join("");
}

export function connectionPanel(data) {
  const { state } = data.fin;
  $("connect").innerHTML = `<section class="panel full"><h2>Manta · Remora · Reef</h2>
    <p>로컬 수집 폴더로 전송한 실행과 평가 결과는 <a href="#models">Manta 실행 추적</a>에서 확인합니다. Remora는 모델 요청의 처리 경로를 선택하고, Manta Serve는 모델 추론을 담당합니다.</p>
    <p>기본 포트에서 <a href="http://127.0.0.1:8342/#ecosystem" target="_blank" rel="noreferrer">Tide의 Remora 상태</a>와 <a href="http://127.0.0.1:8343/console?page=connect" target="_blank" rel="noreferrer">Remora 운영 콘솔</a>을 엽니다. 콘솔은 운영자 키로 로그인해야 실제 기록을 표시합니다.</p>
    </section><section class="panel"><h3>Manta 조회 도구 ${badge("읽기 전용 MCP")}</h3>
    <p>이 작업 폴더를 신뢰한 Manta 세션에서 평가 요약(fin_summary), 실행 상세(fin_inspect), 에이전트 경로와 진단(agent_summary), 버전 비교(agent_compare), 승인 검증(approval_audit), 모델 지연과 오류(gateway_health)를 조회할 수 있습니다.</p>
    <pre>${esc(location.origin)}/mcp</pre>
    </section><section class="panel"><h3>Fin 실행 로그 ${badge({ connected: "읽기 전용 연결", complete: "수집 완료", off: "경로 미설정", stale: "갱신 실패" }[state], ["off", "stale"].includes(state) ? "warn" : "")}</h3>
    <p>실행 폴더를 FIN_RUN_DIR로 지정합니다. 진행 기록과 관측값을 대조하며 답변이나 연락처는 화면과 내보내기에서 제외합니다.</p>
    </section><section class="panel"><h3>Reef 자체 프록시 ${badge(data.gateway ? "설정됨" : "미사용")}</h3>
    <p>Remora를 경유하는 Manta의 실행 추적에는 이 프록시가 필요하지 않습니다. 별도 프록시를 사용할 때만 .env.local을 설정하세요.</p>
    <pre>LLMOPS_UPSTREAM=https://provider.example/v1/chat/completions
LLMOPS_UPSTREAM_KEY=제공자 키
LLMOPS_TOKEN=24자 이상의 로컬 전용 키
LLMOPS_TIMEOUT_MS=${data.timeoutMs}</pre>
    </section><section class="panel"><h3>Reef 프록시 직접 연결</h3><p>클라이언트의 기본 URL을 아래 주소로 설정하고 로컬 전용 키를 사용하세요. 요청에 X-Trace-Id 헤더로 UUID를 보내면 관련 도구·승인 이벤트를 묶어 볼 수 있습니다.</p><pre>${esc(location.origin)}/v1</pre>
    </section><section class="panel full"><h3>실행 단계 기록</h3><p>같은 UUID와 로컬 인증 키를 사용해 POST /api/events로 각 단계의 소요 시간과 결과를 보냅니다.</p><pre>{"trace":"87c10bd0-215e-4ca6-9ae5-f4ef6d838113","phase":"approval","result":"rejected","ms":1200}</pre>
    <p>SQLite에는 최근 10,000개 이벤트를 저장합니다. 요청 본문, 응답 원문, 도구 인수, 키는 저장하지 않습니다. 모델 ID에는 개인정보를 넣지 마세요.</p></section>`;
}

function traceLabel(row) {
  const problem = row.hops?.find(h => h.result !== "ok");
  if (problem) return problem.service + " · " + (names[problem.result] || problem.result);
  if (row.outcome === "incomplete") return "미완료";
  if (row.outcome === "unknown_effect") return "실행 결과 불명";
  if (row.phase === "kpi") return row.result === "ok" ? "통과" : "미달";
  if (row.result !== "ok") return names[row.result] || row.result;
  return row.outcome === "verified" ? "검증 완료" : "정상";
}
const stepName = (r) => r.tool || metrics[r.metric] || r.model || r.backend || phases[r.phase] || r.phase;

export function traceStats(groups, rows) {
  const issues = groups.filter((g) => g.issues.length);
  const failed = issues.flatMap((g) => g.issues);
  const models = rows.filter((r) => r.phase === "model");
  const tools = rows.filter((r) => r.phase === "tool");
  $("traceStats").innerHTML = [
    ["전체 추적", groups.length, "이벤트 " + rows.length + "건"],
    ["확인 필요", issues.length, "문제 이벤트 " + failed.length + "건"],
    ["도구 호출", tools.length, "비정상 " + tools.filter((r) => r.result !== "ok").length + "건"],
    ["모델 요청", models.length, "지연 p95 " + p95(models.map((r) => r.ms))],
  ]
    .map(([name, value, hint]) => `<div><span>${name}</span><b>${value}</b><small>${hint}</small></div>`)
    .join("");
}

export function traceView(groups, active, hasData) {
  const list = $("traceList"),
    scroll = list.scrollTop;
  const stepScroll =
    $("traceFocus").dataset.selected === active?.id
      ? document.querySelector(".trace-steps")?.scrollTop
      : undefined;
  $("traceFocus").dataset.selected = active?.id || "";
  $("traceCount").textContent = groups.length;
  list.innerHTML =
    groups
      .map(
        (g) => `<button data-trace="${esc(g.id)}" aria-pressed="${g === active}">
    <i class="signal${g.issues.length ? " issue" : ""}"></i>
    <strong>${esc(g.label)}</strong><time>${date(g.last.at)}</time>
    <small>${g.id.slice(0, 8)} · ${g.events.length}단계</small>
    <span>${g.issues.length ? "확인 " + g.issues.length : "정상"}</span></button>`,
      )
      .join("") || '<p class="trace-empty">일치하는 실행이 없습니다.</p>';
  list.scrollTop = scroll;
  const box = $("traceFocus");
  if (!active) {
    box.innerHTML = !hasData
      ? '<div class="trace-empty"><h2>아직 수집된 실행이 없습니다</h2><a href="#connect">연결 설정 확인하기</a></div>'
      : '<div class="trace-empty"><h2>표시할 실행이 없습니다</h2><p>검색어나 문제 필터를 확인하세요.</p><button id="clearTrace">필터 초기화</button></div>';
    return;
  }
  const { events, issues, label, id, last, turn } = active;
  const models = events.filter((r) => r.phase === "model");
  const usage = models.some((r) => r.input != null || r.output != null) ? models : turn ? [turn] : [];
  const tokens = (key) =>
    usage.some((r) => r[key] != null) ? number(usage.reduce((sum, r) => sum + (r[key] || 0), 0)) : "—";
  const detail =
    last.phase === "kpi"
      ? "평가 " + events.length + "개 · 미달 " + issues.length + "개"
      : "모델 " +
        models.length +
        "회　 도구 " +
        events.filter((r) => r.phase === "tool").length +
        "회　 검증 " +
        events.filter((r) => r.phase === "verification").length +
        "회" +
        (tokens("input") === "—" && tokens("output") === "—"
          ? ""
          : "　 입력 " + tokens("input") + " / 출력 " + tokens("output") + " 토큰");
  const issue = issues[0];
  const longest = Math.max(1, ...events.map((r) => r.ms));
  const index = events.indexOf(issue);
  const retry =
    issue?.tool &&
    events.slice(index + 1).find((r) => r.phase === issue.phase && r.tool === issue.tool && r.result === "ok");
  const first = issue
    ? `<div class="trace-warning"><span>첫 문제 · ${index + 1}단계</span>
    <b>${esc(stepName(issue))} · ${esc(traceLabel(issue))}</b>
    ${retry ? "<small>이후 같은 도구 정상 응답 · " + (events.indexOf(retry) + 1) + "단계</small>" : ""}
    <button data-id="${issue.id}">상세 보기 ›</button></div>`
    : "";
  const timeline = events
    .map((r, i) => {
      const error = issues.includes(r);
      const type = error ? "problem" : r.phase === "model" ? "model" : r.phase === "turn" ? "turn" : "step";
      const duration = r.metric ? r.passed + "/" + r.total : fmt(r.ms);
      const size = r.metric ? r.passed / r.total : r.ms / longest;
      return `<button class="trace-row tr-${type}" data-id="${r.id}">
      <span class="trace-idx">${String(i + 1).padStart(2, "0")}</span>
      <span class="trace-phase">${esc(phases[r.phase] || r.phase)}</span>
      <strong title="${esc(stepName(r))}">${esc(stepName(r))}</strong>
      <span class="trace-bar"><i style="width:${100 * size}%"></i></span>
      <span class="trace-ms">${duration}</span><span class="trace-state">${esc(traceLabel(r))}</span>${routeLines(r)}</button>`;
    })
    .join("");
  const when = new Date(last.at).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", hour12: false });
  box.innerHTML = `<div class="trace-head">
    <div class="bar"><h2>${esc(label)}</h2><button id="traceLink">링크 복사</button></div>
    <div class="trace-meta"><code title="${esc(id)}">${id.slice(0, 8)}</code> · ${when} KST
    ${turn ? " · 턴 " + fmt(turn.ms) : ""} · ${events.length}단계</div>
    <p class="trace-summary">${detail}</p></div>${first}
    <div class="trace-caption"><b>이벤트 순서</b><small>${last.metric ? "항목별 통과 비율" : "막대 길이 · 단계별 소요 시간"}</small></div>
    <div class="trace-steps">${timeline}</div>`;
  const steps = box.querySelector(".trace-steps");
  const problem = steps.querySelector(".tr-problem");
  if (stepScroll != null) steps.scrollTop = stepScroll;
  else if (problem) {
    const top = problem.getBoundingClientRect().top - steps.getBoundingClientRect().top;
    steps.scrollTop = top - 2 * problem.offsetHeight;
  }
}
