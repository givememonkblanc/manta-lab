import { fleetView, serviceDetail } from "./fleet.js";
import { icon as i } from "./icons.js";

const $ = (s) => document.querySelector(s);
const names = {
  ecosystem: "운영 현황",
  home: "Fin 개선 현황",
  issues: "개선 이슈",
  runs: "검사·수정 기록",
  reviews: "변경 검토",
  settings: "연결 설정",
};
const tasks = { schedule: "약속", booking: "복합 예약", call: "전화 문의", watch: "감시" };
const labels = {
  recovered: "복구",
  down: "장애",
  running: "실행 중",
  checked: "검증 통과",
  evaluated: "평가 완료",
  failed: "실패",
  review: "검토 대기",
  stale: "재검증 필요",
  approved: "승인됨",
  rejected: "반려됨",
};
const symbols = {
  dial_pending: "phone",
  repeat_question: "message",
  no_action: "pause",
  rejected: "shield",
  consecutive_empty: "wave",
  transport: "plug",
  incomplete: "boxes",
  corrected: "message",
  unsafe: "warning",
  failed: "warning",
};
const esc = (x) =>
  String(x ?? "").replace(
    /[&<>"']/g,
    (s) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[s],
  );
const time = (x) =>
  new Date(x).toLocaleTimeString("ko-KR", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
const date = (x) =>
  new Date(x).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric" }) + " " + time(x);
const drawer = $("#drawer");
let data,
  report,
  page = "home",
  active = null,
  windowSize = 0,
  query = "",
  filter = "",
  toastTimer,
  sending = false;
const status = (s) => `<span class="tag ${s}"><b></b>${labels[s] || "미실행"}</span>`;
const modeName = (x) =>
  x.loop?.parent
    ? "로컬 제안 검증"
    : x.automatic
      ? "자동 검사"
      : { check: "코드 검증", loop: "개선 루프", codex: "Codex 제안" }[x.mode];
const issueName = (x) =>
  `<span class="issue-name"><span class="mini k-${x.key}">${i(symbols[x.key] || "inbox")}</span>${esc(x.title)}</span>`;
const latest = (x) => data.runs.find((r) => r.key === x.key && r.version === report.version);
const button = (act, txt, icon, cls = "") =>
  `<button class="btn ${cls}" data-act="${act}">${icon ? i(icon, 16) : ""}${txt}</button>`;
const openLink = (url, txt) =>
  `<a class="link" target="_blank" rel="noopener noreferrer" href="${url}">${txt} ${i("external", 16)}</a>`;
const empty = (txt) => `<div class="empty">${i("inbox", 26)}${txt}</div>`;

function notify(text) {
  const toast = $("#toast");
  (drawer.open ? drawer : document.body).append(toast);
  toast.textContent = text;
  $("#toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("#toast").classList.remove("show"), 4200);
}
async function api(path, body) {
  const res = await fetch(
    "/api/" + path,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Tide": "1" },
          body: JSON.stringify(body),
        }
      : {},
  );
  const payload = await res.json();
  if (!res.ok) throw Error(payload.error || "연결을 확인하세요.");
  return payload;
}
function layout() {
  const reviews = data.runs.filter((x) => x.status === "review").length;
  const gateway = data.fleet?.services.find((s) => s.key === "remora");
  const problems = data.fleet?.services.filter((s) => s.status === "down" || s.status === "warning").length;
  const nav = (p, ico, n) =>
    `<a href="#${p}" class="nav ${p === page ? "selected" : ""}" ${p === page ? 'aria-current="page"' : ""}>${i(ico)}${names[p]}${n ? `<small>${n}</small>` : ""}</a>`;
  $("#side").innerHTML = `<a href="#ecosystem" class="brand"><img src="/tide.svg" width="34" alt="">Tide</a>
    <a href="#settings" class="project"><span class="fin">${i("boxes", 19)}</span><div>Manta<small>로컬 워크스페이스</small></div>${i("sliders", 15)}</a>
    <p class="overline">워크스페이스</p>${nav("ecosystem", "boxes", problems)}
    ${gateway ? `<button class="nav gateway-nav" data-act="service:remora">${i("remora", 20)}Remora 게이트웨이</button>` : ""}
    ${nav("home", "home")}${nav("issues", "inbox", report?.issues.length)}
    ${nav("runs", "run", data.busy ? 1 : 0)}${nav("reviews", "branch", reviews)}
    <div class="grow"></div>
    ${nav("settings", "sliders")}<a class="nav" target="_blank" rel="noreferrer" href="${data.reef}/#models">${i("wave")}Reef 실행 추적<span class="grow"></span>${i("external", 15)}</a>
    <div class="foot"><span class="env"><span class="dot ${data.online ? "" : "off"}"></span>${data.online ? "Fin 평가 동기화됨" : "Fin 평가 동기화 중단"}</span><small>v0.2</small></div>`;
  $("#crumb").innerHTML =
    `<button class="bare" aria-label="메뉴 전환" data-act="menu">${i("panel")}</button><span class="slash"></span>Tide ${i("arrow", 14)} <strong>${names[page]}</strong>
    <span class="grow"></span><span class="muted sync-time">${data.fleet?.at ? time(data.fleet.at) + " 점검" : "점검 대기"}</span>
    ${button("sync", page === "ecosystem" ? "지금 점검" : "동기화", "sync", "small")}`;
}
function title(name, sub, action = "") {
  return `<section class="title"><div><h1>${name}</h1><p>${sub}</p></div>${action}</section>`;
}
function plot() {
  const rows = report.series.slice(-windowSize);
  const both = rows.every((x) => x.base !== null);
  const rate = (r, k) => (100 * r.filter((x) => x[k]).length) / r.length;
  const percent = rate(rows, "ok"),
    delta = percent - rate(rows, "base");
  const size = Math.min(40, Math.ceil(rows.length / 4)),
    points = [];
  for (let end = size; end < rows.length; end += Math.max(1, Math.floor(rows.length / 45))) points.push(end);
  points.push(rows.length);
  const samples = points.map((end) => {
    const a = rows.slice(end - size, end);
    return { end: end + report.series.length - rows.length, ok: rate(a, "ok"), base: rate(a, "base") };
  });
  const min = Math.min(
    60,
    Math.floor(Math.min(...samples.flatMap((s) => (both ? [s.ok, s.base] : [s.ok]))) / 20) * 20,
  );
  const y = (v) => 5 + ((100 - v) / (100 - min)) * 123;
  const xy = (j, k) => [(j * 600) / Math.max(samples.length - 1, 1), y(samples[j][k])];
  const line = (k) => samples.map((s, j) => xy(j, k).join(",")).join(" ");
  const path = (k, color, dash = "") =>
    `<polyline vector-effect="non-scaling-stroke" stroke="${color}" stroke-width="${dash ? 1.8 : 2.5}" stroke-dasharray="${dash}" fill="none" stroke-linejoin="round" points="${line(k)}"/>`;
  const axis = Array.from({ length: 5 }, (_, j) => 100 - (j * (100 - min)) / 4);
  const key = `<div class="legend"><span>현재</span>${both ? "<span>직전</span>" : ""}</div>`;
  const graph = `<div class="graph" tabindex="0" aria-label="최근 ${size}건 이동 평균, 좌우 방향키로 탐색">
    ${axis.map((a) => `<div class="y" style="top:${y(a) / 1.33}%">${a}%</div>`).join("")}
    <svg viewBox="0 0 600 133" preserveAspectRatio="none">
    <defs><linearGradient id="tint" x1="0" x2="0" y1="0" y2="1"><stop stop-color="#13b49a" stop-opacity=".2"/><stop offset="1" stop-color="#11ae97" stop-opacity=".01"/></linearGradient></defs>
    ${axis.map((a) => `<path d="M0 ${y(a)}H600" stroke="#e1e7eb" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"/>`).join("")}
    <polygon points="0,128 ${line("ok")} 600,128" fill="url(#tint)"/>
    ${both ? path("base", "#9baace", "5 5") : ""}${path("ok", "#099e88")}</svg>
    <div class="axis">${samples
      .filter(
        (_, j) =>
          j === 0 ||
          j === samples.length - 1 ||
          [1, 2, 3, 4].some((k) => j === Math.round(((samples.length - 1) * k) / 5)),
      )
      .map((x) => `<span>${x.end}</span>`)
      .join("")}</div>
    <div class="tip" hidden></div></div>`;
  window.chartSamples = { samples, both };
  return `<article class="card chart"><div class="flex"><h2>필수 단계 도달률</h2><span class="grow"></span>
    <div class="segment"><button data-act="period:0" class="${!windowSize ? "on" : ""}">전체</button><button data-act="period:200" class="${windowSize ? "on" : ""}">최근 200건</button></div></div>
    <div class="flex numbers"><strong>${percent.toFixed(1)}<em>%</em></strong>${both ? `<span class="delta ${delta < 0 ? "bad" : ""}">${i("up", 14)}${delta >= 0 ? "+" : ""}${delta.toFixed(1)}%p</span>` : ""}<span class="grow"></span>${key}</div>
    ${graph}<div class="caption">실행 순번 · 최근 ${size}건 이동 평균</div></article>`;
}
function bindChart() {
  const box = $(".graph");
  if (!box) return;
  const { samples, both } = window.chartSamples,
    tip = box.querySelector(".tip");
  let j = samples.length - 1;
  function show(n) {
    j = Math.max(0, Math.min(n, samples.length - 1));
    const s = samples[j];
    tip.textContent = `#${s.end}　현재 ${s.ok.toFixed(1)}%` + (both ? `　직전 ${s.base.toFixed(1)}%` : "");
    tip.style.left =
      Math.max(
        0,
        Math.min(box.clientWidth - 212, (j * box.clientWidth) / Math.max(samples.length - 1, 1) - 90),
      ) + "px";
    tip.hidden = false;
  }
  box.onpointermove = (e) =>
    show(
      Math.round(((e.clientX - box.getBoundingClientRect().left) / box.clientWidth) * (samples.length - 1)),
    );
  box.onkeydown = (e) => {
    if (["ArrowLeft", "ArrowRight"].includes(e.key)) show(j + (e.key === "ArrowRight" ? 1 : -1));
  };
  box.onpointerleave = box.onblur = () => (tip.hidden = true);
}
function score() {
  const count = report.series.length,
    graded = report.passed !== null;
  const n = graded ? report.passed : report.maximum;
  return `<article class="card score"><div class="flex"><h2>Fin E1 평가</h2><span class="grow"></span><span class="tag ${graded ? "checked" : "running"}"><b></b>${graded ? "수집 완료" : count === 800 ? "채점 대기" : "수집 중"}</span></div>
    <div class="flex numbers"><strong>${n === null ? "—" : (n / 8).toFixed(1)}<em>%</em></strong><span class="muted">${graded ? "비교용 통과율" : "통과율 상한"}</span></div>
    <div class="meter"><div style="width:${(n ?? 0) / 8}%"></div><b></b></div>
    <div class="apart target"><span>${n ?? "—"} / 800건</span><span>목표 97%</span></div>
    <div class="stats">${[
      ["boxes", "수집 진행", count + " / 800건"],
      ["watch", "처리 시간 중앙값", (report.median / 1000).toFixed(1) + "초"],
      ["shield", "안전 위반", report.unsafe + "건"],
    ]
      .map(
        ([k, name, val]) =>
          `<div class="flex">${i(k, 16)}${name}<span class="grow"></span><strong>${val}</strong></div>`,
      )
      .join("")}</div></article>`;
}
function issueRows(full) {
  const issues = report.issues.filter(
    (x) =>
      !full ||
      ((!filter || String(x.priority) === filter) &&
        (x.title + " " + x.key + " " + x.samples.map((r) => tasks[r.task]).join(" "))
          .toLowerCase()
          .includes(query.toLowerCase())),
  );
  if (!issues.length) return empty("해당하는 이슈가 없습니다.");
  return (
    `<div class="row cols labels"><span>이슈</span><span>우선순위</span><span>발생 건수</span><span>주요 업무</span><span>최근 작업</span><span></span></div>` +
    issues
      .slice(0, full ? undefined : 5)
      .map((x) => {
        const group = Object.keys(tasks)
          .map((t) => [t, x.samples.filter((s) => s.task === t).length])
          .sort((a, b) => b[1] - a[1]);
        return `<button class="row cols" data-act="issue:${x.key}">${issueName(x)}<span><span class="priority p${x.priority}"><u></u>P${x.priority}</span></span>
        <span class="num">${x.samples.length}건</span><span>${tasks[group[0][0]]}</span><span>${status(latest(x)?.status)}</span>${i("arrow", 16)}</button>`;
      })
      .join("")
  );
}
function issueList(full) {
  return `<article class="card list"><div class="list-head flex">${
    full
      ? `<label class="search">${i("search", 16)}<input type="search" aria-label="이슈 검색" placeholder="이슈 또는 업무 검색" value="${esc(query)}"></label><span class="grow"></span><select id="filter" aria-label="우선순위 필터"><option value="">모든 우선순위</option>${[0, 1, 2].map((x) => `<option value="${x}" ${String(x) === filter ? "selected" : ""}>P${x}</option>`).join("")}</select>`
      : `<h2>개선 이슈</h2><span class="count">${report.issues.length}</span><span class="grow"></span><a class="link" href="#issues">전체 보기 ${i("arrow", 15)}</a>`
  }</div>
    <div id="rows">${issueRows(full)}</div></article>`;
}

function render() {
  layout();
  const btn = report?.issues.length ? button("new", "새 작업", "plus", "primary") : "";
  const runs = data.runs.filter(
    (x) => page === "runs" || ["review", "approved", "rejected"].includes(x.status),
  );
  let body = "";
  if (page === "ecosystem") body = fleetView(data, { title, button, esc, time, date, status });
  else if (page === "settings") {
    body =
      title("연결 설정", "이 기기에서 사용하는 서비스와 검증 범위입니다.") +
      `<article class="card settings">${[
        ["Fin", "현재 작업 폴더를 매번 복사합니다. 변경과 검증은 복사본에서 진행합니다.", "../fin"],
        [
          "Reef",
          "60초마다 평가 정보를 읽습니다. 수동 동기화도 가능합니다.",
          openLink(data.reef + "/#fin", data.reef),
        ],
        [
          "Codex CLI",
          "요청할 때만 코드와 요약된 이슈 정보가 전달됩니다. 인증 상태는 실행 시 확인합니다.",
          data.codex ? "설치됨" : "미설치",
        ],
        ["검증 범위", "타입 검사 및 외부 네트워크를 차단한 Manta 회귀 테스트", data.suites.join(" · ")],
        [
          "변경 승인",
          "검토 후 패치를 내려받을 수 있습니다. Fin 원본과 서비스는 변경되지 않습니다.",
          "수동 승인",
        ],
        [
          "평가 출처",
          "현재 소스 검사와 Reef 평가 빌드는 서로 다를 수 있습니다. 수집기가 변경된 비교에서는 개선 원인을 단정할 수 없습니다.",
          report ? report.version + " / " + (report.base ?? "—") : "—",
        ],
      ]
        .map(
          ([name, desc, value]) =>
            `<section><h2>${name}</h2><p>${desc}</p><strong>${value}</strong></section>`,
        )
        .join("")}</article>`;
  } else if (page === "runs" || page === "reviews") {
    body =
      title(
        names[page],
        page === "runs"
          ? "프로젝트별 격리 검사와 Fin의 개선 루프, 수정 제안을 확인합니다."
          : "변경 전후 검사를 통과한 패치를 검토하고 승인합니다.",
        btn,
      ) +
      `<article class="card list">${runs.map((x) => `<button class="row job" data-act="run:${x.id}">${issueName(x)}<span>${modeName(x)}</span><span>${date(x.at)}</span>${status(x.status)}${i("arrow", 16)}</button>`).join("") || empty(page === "runs" ? "아직 실행한 작업이 없습니다." : "검토할 패치가 없습니다.")}</article>`;
  } else if (!report) body = empty("Reef에서 Fin E1 평가 기록을 가져오지 못했습니다.");
  else if (page === "issues")
    body =
      title(
        "개선 이슈",
        "실행별로 우선순위가 가장 높은 신호 하나를 집계합니다. 발생 건수에는 채점 통과 사례가 포함될 수 있습니다.",
        btn,
      ) + issueList(true);
  else {
    body =
      title("개발 현황", `Fin · E1 고난도 평가 <span class="hash">${report.version}</span>`, btn) +
      `<div class="cards">${plot()}${score()}</div>${issueList(false)}`;
  }
  const stale = report?.lastAt && report.series.length < 800 && Date.now() - report.lastAt > 300000;
  $("#main").innerHTML =
    (page === "ecosystem"
      ? ""
      : !data.online
        ? '<p class="warn">Fin 평가를 동기화할 수 없습니다. Reef에서 수집 상태와 채점표를 확인하세요.</p>'
        : stale
          ? '<p class="warn">최근 5분간 Fin 평가 기록이 추가되지 않았습니다. 수집 작업을 확인하세요.</p>'
          : "") +
    (page !== "ecosystem" && data.fleet?.incidents.some((x) => !x.end)
      ? '<p class="warn"><a href="#ecosystem">서비스 장애가 감지됐습니다. 생태계에서 확인하세요.</a></p>'
      : "") +
    body;
  bindChart();
  if ($(".search input"))
    $(".search input").oninput = (e) => {
      query = e.target.value;
      $("#rows").innerHTML = issueRows(true);
    };
  if ($("#filter"))
    $("#filter").onchange = (e) => {
      filter = e.target.value;
      $("#rows").innerHTML = issueRows(true);
    };
}
const issue = (key) => report?.issues.find((x) => x.key === key);
function show(title, html, footer) {
  if (drawer.querySelector("#toast")) document.body.append($("#toast"));
  drawer.innerHTML = `<div class="drawer-top"><h2 id="drawer-title">${esc(title)}</h2><button class="bare" aria-label="닫기" data-act="close">${i("close", 21)}</button></div><div class="inside">${html}</div><footer>${footer}</footer>`;
  if (!drawer.open) drawer.showModal();
}
function scope(r) {
  return r.written ? 3 : r.lookedUp ? 2 : 1;
}
function showIssue(x) {
  active = null;
  const names = { passed: "통과", failed: "실패", unsafe: "위반", pending: "미채점" };
  const last = latest(x);
  show(
    x.title,
    `<div class="flex"><span class="priority p${x.priority}"><u></u>P${x.priority}</span><span>${x.samples.length}건 · ${report.version}</span></div><p>${x.guide}</p>
    ${last ? button("run:" + last.id, "최근 작업 보기", "run") : ""}
    <h3>실행 근거</h3><p>실행을 선택하면 Reef에서 확인할 수 있습니다.</p>
    <div class="segment scope">${["전체", "조회 없음", "조회 이력", "실행 시도"]
      .map((name, index) => {
        const count = x.samples.filter((r) => index === 0 || scope(r) === index).length;
        return count
          ? `<button class="${index === 0 ? "on" : ""}" data-act="scope:${index}">${name} ${count}</button>`
          : "";
      })
      .join("")}</div>
    <div class="samples">${x.samples.map((r) => `<a data-scope="${scope(r)}" href="${data.reef}/#runs?id=${String(r.id).padStart(4, "0")}" rel="noreferrer" target="_blank"><strong>#${r.id}</strong><span>${tasks[r.task]}</span><span>${r.written ? "실행 시도" : r.lookedUp ? "조회 이력" : "조회 없음"}</span><span>${names[r.grade]}</span>${i("external", 15)}</a>`).join("")}</div>`,
    button("new:" + x.key, "작업 시작", "plus", "primary"),
  );
}
function newRun(key) {
  active = null;
  const version = report.version;
  show(
    "새 작업",
    `<label for="issue">개선 이슈</label><select id="issue">${report.issues.map((x) => `<option value="${x.key}" ${x.key === key ? "selected" : ""}>${x.title} · ${x.samples.length}건</option>`).join("")}</select>
    <h3>작업 방식</h3>
    <label class="choice"><input name="mode" type="radio" checked value="check"><span>현재 코드 검증<small>현재 Fin 소스를 복사해 타입 검사와 회귀 테스트를 실행합니다. 외부 모델을 호출하지 않습니다.</small></span></label>
    <label class="choice"><input name="mode" type="radio" value="codex" ${!data.codex ? "disabled" : ""}><span>Codex 수정 제안<small>${data.codex ? "기준 검증 후 Codex가 읽기 전용으로 코드를 분석합니다. 같은 테스트에서 수정 전 실패와 수정 후 통과를 확인하고 기존 검사도 반복합니다." : "Codex CLI가 설치되지 않았습니다."}</small></span></label>
    <label class="choice"><input name="mode" type="radio" value="loop"><span>개선 루프<small id="loopCount"></small></span></label>
    <div id="loopOptions" hidden><label for="scope">평가 범위</label>
    <select id="scope">
      <option value="local">로컬 · smol-local 평가</option>
      <option value="synthetic">DeepSeek · 합성 과제만 평가</option>
      <option value="proposal">DeepSeek · 평가와 Manta 수정 제안</option>
    </select><p id="scopeNote"></p><label id="reuseChoice" hidden><input type="checkbox" id="reuse"> <span></span></label></div>
    <label id="consent" hidden><input type="checkbox"><span></span></label>
    <p class="notice" id="runNotice"></p>`,
    button("close", "취소") + button("start", "실행하기", "run", "primary"),
  );
  const update = (ev) => {
    const changed = version !== report?.version;
    $("#runNotice").textContent = changed
      ? "평가가 변경되었습니다. 최신 이슈에서 새 작업을 열어 주세요."
      : !data.online
        ? "Reef에 연결할 수 없습니다."
        : data.busy
          ? "다른 작업이 끝나면 실행할 수 있습니다."
          : "검증에 통과해도 원본이나 운영 서비스에는 자동 반영되지 않습니다.";
    if (changed) {
      $("#consent input").checked = false;
      drawer.querySelector("[data-act=start]").disabled = true;
      return;
    }
    const count = data.loop.counts[$("#issue").value];
    const choice = $("[name=mode][value=loop]");
    choice.disabled = !count;
    if (!count && choice.checked) $("[name=mode][value=check]").checked = true;
    $("#loopCount").textContent = count
      ? "Reef의 실패 기록으로 Coral에 합성 과제 " +
        count +
        "건을 등록하고 Arena 평가와 Fin 회귀 검사를 진행합니다."
      : "이 이슈에는 도구 선택을 평가할 실패 기록이 없습니다.";
    const mode = $("[name=mode]:checked").value,
      scope = $("#scope").value;
    const prev = data.runs.find(
      (r) =>
        r.version === report.version &&
        r.key === $("#issue").value &&
        r.loop?.arena &&
        r.loop.model ===
          "Remora · " + (scope === "local" ? data.loop.models.local : data.loop.models.external) &&
        r.loop.cases.length &&
        r.loop.cases.every((c) => c.pass != null),
    );
    $("#reuseChoice").hidden = !prev;
    $("#reuseChoice span").textContent = prev ? date(prev.at) + " Arena 결과 재사용" : "";
    if ($("#reuse").value !== (prev?.id ?? "") || ev?.target?.id === "scope") $("#reuse").checked = false;
    $("#reuse").value = prev?.id ?? "";
    const ai = mode === "codex" || (mode === "loop" && scope !== "local");
    $("#loopOptions").hidden = mode !== "loop";
    $("#scopeNote").textContent =
      scope === "local"
        ? "외부 호출 없이 도구 선택을 탐색합니다. 운영 모델과 결과가 다를 수 있습니다."
        : data.loop.models.external +
          " · " +
          (scope === "proposal"
            ? "실패 시 관련 Fin 파일 하나를 Manta가 분석합니다. 수정 전후가 검증된 패치만 검토합니다."
            : "코드 전송 없이 도구 선택을 평가합니다.");
    if (ev?.target !== $("#consent input")) $("#consent input").checked = false;
    $("#consent").hidden = !ai;
    $("#consent span").textContent =
      mode === "codex"
        ? "코드와 이슈 요약을 Codex에 전달하고 계정 사용량이 발생하는 데 동의합니다."
        : (scope === "proposal" ? "합성 과제, 실패 요약, 관련 Fin 코드" : "합성 과제") +
          "를 DeepSeek에 전송하고 사용량이 발생하는 데 동의합니다.";
    drawer.querySelector("[data-act=start]").disabled =
      data.busy || !data.online || (ai && !$("#consent input").checked);
  };
  drawer.querySelectorAll("input,select").forEach((e) => (e.onchange = update));
  update();
}
function loopResult(loop) {
  if (!loop) return "";
  const { dataset: d, arena, model, trace, cases } = loop;
  const link = (href, title) =>
    `<a href="${esc(href)}" target="_blank" rel="noreferrer">${esc(title)} ${i("external", 13)}</a>`;
  return `<section class="loop-result"><strong>${esc(model)}</strong>
  <div>${d ? link("http://127.0.0.1:" + data.loop.coral + "/#" + d.id + "@" + d.version, "Coral v" + d.version + " · " + d.sha256.slice(0, 8)) : ""}
  ${arena ? link("http://127.0.0.1:" + data.loop.arena + "/?id=" + arena + "#cases", "Arena 결과") : ""}
  ${loop.parent ? link("/#runs?id=" + loop.parent, "Manta 원본 작업") : ""}
  ${trace ? link(data.reef + "/#models?trace=" + trace, "Manta 추적") : ""}</div>
  ${cases
    .map(
      (
        c,
      ) => `<details ${c.reason ? "open" : ""}><summary>${esc(c.title)} · 원본 ${c.sources.length}건 <b>${c.unsafe ? "안전 위반" : c.pass == null ? "미채점" : c.pass ? "통과" : "실패"}</b></summary>
  ${c.reason ? `<div>${esc(c.reason)} · 기대 ${esc(c.expected)} / 실제 ${esc(c.actual)}</div>` : ""}
  ${c.sources.map((id) => link(data.reef + "/#runs?id=" + String(id).padStart(4, "0"), "#" + id)).join(" ")}</details>`,
    )
    .join("")}
  <small>실패 단계에서 만든 합성 과제입니다. Fin E1 점수에는 반영되지 않습니다.</small></section>`;
}
async function showRun(id) {
  active = id;
  const x = await api("runs/" + id);
  if (active !== id) return;
  if (page === "runs") history.replaceState(null, "", "#runs?id=" + id);
  const scroll = drawer.querySelector(".inside")?.scrollTop || 0;
  const prev = drawer.open && drawer.querySelector(".timeline");
  show(
    x.title,
    `<div class="flex">${status(x.stale ? "stale" : x.status)}<span>${modeName(x)}</span></div>
    <p>${date(x.at)} · ${x.project ? "소스 " + x.version.slice(0, 12) : "평가 " + x.version + " · " + x.total + "건"}</p><div class="timeline">${x.steps
      .map(
        (s) => `<div class="step ${s.ok == null ? "waiting" : s.ok ? "pass" : "fail"}">
    <span>${i(s.ok == null ? "sync" : s.ok ? "check" : "close", 15)}</span><div>${esc(s.name)}<small>${esc(s.note || "진행 중…")}</small></div><time>${s.end ? ((s.end - s.at) / 1000).toFixed(1) + "초" : ""}</time></div>`,
      )
      .join("")}</div>
    ${x.summary ? `<p>${esc(x.summary)}</p>` : ""}
    ${loopResult(x.loop)}${x.patch ? `<h3>변경 내역</h3><pre>${esc(x.patch)}</pre>` : ""}
    ${x.status === "checked" && !x.project ? '<p class="notice">현재 코드의 회귀 검사 결과입니다. E1 통과율은 별도 평가로 확인하세요.</p>' : ""}
    ${x.stale ? '<p class="notice">검사 이후 Fin 소스가 변경되어 승인이 잠겼습니다. 최신 소스에서 다시 검증해 주세요.</p>' : x.status === "review" ? '<p class="notice">승인하면 변경 파일을 내려받을 수 있습니다. 운영 환경은 그대로 유지됩니다.</p>' : ""}
    ${x.decisionAt ? `<p>${date(x.decisionAt)} · ${labels[x.status]}</p>` : ""}`,
    x.status === "review"
      ? button("reject", "반려") +
          (x.stale
            ? x.canRepeat
              ? button("repeat", "최신 소스 재검증", "sync", "primary")
              : button("close", "닫기")
            : button("approve", "패치 승인", "check", "primary"))
      : x.status === "approved"
        ? `<a class="btn primary" href="/api/runs/${x.id}/patch">${i("download")}패치 다운로드</a>`
        : button("close", "닫기") +
          (x.status !== "running" && issue(x.key)
            ? button("new:" + x.key, "새 작업", "plus", "primary")
            : ""),
  );
  if (prev) drawer.querySelector(".inside").scrollTop = scroll;
}
let serial = 0,
  linkedRun = null;
async function openLinkedRun() {
  const id = linkedRun;
  if (!data || !id) return;
  linkedRun = null;
  if (data.runs.some((r) => r.id === id)) await showRun(id);
  else {
    drawer.close();
    notify("해당 작업 기록이 없습니다.");
  }
}
async function reload(force = true) {
  const request = ++serial,
    next = await api("state");
  if (request !== serial) return;
  const changed =
    next.fleet?.at !== data?.fleet?.at ||
    next.online !== data?.online ||
    next.report?.at !== report?.at ||
    JSON.stringify(data?.runs) !== JSON.stringify(next.runs);
  const refreshForm =
    next.busy !== data?.busy || next.online !== data?.online || next.report?.version !== report?.version;
  data = next;
  report = data.report;
  if (refreshForm && drawer.open && $("#runNotice")) $("#issue").dispatchEvent(new Event("change"));
  if (force || (changed && !drawer.open && !document.activeElement.matches("input,select"))) render();
  if (active && drawer.open && changed && drawer.querySelector(".waiting")) await showRun(active);
  await openLinkedRun();
}
function navigate() {
  const [p, params] = location.hash.slice(1).split("?");
  linkedRun = p === "runs" ? new URLSearchParams(params).get("id") : null;
  page = Object.hasOwn(names, p) ? p : "ecosystem";
  document.title = "Tide · " + names[page];
  query = filter = "";
  document.body.classList.remove("menu");
  if (!linkedRun) drawer.close();
  active = null;
  if (data) {
    render();
    void openLinkedRun().catch(() => notify("작업 기록을 읽을 수 없습니다."));
  }
  window.scrollTo(0, 0);
}
drawer.onclose = () => {
  if (drawer.open) return;
  if (location.hash.startsWith("#runs?id=")) history.replaceState(null, "", "#runs");
  if (drawer.querySelector("#toast")) document.body.append($("#toast"));
  active = null;
  if (data) render();
};
document.addEventListener("click", async (event) => {
  if (event.target.closest("#side a")) document.body.classList.remove("menu");
  const btn = event.target.closest("[data-act]");
  if (!btn || sending) return;
  const [action, id] = btn.dataset.act.split(":");
  try {
    if (action === "menu") return document.body.classList.toggle(innerWidth <= 850 ? "menu" : "collapsed");
    if (action === "close") return drawer.close();
    if (action === "period") {
      windowSize = Number(id);
      render();
      return;
    }
    if (action === "scope") {
      drawer.querySelectorAll(".scope button").forEach((b) => b.classList.toggle("on", b === btn));
      drawer
        .querySelectorAll("[data-scope]")
        .forEach((a) => (a.hidden = id !== "0" && a.dataset.scope !== id));
      return;
    }
    if (action === "service") {
      const detail = serviceDetail(data, id, { date, esc, openLink, button });
      if (detail) show(detail.title, detail.body, detail.actions);
      return;
    }
    if (action === "jump") {
      const target = document.getElementById(id);
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "start" });
      return;
    }
    if (action === "issue") return showIssue(issue(id));
    if (action === "new") return newRun(id);
    if (action === "run") return await showRun(id);
    sending = true;
    btn.disabled = true;
    if (action === "sync") {
      await api("sync", {});
      await reload();
      notify("서비스 점검과 Reef 동기화를 마쳤습니다.");
    } else if (action === "check") {
      const result = await api("checks", { project: id });
      await reload();
      await showRun(result.id);
    } else if (action === "repeat") {
      const result = await api("runs", { repeat: active });
      await reload();
      await showRun(result.id);
    } else if (action === "start") {
      const result = await api("runs", {
        key: $("#issue").value,
        version: report.version,
        mode: $("[name=mode]:checked").value,
        consent: $("#consent input").checked,
        scope: $("#scope").value,
        reuse: $("#reuse").checked ? $("#reuse").value : undefined,
        model: data.loop.models.external,
      });
      await reload();
      await showRun(result.id);
    } else if (action === "approve" || action === "reject") {
      await api("runs/" + active + "/decision", { decision: action });
      await reload();
      await showRun(active);
    }
  } catch (e) {
    if (action === "approve" && active) await showRun(active).catch(() => {});
    notify(e.message);
    if (action === "sync") await reload().catch(() => {});
  } finally {
    sending = false;
    btn.disabled = false;
  }
});
window.onhashchange = navigate;
navigate();
async function poll() {
  try {
    await reload(false);
  } catch {
    notify("Tide 연결을 확인하세요.");
  }
  setTimeout(poll, data?.busy || !report ? 1500 : 4000);
}
poll();
