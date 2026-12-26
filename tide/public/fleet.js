import { icon as i } from "./icons.js";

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

const stateName = (s) =>
  ({
    healthy: t("Healthy", "정상"),
    standby: t("Standby", "대기"),
    warning: t("Checking", "확인 중"),
    down: t("Down", "장애"),
  })[s] || s;
const icons = {
  fin: "fin",
  reef: "wave",
  arena: "boxes",
  coral: "inbox",
  serve: "plug",
  mlops: "boxes",
  office: "inbox",
  db: "boxes",
  model: "run",
  core: "code",
  tide: "sliders",
};
const purposeOrder = [
  "remora",
  "office",
  "db",
  "core",
  "fin",
  "mlops",
  "serve",
  "model",
  "coral",
  "arena",
  "reef",
  "tide",
];
const purpose = (key) =>
  ({
    remora: t("Model routing and usage metering", "모델 선택과 요청 라우팅, 사용량 집계"),
    office: t("Document and spreadsheet editing", "문서와 스프레드시트 편집"),
    db: t("Database queries and snapshot management", "데이터베이스 조회와 스냅샷 관리"),
    core: t("Code editing and test execution", "코드 작성과 테스트 실행"),
    fin: t("Personal scheduling and bookings", "개인 일정과 예약 실행"),
    mlops: t("Compare active Studio revision vs Serve CPU outputs", "Studio 활성 리비전과 Serve의 실제 CPU 추론 결과 비교"),
    serve: t("Model inference and request queueing", "모델 실행과 요청 대기열 관리"),
    model: t("Text and tool-call generation", "텍스트와 도구 호출 생성"),
    coral: t("Dataset versioning and reference answers", "평가 과제와 정답 버전 관리"),
    arena: t("Compare candidate models on the same tasks", "동일 과제로 후보 모델 비교"),
    reef: t("Trace failures in real executions", "실제 실행의 실패 지점 추적"),
    tide: t("Service health checks and code verification", "서비스 점검과 코드 변경 검증"),
  })[key] || "";
const address = (s) => (s.port ? "http://127.0.0.1:" + s.port : "");
const historyLabel = (flag) =>
  ({ g: t("Healthy", "정상"), w: t("Checking", "확인 중"), d: t("Down", "장애"), s: t("Standby", "대기") })[flag];
function historyBars(service) {
  return Array.from(service.history.padStart(30, "-"), (flag, index) => {
    const title =
      flag === "-"
        ? t("No record", "기록 없음")
        : (index === 29 ? t("Latest check", "최근 점검") : t(`${29 - index} checks ago`, 29 - index + "회 전")) +
          " · " +
          historyLabel(flag);
    return `<b class="bar-${flag}" title="${title}"></b>`;
  }).join("");
}

export function checkSummary(run) {
  const counts = run.steps.flatMap((step) => {
    const match = step.ok && step.note?.match(/^(\d+)건 통과 · 실패 0건$/);
    return match ? [Number(match[1])] : [];
  });
  return counts.length
    ? t(`${counts.reduce((sum, count) => sum + count, 0)} passed`, counts.reduce((sum, count) => sum + count, 0) + "건 통과")
    : t("Checks passed", "검사 통과");
}

export function projectChecks(data) {
  return data.fleet.projects.map((project) => {
    const revision = data.fleet.revisions.find((r) => r.key === project.key);
    const latest = data.runs.find((r) => r.project === project.key);
    const current = !!revision?.digest && latest?.version === revision.digest;
    return { project, revision, latest, current };
  });
}

export function gatewayPanel(s, esc) {
  if (!s) return "";
  const stale = Date.now() - s.at > 150000;
  const { selected, model, serve } = s.profile || {};
  const routes = s.routes;
  const total = (field) =>
    routes ? routes.reduce((acc, r) => acc + r[field], 0).toLocaleString(loc()) : "—";
  const flow = selected
    ? ["Manta CLI", "Remora", ...(serve ? ["Manta Serve"] : []), ...(model ? [model] : [])]
        .map((x) => `<span>${esc(x)}</span>`)
        .join(i("arrow", 14))
    : `<span>${selected === false ? t("Manta default route points elsewhere", "Manta 기본 경로가 다른 곳을 가리킵니다") : t("Manta default config unverified", "Manta 기본 설정 미확인")}</span>`;
  const ready = routes ? routes.filter((r) => r.ready).length + " / " + routes.length : "—";
  const status = stale ? t("Check delayed", "점검 지연") : stateName(s.status);
  const live = s.status === "healthy";
  return `<section class="gateway" aria-label="${t("Remora Gateway", "Remora 게이트웨이")}">
      <div class="gateway-head">
        <h2>${i("remora", 34)}Remora</h2><span>${t("Model Gateway", "모델 게이트웨이")}</span>
        <button data-act="service:remora" class="gateway-status ${live && !stale ? "online" : ""}">${status} ${i("arrow", 14)}</button>
        ${live ? `<a href="${address(s)}/console?page=overview" target="_blank" rel="noreferrer" title="${t("Sign in with operator key to view live traffic", "운영자 키로 로그인한 뒤 실시간 기록을 확인하세요")}">${t("Console", "운영 콘솔")} ${i("external", 15)}</a>` : ""}
      </div>
      <div class="gateway-flow"><b>${t("Default route", "기본 경로")}</b>${flow}</div>
      <div class="gateway-counts">
        <span>${t("Ready models", "준비된 모델")}<b>${ready}</b></span><span>${t("Active", "처리 중")}<b>${total("active")}</b></span>
        <span>${t("Queued", "대기")}<b>${total("waiting")}</b></span><span>${t("Done", "완료")}<b>${total("completed")}</b></span>
        <span>${t("Errors", "실패·중단")}<b>${total("errors")}</b></span>
      </div>
      <div class="gateway-foot"><span>${routes ? t("Provider attempts since startup · console shows demo until login", "시작 이후 공급자 시도 기준 · 콘솔 로그인 전에는 데모 표시") : esc(s.note)}</span>
      <button data-act="service:remora">${t("Per-model status", "모델별 상태")} ${i("arrow", 14)}</button></div>
    </section>`;
}

const faultName = (kind) =>
  ({
    empty: t("Empty response", "빈 응답"),
    stream: t("Stream interrupted", "응답 중단"),
    format: t("Invalid format", "응답 형식 오류"),
    request: t("Request rejected", "요청 거절"),
    capacity: t("Capacity limit", "처리 한도"),
    timeout: t("Timeout", "시간 초과"),
    credentials: t("Auth / permission error", "인증·권한 오류"),
    engine: t("Serve upstream error", "Serve 상위 연결 오류"),
    unresolved: t("Unknown cause", "원인 미확인"),
  })[kind] || t("Unknown cause", "원인 미확인");
const actionName = (result) =>
  ({
    starting: t("Start requested · unconfirmed", "시작 요청 · 결과 미확인"),
    verified: t("Default route ready", "기본 경로 준비 확인"),
    unverified: t("Route readiness unconfirmed", "경로 준비 미확인"),
    failed: t("Start command failed", "시작 명령 실패"),
  })[result] || result;

function traceLink(data, row, esc) {
  return `<a href="${esc(data.reef)}/#models?trace=${encodeURIComponent(row.trace)}" target="_blank" rel="noreferrer">${t("Trace", "추적")} ${esc(row.trace.slice(0, 8))} ${i("external", 14)}</a>`;
}

export function recoveryPanel(data, esc, time) {
  const { diagnostics: d, recovery: r } = data;
  if (!r) return "";
  const live = d?.listening && Date.now() - d.at < 150000;
  const last = d?.latest[0] || d?.lastSuccess;
  const summary = !live
    ? t("Check collector status", "수집 상태 확인 필요")
    : !d.requests
      ? t("No requests collected", "수집된 요청 없음")
      : t(
          `${d.requests} requests · ${d.affected} errors · ${d.recovered} recovered`,
          `요청 ${d.requests}건 · 오류 ${d.affected}건 · 전환 성공 ${d.recovered}건`,
        );
  const latest = r.history[0];
  const readiness = data.recheck?.trace === last?.trace && data.recheck;
  return `<section class="card route-watch" aria-label="${t("Model diagnostics & auto recovery", "모델 진단과 자동 복구")}">
    <div><h3>${i("wave", 18)} ${t("Reef Model Diagnostics", "Reef 모델 진단")} <small>${t("Last hour", "최근 1시간")}</small></h3>
    <p class="${!live || d.affected > d.recovered ? "needs-review" : ""}">${summary}</p>
    ${last ? `<p>${time(last.at)} · ${d.latest.length ? esc(faultName(last.kind)) : t("Latest healthy response", "최근 정상 응답")}  ${traceLink(data, last, esc)}</p>` : ""}</div>
    <div><h3>${i("sync", 17)} ${t("Tide Auto Recovery", "Tide 자동 복구")} <small>${r.enabled ? t("Active", "사용 중") : t("Observe only", "관찰만")}</small></h3>
    <p>${latest ? `${latest.service === "serve" ? "Serve" : "Remora"} · ${esc(actionName(latest.result))}` : t("No Remora/Serve restart attempts", "Remora · Serve 시작 시도 없음")}</p>
    <p>${readiness ? `${time(readiness.at)} · ${readiness.ready ? t("Default route ready", "기본 경로 준비 확인") : t("Check default route", "기본 경로 확인 필요")}  ` : ""}<button data-act="service:remora">${t("Recovery rules & log", "복구 조건과 기록")} ${i("arrow", 14)}</button></p></div>
  </section>`;
}

function recoveryDetail(data, esc, date) {
  const { diagnostics: d, recovery: r } = data;
  if (!r) return "";
  return `<h3>${t("Reef Model Diagnostics · Last hour", "Reef 모델 진단 · 최근 1시간")}</h3>
    <p>${d?.listening ? t(`${d.requests} requests · ${d.recovered}/${d.affected} errors recovered · ${d.cancelled} canceled · ${d.incomplete} missing router logs`, `요청 ${d.requests}건 · 오류 ${d.affected}건 중 전환 성공 ${d.recovered}건 · 취소 ${d.cancelled}건 · 라우터 기록 미수신 ${d.incomplete}건`) : t("Cannot verify collector status.", "수집 상태를 확인할 수 없습니다.")}</p>
    ${(d?.latest || []).map((x) => `<div class="service-incident"><b>${esc(faultName(x.kind))} · ${esc(x.service)} HTTP ${x.http}</b>
    <p>${date(x.at)} ${x.recovered ? t("· Recovered", "· 전환 성공") : ""}  ${traceLink(data, x, esc)}</p></div>`).join("")}
    <h3>${t("Tide Auto Recovery", "Tide 자동 복구")} · ${r.enabled ? t("Active", "사용 중") : t("Observe only", "관찰만")}</h3>
    <p>${t("Restarts only Remora and Serve when unresponsive twice in a row and marked failed by systemd. At most once per outage with a 10-minute cooldown per service. Manually stopped or running services are untouched.", "두 번 연속 응답이 없고 systemd가 실패로 판정한 Remora와 Serve만 시작합니다. 장애당 한 번, 서비스별 최소 10분 간격입니다. 수동으로 끈 서비스와 실행 중인 서비스는 유지합니다.")}</p>
    <p>${t("Verifies Serve health and Remora default model readiness after startup. User requests are never replayed.", "시작 후 Serve 상태와 Remora 기본 모델 준비 여부를 확인합니다. 사용자 요청은 재전송하지 않습니다.")}</p>
    ${r.history.map((x) => `<div class="service-incident"><b>${x.service === "serve" ? "Serve" : "Remora"} · ${esc(actionName(x.result))}</b><p>${date(x.at)}${x.checked ? " → " + date(x.checked) : ""}</p></div>`).join("") || `<p>${t("No auto-restart history.", "자동 시작 기록이 없습니다.")}</p>`}`;
}

function gatewayDetail(s, esc) {
  if (s.key !== "remora") return "";
  return `<h3>${t("Per-model status", "모델별 처리 현황")}</h3>
    ${
      s.routes
        ?.map(
          (r) => `<section class="route-row"><strong>${esc(r.id)}</strong>
      <p>${r.ready ? t("Ready", "준비됨") : t("Not ready", "준비 안 됨")} · ${t(`Active ${r.active} · Queued ${r.waiting} · Done ${r.completed} · Errors ${r.errors}`, `처리 중 ${r.active} · 대기 ${r.waiting} · 완료 ${r.completed} · 실패·중단 ${r.errors}`)}</p></section>`,
        )
        .join("") || `<p>${t("No model metrics available.", "조회 가능한 모델 지표가 없습니다.")}</p>`
    }
    <p>${t("Done and Errors count per-provider attempts. Errors include rejections, timeouts, and cancellations.", "완료와 실패·중단은 공급자별 시도 횟수입니다. 실패·중단에는 거절, 시간 초과, 취소가 포함됩니다.")}</p>
    <p>${t("Console shows demo data until you sign in with the operator key.", "운영 콘솔에 로그인하기 전에는 데모 데이터가 표시됩니다. 운영자 키로 연결하면 실제 요청 기록과 라우팅 정책을 볼 수 있습니다.")}</p>`;
}

export function serviceDetail(data, key, { date, esc, openLink, button }) {
  const s = data.fleet.services.find((item) => item.key === key);
  if (!s) return;
  const project = ["serve", "model"].includes(key) ? "remora" : key;
  const check = projectChecks(data).find((entry) => entry.project.key === project);
  const incidents = data.fleet.incidents.filter((item) => item.key === key);
  const links = {
    remora:
      s.status === "healthy" && s.port ? [address(s) + "/console?page=connect", t("Connect Console", "운영 콘솔 연결")] : null,
    reef: [data.reef + "/#models", t("Open Traces", "실행 추적 열기")],
    core: [data.reef + "/#models", t("Inspect in Reef", "Reef에서 실행 분석")],
    office: [address(s), t("Open Editor", "문서 편집기 열기")],
    db: [address(s), t("Open DB Studio", "DB Studio 열기")],
    mlops: [address(s) + "/#releases", t("Open Releases", "모델 배포와 복구 열기")],
    serve: [data.reef + "/#models?tab=monitor", t("Model Status", "모델 상태 보기")],
    model: [data.reef + "/#models?tab=monitor", t("Model Status", "모델 상태 보기")],
    arena: [address(s) + "/?filter=problem#cases", t("Inspect Failed Tasks", "실패 과제 분석")],
    coral: [address(s) + "/#arena-fit", t("Open Datasets", "평가 자료 열기")],
    fin: [data.reef + "/#runs?result=review", t("Review Runs", "실행 기록 검토")],
  };
  const link = ["arena", "coral"].includes(key) && !s.port ? null : links[key];
  const samples = [...s.history];
  const total = samples.length;
  const counts = ["g", "w", "d", "s"]
    .map((flag) => `<span>${historyLabel(flag)} <b>${samples.filter((v) => v === flag).length}</b></span>`)
    .join("");
  const result = check?.latest;
  const versions =
    check && check.revision?.digest
      ? `<h3>${esc(check.project.name)} ${t("Verification", "검증")}</h3><p>${t("Current source", "현재 소스")} <code>${esc(check.revision.digest.slice(0, 12))}</code></p>
       <p>${!check.current ? t("No check results for the current revision.", "현재 버전의 검사 결과가 없습니다.") : result.status === "checked" ? t("Current revision passed", "현재 버전 검증 통과") : result.status === "failed" ? t("Current revision failed", "현재 버전 검사 실패") : t("Check running", "검사 진행 중")}</p>
       ${result ? button("run:" + result.id, check.current ? t("View check run", "검사 기록 보기") : t("View previous run", "이전 검사 기록 보기"), "arrow") : ""}`
      : "";
  const stale = Date.now() - s.at > 150000;
  return {
    title: s.name + t(" · Service Details", " · 서비스 상세"),
    body: `<div class="service-evidence ${s.status}">
      <div class="apart"><strong>${stale ? t("Check delayed · last ", "점검 지연 · 마지막 상태 ") : ""}${stateName(s.status)}</strong><span>${t(`As of ${date(s.at)}`, `${date(s.at)} 기준`)}</span></div>
      <p>${purpose(key)}</p><p>${esc(s.note)}</p><p>${s.port ? address(s) : t("Local CLI", "로컬 CLI")} · ${t(`since ${date(s.since)}`, `${date(s.since)}부터`)}</p>
      <h3>${t(`Last ${total} checks`, `최근 ${total}회 점검`)}</h3><div class="history">${historyBars(s)}</div>
      <div class="history-counts">${counts}</div></div>
      ${key === "remora" ? recoveryDetail(data, esc, date) : ""}
      ${gatewayDetail(s, esc)}
      ${versions}
      <h3>${t(`Incident history · ${incidents.length}`, `장애 이력 · ${incidents.length}건`)}</h3>
      ${incidents.map((e) => `<div class="service-incident"><b>${date(e.start)} → ${e.end ? date(e.end) : t("Ongoing", "진행 중")}</b><p>${esc(e.note)}</p></div>`).join("") || `<p>${t("No recorded incidents.", "보관 중인 장애 기록이 없습니다.")}</p>`}`,
    actions: (link ? openLink(...link) : "") + button("close", t("Close", "닫기")),
  };
}

export function fleetView(data, { title, button, esc, time, date, status }) {
  const fleet = data.fleet;
  if (!fleet?.at) return `<p class="notice">${t("Waiting for first service check.", "첫 서비스 점검을 기다리고 있습니다.")}</p>`;
  const { services, incidents, projects, auto } = fleet;
  const ok = services.filter((s) => s.status === "healthy").length;
  const open = incidents.filter((x) => !x.end).length;
  const alerts = services.filter((s) => s.status === "warning").length;
  const stale = Date.now() - fleet.at > 150000;
  const summary = stale
    ? t("Check delayed", "점검 지연")
    : open
      ? t(`${open} down`, open + "건 장애")
      : alerts
        ? t(`${alerts} checking`, alerts + "건 확인 중")
        : ok === services.length
          ? t("All services healthy", "모든 서비스 정상")
          : t("Services on standby", "서비스 대기 중");
  const records = projectChecks(data);
  const passed = records.filter((r) => r.current && r.latest.status === "checked").length;
  const broken = records.filter((r) => r.current && r.latest.status === "failed");
  const remaining = records.length - passed - broken.length;
  const remora = services.find((s) => s.key === "remora");
  const tiles = services
    .filter((s) => s.key !== "remora")
    .sort((a, b) => purposeOrder.indexOf(a.key) - purposeOrder.indexOf(b.key))
    .map((s) => {
      const link = ["fin", "reef", "arena", "coral", "mlops", "office", "db"].includes(s.key) && s.port;
      const bars = historyBars(s);
      return `<article class="card service ${s.status}">
     <div class="flex"><span class="mini k-${s.key}">${i(icons[s.key])}</span><h2><button data-act="service:${s.key}" aria-label="${esc(s.name)} ${t("status and checks", "상태와 검증 기록")}">${esc(s.name)} ${i("arrow", 13)}</button></h2><span class="grow"></span><span class="light" title="${stateName(s.status)}"></span></div>
     <p class="service-purpose">${purpose(s.key)}</p>
     <div class="apart service-msg"><span>${s.status === "standby" ? t("Waiting for first connection", "첫 연결 대기") : esc(s.note)}</span>
     ${link ? `<a href="${address(s)}" target="_blank" rel="noreferrer" aria-label="${t("Open", "열기")} ${esc(s.name)}">${i("external", 17)}</a>` : ""}</div>
     <div class="history" aria-hidden="true">${bars}</div>
     <div class="apart muted"><strong>${stateName(s.status)}</strong><span>${s.port ? "127.0.0.1 · " + s.port : t("Local CLI", "로컬 CLI")}</span></div>
   </article>`;
    })
    .join("");
  const checks = records
    .map(({ project: p, revision: rev, latest, current }) => {
      const empty = !rev?.digest ? t("Check source", "소스 확인 필요") : auto ? t("Queued", "실행 대기") : t("Manual", "수동 검사");
      const note =
        current && latest.status === "checked"
          ? checkSummary(latest)
          : current && latest.status === "failed"
            ? t("Failed", "검사 실패")
            : current
              ? t("Running", "검사 중")
              : empty;
      return `<div class="row ci">
     <span class="issue-name">${esc(p.name)}</span>
     <span class="suite">${p.types ? t("Rust · Types · Bun", "Rust · 타입 · Bun") : p.key === "arena" ? t("Routing · Bun", "라우팅 · Bun") : p.key === "remora" ? "Rust · Bun" : t("Bun regressions", "Bun 회귀 검사")}</span>
     <span class="ci-note">${esc(note)}</span>
     ${latest ? `<button class="link" data-act="run:${latest.id}" title="${t("Last run", "최근 실행")} · ${date(latest.at)}">${current ? status(latest.status) : t("Older run", "이전 기록")} ${i("arrow", 14)}</button>` : `<span class="muted">${t("No runs", "기록 없음")}</span>`}
     <button class="btn small" data-act="check:${p.key}" ${data.busy || !rev?.digest ? "disabled" : ""} aria-label="${t("Run checks for", "검사 실행")} ${esc(p.name)}">${i("run", 15)}${t("Check", "검사")}</button>
   </div>`;
    })
    .join("");
  return (
    title(
      t("Operations & Code Verification", "서비스 운영과 코드 검증"),
      t(`Last checked ${time(fleet.at)} · every 1 min · last 30 checks`, `마지막 점검 ${time(fleet.at)} · 1분 간격 · 최근 30회 기록`),
      `<span class="summary ${stale || open || alerts ? "attention" : ""}"><b></b>${summary} · ${ok}/${services.length}</span>`,
    ) +
    gatewayPanel(remora, esc) +
    recoveryPanel(data, esc, time) +
    `${broken.length ? `<p class="warn">${t("Recent regression failure", "최근 회귀 검사 실패")} · ${broken.map((r) => esc(r.project.name)).join(", ")} <a href="#runs">${t("Open run log ↗", "작업 기록 열기 ↗")}</a></p>` : ""}<section class="fleet-overview" aria-label="${t("Operations summary", "운영 요약")}">
      <button data-act="jump:service-grid"><span>${t("Healthy services", "정상 서비스")}</span><b>${stale ? t("Delayed", "점검 지연") : ok + " / " + services.length}</b>${i("arrow", 16)}</button>
      <button data-act="jump:checks"><span>${t("Current source verified", "현재 소스 검증 통과")}</span><b>${passed} / ${records.length}</b>${i("arrow", 16)}</button>
      <button data-act="jump:checks"><span>${t("Pending / running", "검증 대기·진행")}</span><b>${remaining}</b>${i("arrow", 16)}</button>
      <button data-act="jump:incidents"><span>${t("Active incidents", "진행 중인 장애")}</span><b>${open}</b>${i("arrow", 16)}</button>
    </section><section id="service-grid" tabindex="-1" class="services">${tiles}</section>
    <article class="card list" id="checks" tabindex="-1"><div class="list-head flex"><h2>${t("Project Checks", "프로젝트 검증")}</h2><span class="count">${projects.length}</span><span class="grow"></span><a href="#runs" class="link">${t("Run history", "작업 기록")} ${i("arrow", 15)}</a></div>
    <p class="ci-info">${auto ? t("Runs once in sequence after source changes stay quiet for 2 minutes.", "변경된 소스가 2분간 유지되면 순서대로 한 번씩 검사합니다.") : t("Click Check to run manually.", "검사 버튼으로 실행하세요.")} ${t("Never modifies code or deploys.", "코드 수정과 배포는 실행하지 않습니다.")}</p>
    ${checks}</article>
    <article class="card list incidents" id="incidents" tabindex="-1"><div class="list-head flex"><h2>${t("Incident History", "장애 이력")}</h2><span class="count">${t(`${open} active`, `${open}건 진행 중`)}</span></div>
    ${incidents.length ? incidents.map((e) => `<div class="row incident">${status(e.end ? "recovered" : "down")}<strong>${esc(e.name)}</strong><span>${esc(e.note)}</span><span>${date(e.start)}${e.end ? " → " + date(e.end) : t(" – ongoing", "부터")}</span></div>`).join("") : `<p class="ci-info">${t("Two consecutive failures are logged here. No incidents recorded yet.", "연속 두 번 실패하면 이곳에 기록됩니다. 아직 기록된 장애가 없습니다.")}</p>`}
    </article>
    ${
      fleet.sources?.length
        ? `<article class="card list incidents">
    <div class="list-head flex"><h2>${t("Watched Sources", "소스 변경 관찰")}</h2><span class="count">${fleet.sources.length}</span></div>
    <p class="ci-info">${t("Tracks last modified times for configured directories. Excluded from automated tests.", "지정된 소스의 마지막 수정 시각을 확인합니다. 이 목록은 자동 테스트 대상에서 제외됩니다.")}</p>
    ${fleet.sources.map((s) => `<div class="row source-row"><strong>${s.dir === "manta-train" ? '<a href="http://127.0.0.1:29541/#releases" target="_blank" rel="noopener noreferrer">Manta MLOps</a>' : esc(s.name)}</strong><span class="suite">${esc(s.dir)}</span><span>${t(`${s.count} files`, `${s.count}개 파일`)}</span><span>${s.modified ? date(s.modified) : t("Check path", "경로 확인 필요")}</span></div>`).join("")}</article>`
        : ""
    }`
  );
}
