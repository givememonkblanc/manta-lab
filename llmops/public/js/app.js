import { $, t, getLang, setLang, esc, fmt, taskNames, phases, names, date, option } from "./ui.js";
import {
  traceStats,
  traceView,
  overview,
  setChartWindow,
  modelStats,
  refreshServing,
  connectionPanel,
} from "./summary.js";
import { agentOverview, comparePanel } from "./agents.js";
import { auditPanel, runSimulation, showSimulation } from "./outcomes.js";
import { inspectAttempt, openDetail } from "./detail.js";
import { traceGroups, traceSelection, renderTable, downloadCsv } from "./records.js";

const STATIC_I18N = {
  navModels: ["Manta Traces", "Manta 실행 추적"],
  grpFin: ["Fin Tracing", "Fin 실행 추적"],
  navFin: ["Fin Overview", "Fin 개요"],
  navRuns: ["Run History", "실행 기록"],
  navAudit: ["Approval Audit", "승인 이력"],
  grpDiag: ["Diagnostics", "진단"],
  navCauses: ["Failure Diagnosis", "실패 진단"],
  navAgents: ["Execution Paths", "실행 경로"],
  grpOutcomes: ["Fin Outcomes", "Fin 실행 결과"],
  navOutcomes: ["Outcome Checks", "결과 검증"],
  navCompare: ["Compare Runs", "실행 버전 비교"],
  navSimulate: ["Simulation", "모의 검증"],
  grpSettings: ["Settings", "설정"],
  navConnect: ["Connections", "연결 설정"],
  localEnv: ["Local", "로컬 환경"],
  readonly: ["Read-only", "읽기 전용"],
  exportCsv: ["Export CSV", "CSV 저장"],
  e1Build: ["E1 Build", "E1 빌드"],
  tabTraces: ["Trace Explorer", "실행 분석"],
  tabEvents: ["All Events", "전체 이벤트"],
  tabMonitor: ["Models · Training · KPI", "모델 · 학습 · KPI"],
  traceListTitle: ["Traces", "실행 목록"],
  issuesOnly: ["Issues only", "문제만"],
  agentScopeHint: ["Inspect required steps and tool usage by task type.", "업무별로 필수 단계와 도구 사용을 확인합니다."],
  prev: ["Prev", "이전"],
  next: ["Next", "다음"],
};

function applyStaticLang() {
  const cur = getLang();
  document.documentElement.lang = cur;
  for (const el of document.querySelectorAll("[data-i18n]")) {
    const pair = STATIC_I18N[el.dataset.i18n];
    if (pair) el.textContent = t(pair[0], pair[1]);
  }
  $("traceQuery").placeholder = t("Model, tool, or trace ID", "모델, 도구, 추적 ID");
  $("runSearch").placeholder = t("Search run ID", "실행 ID 검색");
  for (const s of document.querySelectorAll("#langToggle [data-l]")) {
    s.classList.toggle("active", s.dataset.l === cur);
  }
  $("langToggle").title = cur === "en" ? "한국어로 전환" : "Switch to English";
}

const runId = new URLSearchParams(location.search).get("run") || "current";
$("runChoice").onchange = () => {
  const url = new URL(location.href);
  url.searchParams.set("run", $("runChoice").value);
  url.hash = url.hash.split("?")[0];
  location.assign(url);
};
let data,
  view,
  page = 0,
  filtered = [],
  current = [],
  request = 0,
  etag;
const pages = new Map([...$("nav").querySelectorAll("a")].map((link) => [link.hash.slice(1), link]));
let agentMode;
const agents = () => Boolean(agentMode);
const fin = () => view === "fin" || view === "runs" || agents();
const mode = () => agentMode || (view === "runs" ? "fin" : view);
let groups = [],
  selected = "";
// Gateway-only clients and older traces may have no Manta event among the latest 500 rows.
async function showRouteOnly(id) {
  const box = $("traceFocus");
  try {
    const response = await fetch("/api/trace/" + id + "/route");
    if (!response.ok) return;
    const hops = await response.json();
    if (!hops.length || view !== "models" || selected || $("traceQuery").value.trim() !== id ||
        $("issuesOnly").ariaPressed === "true") return;
    box.innerHTML = `<div class="trace-head"><h2>${t("Model route history", "모델 경로 기록")}</h2><code>${esc(id)}</code>
      <p>${t("Request not in the current trace list. Showing retained service hops.", "현재 실행 목록에 없는 요청입니다. 보관된 서비스 기록을 표시합니다.")}</p></div>
      <div class="trace-steps">${hops.map(h=>`<section class="linked-step"><p>${date(h.at)} · <b>${esc(h.service)}</b> · ${esc(h.model)}</p>
      <p>HTTP ${h.http} · ${esc(names[h.result] || h.result)} · ${fmt(h.ms)} · ${t("Request", "요청")} ${esc(h.requestId.slice(0,8))}</p></section>`).join("")}</div>`;
  } catch { /* Keep the empty search state when no service history is available. */ }
}
function showTrace() {
  const { matched, active } = traceSelection(
    groups,
    $("traceQuery").value,
    $("issuesOnly").ariaPressed === "true",
    selected,
  );
  selected = active?.id || "";
  traceView(matched, active, groups.length > 0);
  const term = $("traceQuery").value.trim();
  if (!active && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(term)) void showRouteOnly(term);
  filtered = active?.events || [];
  $("download").disabled = !filtered.length;
}
function table() {
  ({ page, filtered } = renderTable(current, mode(), page, !!data.fin.score));
}
function showRecord(id) {
  openDetail(id, current, mode(), data.agents.paths);
}
function render(reset = false) {
  const [route, query] = location.hash.slice(1).split("?");
  view = pages.has(route) ? route : new URLSearchParams(location.search).has("run") ? "fin" : "models";
  const active = pages.get(view);
  agentMode = active.dataset.mode;
  const config = view === "connect";
  const params = new URLSearchParams(query);
  const tab = ["monitor", "events"].includes(params.get("tab")) ? params.get("tab") : "traces";
  const model = view === "models";
  const desk = model && tab === "traces";
  $("modelTabs").hidden = !model;
  $("traceDesk").hidden = !desk;
  $("download").title = desk ? t("Export displayed events for selected trace", "선택한 실행의 표시된 이벤트 저장") : t("Export CSV", "CSV 저장");
  for (const [i, link] of Array.from($("modelTabs").children).entries()) {
    if (["traces", "events", "monitor"][i] === tab) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  const showTable = view === "runs" || (model && tab === "events") || (agents() && view !== "compare");
  for (const link of pages.values()) {
    if (link === active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  $("agentScope").hidden = !agents() || view === "compare";
  $("visual").classList.toggle("agent-panels", agents() || view === "audit" || view === "simulate");
  $("result").setAttribute("aria-label", agents() ? t("Filter by signal", "신호 필터") : t("Filter by status", "상태 필터"));
  $("task").setAttribute("aria-label", agents() ? t("Filter by tool", "도구 필터") : fin() ? t("Filter by task", "업무 필터") : t("Filter by phase", "단계 필터"));
  $("title").textContent = active.textContent.trim();
  document.title = "Reef · " + $("title").textContent;
  $("source").textContent = fin()
    ? t("Fin  /  E1 Evaluation", "Fin  /  E1 평가")
    : {
        audit: t("Fin  /  Received Events", "Fin  /  수신 이벤트"),
        simulate: t("Reef  /  Synthetic Data", "Reef  /  가상 데이터"),
        models: t("Reef  /  Manta · Gateway", "Reef  /  Manta · 게이트웨이"),
        connect: t("Reef  /  Local", "Reef  /  로컬 환경"),
      }[view];
  $("readonly").hidden = !fin();
  $("actions").hidden = $("note").hidden = config;
  $("download").hidden = !desk && !showTable && view !== "compare" && view !== "fin";
  $("stats").hidden = desk || config || view === "runs" || view === "simulate";
  $("visual").hidden = (model && tab !== "monitor") || config || view === "runs";
  $("log").hidden = !showTable;
  $("logTitle").textContent = agents() ? t("Matching runs", "관련 실행") : view === "models" ? t("Received events", "수신 이벤트") : t("All runs", "전체 실행");
  $("runSearch").hidden = view !== "runs";
  $("connect").hidden = !config;
  $("alert").hidden = true;
  const { state, rows } = data.fin;
  $("runScope").hidden = !fin() || !data.run;
  if (fin() && data.run) {
    const RUN_LABELS = {
      current: ["Latest harness", "최신 하네스"],
      baseline: ["Comparison build", "비교 빌드"],
      skills: ["Skills build", "스킬 적용 빌드"],
      previous: ["Previous safety build", "이전 안전성 빌드"],
      archive: ["Initial evaluation", "최초 평가"],
    };
    const picker = $("runChoice");
    const chosen = picker.options.length ? picker.value : data.run.id;
    picker.replaceChildren(
      ...data.run.choices.map((item) => {
        const pair = RUN_LABELS[item.id];
        return new Option(pair ? t(pair[0], pair[1]) : item.label, item.id);
      }),
    );
    picker.value = chosen;
    const last = rows.at(-1);
    $("runProgress").textContent =
      rows.length +
      t(" / 800", " / 800건") +
      (last ? t(" · Latest " + date(last.at) + " KST", " · 최근 기록 " + date(last.at) + " KST") : "") +
      (data.fin.score ? t(" · Graded", " · 채점 완료") : t(" · Unscored", " · 미채점"));
  }
  if (config) return connectionPanel(data);
  if (fin() && data.fin.scoreInvalid) {
    $("alert").hidden = false;
    $("alert").textContent = t("Scorecard did not match run logs; showing observations only.", "채점표와 실행 기록을 대조할 수 없어 관측값만 표시합니다.");
  }
  if (fin() && ["stale", "off"].includes(state)) {
    $("alert").hidden = false;
    $("alert").textContent =
      state === "stale"
        ? t("Source file unreachable; keeping last loaded records.", "원본 파일을 확인할 수 없어 마지막으로 읽은 기록을 유지합니다.")
        : t("FIN_RUN_DIR is not configured.", "Fin 실행 폴더가 설정되지 않았습니다.");
  }
  $("asof").textContent = t(`Updated ${date(Date.now())} KST`, date(Date.now()) + " KST 갱신");
  $("note").textContent = agents()
    ? t(
        "Runs calling the same tool 3+ times in a row or lacking prior approval before confirm/dial are flagged for review.",
        "같은 도구를 3회 이상 연속 호출한 실행과 약속 확정·발신 전에 승인 기록이 없는 실행은 검토 대상입니다. 반복 오류나 무단 실행 여부는 추가 확인이 필요합니다.",
      )
    : fin()
      ? t(
          "Reach rate reflects required events observed. Accuracy, safety, and deadlines are graded separately. Reloads every 15s.",
          "도달률은 필수 이벤트 발생 비율입니다. 정답 일치, 안전성, 제한 시간 준수는 별도 채점합니다. 15초마다 원본 기록을 다시 읽습니다.",
        )
      : t(
          "Shows the latest 500 events. Streaming measures first text/tool token; plain JSON measures full response.",
          "기록은 최근 500개까지 표시합니다. 스트리밍은 첫 본문 또는 도구 출력, 일반 JSON은 응답 수신 완료 시점을 측정합니다.",
        );
  if (desk) {
    $("note").textContent = t(
      "Groups the latest 500 events by trace ID. Issues include failures, blocks, cancellations, and KPI misses. Click a step to inspect linked records.",
      "최근 500개 이벤트를 추적 ID로 묶었습니다. 확인 필요에는 실패, 차단, 취소, 평가 미달 등이 포함됩니다. 단계를 선택하면 보관 중인 연결 기록을 볼 수 있습니다.",
    );
    if (reset) {
      selected = params.get("trace") || "";
      $("issuesOnly").ariaPressed = "false";
      $("traceQuery").value = /^[a-f0-9-]{36}$/i.test(selected) ? selected : "";
      $("traceList").scrollTop = 0;
    }
    current = data.spans;
    groups = traceGroups(current);
    traceStats(groups, current);
    showTrace();
    return;
  }
  if (view === "audit") return auditPanel(data.audit);
  if (view === "simulate") return showSimulation();
  current = fin() ? rows.slice().reverse() : data.spans;
  if (view === "fin") {
    filtered = current;
    $("download").disabled = !current.length;
    return overview(rows, data.fin.score, data.fin.bound);
  }
  if (view === "compare") return comparePanel(data.comparison, data.run);
  if (reset && agents()) {
    page = 0;
    $("scope").innerHTML =
      option("", t("All tasks", "전체 업무")) +
      Object.entries(taskNames)
        .map(([k, v]) => option(k, v))
        .join("");
    $("task").value = $("result").value = "";
  } else if (reset) {
    page = 0;
    $("task").innerHTML =
      option("", fin() ? t("All tasks", "전체 업무") : t("All phases", "전체 단계")) +
      Object.entries(fin() ? taskNames : phases)
        .map(([k, v]) => option(k, v))
        .join("");
    const keys = fin()
      ? [
          "review",
          "miss",
          "silent",
          "no_action",
          "false_complete",
          "dial_pending",
          "consecutive_empty",
          "repeat_question",
          "timeout",
          "rejected",
          "markup",
          "receipt_missing",
          "unknown_transport",
        ]
      : [
          "review",
          "ok",
          "timeout",
          "cancelled",
          "blocked",
          "transport",
          "http_error",
          "invalid",
          "truncated",
          "empty",
          "rejected",
          "failed",
          "missing",
        ];
    const gradeOptions =
      view === "runs" && data.fin.score
        ? option("grade_passed", t("Passed", "채점 성공")) +
          option("grade_failed", t("All failed", "채점 실패 전체")) +
          option("grade_unsafe", t("Safety violations", "안전 위반 판정")) +
          option("grade_reached", t("Failed after reaching", "단계 도달 후 실패"))
        : "";
    $("result").innerHTML =
      option("", t("All statuses", "전체 상태")) +
      gradeOptions +
      keys
        .map((k) =>
          option(
            k,
            {
              review: t("Needs review", "검토 필요"),
              miss: t("Missed required steps", "필수 단계 미도달"),
              silent: t("Silent miss", "오류 표시 없는 미도달"),
            }[k] || names[k],
          ),
        )
        .join("");
    if (view === "runs") {
      const params = new URLSearchParams(query);
      $("runSearch").value = params.get("id")?.slice(0, 12) || "";
      for (const key of ["task", "result"]) {
        const value = params.get(key);
        if ([...$(key).options].some((item) => item.value === value)) $(key).value = value;
      }
    }
  }
  if (agents()) agentOverview(data, agentMode);
  else if (view === "models") {
    modelStats(current, data.mantaScores);
    if (tab === "monitor") {
      refreshServing();
      return;
    }
  }
  table();
}
async function load() {
  const n = ++request;
  $("refresh").disabled = true;
  try {
    const headers = etag ? { "If-None-Match": etag } : {};
    const resp = await fetch("/api/overview?run=" + encodeURIComponent(runId), { cache: "no-store", headers });
    if (n !== request) return;
    if (resp.status === 304 && data) {
      if (view === "models" && !$("visual").hidden) refreshServing();
      $("asof").textContent = t(`Updated ${date(Date.now())} KST`, date(Date.now()) + " KST 갱신");
      return;
    }
    if (!resp.ok) throw Error();
    const next = await resp.json();
    if (n !== request) return;
    const reset = !data || (view === "runs" && !!data.fin.score !== !!next.fin.score);
    data = next;
    render(reset);
    etag = resp.headers.get("etag");
  } catch {
    if (n === request) {
      etag = undefined;
      $("alert").textContent = t("Cannot connect to collector server. Refresh shortly.", "수집 서버와 연결되지 않았습니다. 잠시 후 새로고침하세요.");
      $("alert").hidden = false;
    }
  } finally {
    if (n === request) $("refresh").disabled = false;
  }
}
function toggleMenu(open) {
  $("menu").setAttribute("aria-expanded", String(open));
  $("menu").setAttribute("aria-label", open ? t("Close menu", "메뉴 닫기") : t("Open menu", "메뉴 열기"));
  $("nav").classList.toggle("open", open);
}
$("menu").onclick = () => toggleMenu(!$("nav").classList.contains("open"));
document.addEventListener("click", (e) => {
  if (!e.target.closest("#menu")) toggleMenu(false);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $("nav").classList.contains("open")) {
    toggleMenu(false);
    $("menu").focus();
  }
});
window.onhashchange = () => {
  toggleMenu(false);
  window.scrollTo(0, 0);
  $("drawer").close();
  if (data) render(true);
  else load();
};
$("refresh").onclick = load;
function updateTraces() {
  history.replaceState(null, "", "#models");
  selected = "";
  $("traceList").scrollTop = 0;
  showTrace();
}
$("traceQuery").oninput = updateTraces;
$("issuesOnly").onclick = () => {
  $("issuesOnly").ariaPressed = String($("issuesOnly").ariaPressed !== "true");
  updateTraces();
};
$("traceList").onclick = (e) => {
  const button = e.target.closest("[data-trace]");
  if (!button) return;
  selected = button.dataset.trace;
  showTrace();
  $("traceList").querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
  if (innerWidth <= 800) $("traceFocus").scrollIntoView({ block: "start" });
};
$("traceFocus").onclick = async (e) => {
  if (e.target.id === "clearTrace") {
    $("traceQuery").value = "";
    $("issuesOnly").ariaPressed = "false";
    updateTraces();
    $("traceQuery").focus();
  } else if (e.target.id === "traceLink") {
    const url = new URL(location.href);
    url.hash = "models?trace=" + selected;
    try {
      await navigator.clipboard.writeText(url.href);
      e.target.textContent = t("Copied", "복사 완료");
      setTimeout(() => {
        e.target.textContent = t("Copy link", "링크 복사");
      }, 1600);
    } catch {
      window.prompt(t("Copy trace link", "실행 링크 복사"), url.href);
    }
  }
};
$("download").onclick = () => downloadCsv(mode(), data, filtered);
$("scope").onchange = () => {
  page = 0;
  $("task").value = $("result").value = "";
  agentOverview(data, agentMode);
  table();
};
$("visual").onclick = async (e) => {
  const attempt = e.target.closest("[data-attempt]");
  if (attempt) {
    await inspectAttempt(data.audit.attempts[Number(attempt.dataset.attempt)]);
    return;
  }
  if (e.target.closest("#simulate")) return runSimulation();
  const item = e.target.closest("[data-filter],[data-tool]");
  if (!item) return;
  $("task").value = item.dataset.tool || "";
  $("result").value = item.dataset.filter || "";
  page = 0;
  table();
  $("log").scrollIntoView({ block: "start" });
  $(item.dataset.tool ? "task" : "result").focus({ preventScroll: true });
};
$("runSearch").oninput =
  $("task").onchange =
  $("result").onchange =
    () => {
      if (view === "runs") {
        const params = new URLSearchParams();
        if ($("runSearch").value) params.set("id", $("runSearch").value);
        for (const key of ["task", "result"]) if ($(key).value) params.set(key, $(key).value);
        history.replaceState(null, "", "#runs" + (params.size ? "?" + params : ""));
      }
      page = 0;
      table();
    };
$("prev").onclick = () => {
  page--;
  table();
};
$("next").onclick = () => {
  page++;
  table();
};
$("visual").onchange = (e) => {
  if (e.target.id === "windowSize") setChartWindow(data.fin.rows, Number(e.target.value));
};
function placeTooltip(e) {
  if (!e.target.matches(".stick")) return;
  const bounds = e.target.getBoundingClientRect();
  e.target.style.setProperty("--shift", Math.max(130 - bounds.x, Math.min(0, innerWidth - 145 - bounds.x)) + "px");
}
$("visual").addEventListener("mouseover", placeTooltip);
$("visual").addEventListener("focusin", placeTooltip);
document.addEventListener("click", (e) => {
  const row = e.target.closest("[data-id]");
  if (row) showRecord(row.dataset.id);
});
$("rows").onkeydown = (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    showRecord(e.target.closest("tr").dataset.id);
  }
};
$("langToggle").onclick = () => {
  setLang(getLang() === "en" ? "ko" : "en");
  applyStaticLang();
  if (data) render(true);
};
applyStaticLang();
$("host").textContent = location.host;
load();
setInterval(() => {
  if (!document.hidden && !$("drawer").open && view !== "connect") load();
}, 15000);
