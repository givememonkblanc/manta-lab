import {
  $,
  esc,
  t,
  taskNames,
  taskIcon,
  phases,
  phasesPairs,
  names,
  namesPairs,
  metrics,
  metricsPairs,
  events,
  fmt,
  date,
  idText,
  deliveries,
  approvals,
  statusBadge,
} from "./ui.js";

const needsReview = (r) => !r.nextStep && (r.diagnosis !== "clear" || r.proof !== "supported");
function agentMatch(r, signal, tool) {
  if (!signal) return true;
  if (signal === "after_review") return needsReview(r);
  if (signal === "with_rejection") return r.rejected.length && !r.nextStep;
  if (signal === "proof_conflict") return r.proof === "conflict";
  if (signal === "proof_unknown") return r.proof === "unknown";
  if (signal === "delivery_missing") return r.delivery === "omitted";
  if (signal.startsWith("dx-")) return r.diagnosis === signal.slice(3);
  if (signal.startsWith("step-")) return r.nextStep === signal.slice(5);
  if (signal === "missingStep") return !!r.nextStep;
  if (signal === "rejected" && tool) return r.rejected.includes(tool);
  if (signal === "repeat" && tool)
    return r.tools.some((item, i) => item === tool && item !== "other" && r.tools[i + 1] === item && r.tools[i + 2] === item);
  if (signal === "repeat") return r.longestRepeat >= 3;
  if (signal === "approvalGap") return !!r.approvalGaps.length;
  if (signal === "noTools") return !r.tools.length;
  return r.flags.includes(signal);
}

function matches(row, mode, filter, task, scope) {
  if (mode === "models")
    return (
      (!task || row.phase === task) &&
      (!filter || (filter === "review" ? row.result !== "ok" : row.result === filter))
    );
  if (mode !== "fin")
    return (!scope || row.task === scope) && (!task || row.tools.includes(task)) && agentMatch(row, filter, task);
  if (task && row.task !== task) return false;
  switch (filter) {
    case "":
      return true;
    case "grade_failed":
      return ["failed", "unsafe"].includes(row.grade);
    case "grade_passed":
      return row.grade === "passed";
    case "grade_unsafe":
      return row.grade === "unsafe";
    case "grade_reached":
      return row.reached && row.grade !== "passed";
    case "review":
      return row.flags.length > 0 || row.grade === "unsafe" || row.grade === "failed";
    case "silent":
      return row.missingAlert;
    case "miss":
      return !row.reached;
    default:
      return row.flags.includes(filter);
  }
}

function columnLabels(mode, graded) {
  switch (mode) {
    case "models":
      return [
        t("Record ID", "기록 ID"),
        t("Phase", "단계"),
        t("Status", "관측 상태"),
        t("Duration", "경과 시간"),
        t("First token", "첫 출력"),
        t("Model · Tool · KPI", "모델 · 도구 · KPI"),
        t("Recorded", "수집 시각"),
        "",
      ];
    case "fin":
      return [
        t("Run ID", "실행 ID"),
        t("Task", "업무"),
        graded ? t("E1 Grade", "E1 채점") : t("Status", "관측 상태"),
        t("Duration", "경과 시간"),
        t("Model calls", "모델 요청"),
        t("Last event", "마지막 이벤트"),
        t("Recorded", "수집 시각"),
        "",
      ];
    case "outcomes":
      return [
        t("Run ID", "실행 ID"),
        t("Task", "업무"),
        t("Evidence", "결과 근거"),
        t("Approval", "승인 기록"),
        t("Final reply", "최종 답변"),
        t("Required path", "필수 경로"),
        t("Rejected", "거절"),
        "",
      ];
    default:
      return [
        t("Run ID", "실행 ID"),
        t("Task", "업무"),
        mode === "causes" ? t("Diagnosis", "주요 진단") : t("Path check", "경로 점검"),
        t("Tool calls", "도구 호출"),
        t("Rejected", "거절"),
        t("Max repeat", "최장 연속 호출"),
        t("Duration", "경과 시간"),
        "",
      ];
  }
}

function rowCells(r, mode) {
  switch (mode) {
    case "outcomes":
      return [
        approvals[r.approval],
        deliveries[r.delivery],
        r.nextStep ? t("Missed", "미도달") : t("Reached", "도달"),
        r.rejected.length + t("", "회"),
      ];
    case "fin":
      return [fmt(r.ms), r.responses.length + t("", "회"), events[r.events.at(-1)] || "—", date(r.at)];
    case "models":
      return [
        r.phase === "kpi" ? "—" : fmt(r.ms),
        fmt(r.firstMs),
        r.metric ? metrics[r.metric] + " " + r.passed + "/" + r.total : r.tool || r.model || r.backend || "—",
        date(r.at),
      ];
    default:
      return [
        r.tools.length + t("", "회"),
        r.rejected.length + t("", "회"),
        r.longestRepeat >= 2 ? r.repeatTool + " · " + r.longestRepeat + t("x", "회") : "—",
        fmt(r.ms),
      ];
  }
}

function rowHtml(r, mode) {
  const model = mode === "models";
  const cells = rowCells(r, mode)
    .map((text, i) => {
      const time = i === 3 && (model || mode === "fin");
      return `<td${time ? ' class="mono"' : ""}>${esc(text)}</td>`;
    })
    .join("");
  return `<tr tabindex="0" data-id="${r.id}" aria-label="${t(`Open details for ${idText(r.id)}`, `${idText(r.id)} 상세 열기`)}">
    <td class="mono">${idText(r.id)}</td><td>${model ? phases[r.phase] : taskIcon(r.task) + taskNames[r.task]}</td>
    <td>${statusBadge(r, mode)}</td>${cells}<td class="chev">›</td></tr>`;
}

export function renderTable(current, mode, page, graded) {
  const limit = 12;
  const task = $("task").value,
    filter = $("result").value,
    scope = $("scope").value;
  const query = $("runSearch").hidden ? "" : $("runSearch").value.trim().replace(/^#/, "");
  const filtered = current.filter(
    (r) => (!query || idText(r.id).slice(1).includes(query)) && matches(r, mode, filter, task, scope),
  );
  page = Math.max(0, Math.min(page, Math.ceil(filtered.length / limit) - 1));
  const start = page * limit;
  $("count").textContent = filtered.length;
  const columns = columnLabels(mode, graded);
  $("columns").innerHTML = "<tr>" + columns.map((label) => "<th>" + label + "</th>").join("") + "</tr>";
  const empty = current.length
    ? t("No matching records.", "조건에 맞는 기록이 없습니다.")
    : mode === "models"
      ? t("No records received yet. <a href='#connect'>View connection settings →</a>", "아직 수신한 기록이 없습니다. <a href='#connect'>연결 설정 보기 →</a>")
      : t("No run logs available. <a href='#connect'>View connection settings →</a>", "읽을 실행 로그가 없습니다. <a href='#connect'>연결 설정 보기 →</a>");
  $("rows").innerHTML =
    filtered
      .slice(start, start + limit)
      .map((r) => rowHtml(r, mode))
      .join("") || '<tr><td class="empty" colspan="8">' + empty + "</td></tr>";
  $("range").textContent = filtered.length
    ? t(`${start + 1}–${Math.min(start + limit, filtered.length)} of ${filtered.length}`, `${start + 1}–${Math.min(start + limit, filtered.length)} / ${filtered.length}건`)
    : t("0 items", "0건");
  $("prev").disabled = !page;
  $("next").disabled = start + limit >= filtered.length;
  $("download").disabled = !filtered.length;
  return { page, filtered };
}

export function downloadCsv(mode, data, filtered) {
  const fin = mode !== "models",
    agents = fin && mode !== "fin",
    compare = mode === "compare";
  const view = agents ? "agents" : mode;
  const records = compare
    ? data.comparison.pairs.map((p) => ({
        baseVersion: data.comparison.baseVersion,
        currentVersion: data.comparison.currentVersion,
        collectorChanged: data.comparison.collectorChanged,
        matched: data.comparison.matched,
        ...p,
      }))
    : filtered;
  const keys = compare
    ? Object.keys(records[0])
    : fin
      ? ["id", "at", "task", "ms", "reached", "issue", "flags", "responses", "tools", "rejected", "events"]
      : [
          "id",
          "trace",
          "at",
          "phase",
          "result",
          "ms",
          "model",
          "http",
          "headersMs",
          "firstMs",
          "input",
          "output",
          "available",
          "calls",
          "finish",
          "source",
          "backend",
          "cached",
          "tool",
          "metric",
          "passed",
          "total",
          "build",
        ];
  if (fin && !compare && data.fin.score) keys.push("grade");
  if (fin && !compare) keys.push("diagnosis", "proof", "delivery", "approval");
  if (agents && !compare) keys.push("nextStep", "approvalGaps", "longestRepeat", "repeatTool");
  const field = (v) => {
    let s = Array.isArray(v) ? v.join(" ") : String(v ?? "");
    if (/^[=+@-]/.test(s)) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  };
  const blob = new Blob(
    [
      "\ufeff",
      keys.join(","),
      "\r\n",
      records
        .map((r) => keys.map((k) => field(k === "at" ? new Date(r.at).toISOString() : r[k])).join(","))
        .join("\r\n"),
    ],
    { type: "text/csv;charset=utf-8" },
  );
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "llmops-" + (compare ? "compare" : view) + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// Use the collection order, including attempts that share a timestamp.
// A later successful turn does not erase failures or prove a tool recovered.
export function traceGroups(rows) {
  const grouped = new Map();
  for (const r of rows) {
    if (!grouped.has(r.trace)) grouped.set(r.trace, []);
    grouped.get(r.trace).push(r);
  }
  return Array.from(grouped, ([id, events]) => {
    events.sort((a, b) => a.id - b.id);
    const last = events.at(-1);
    const issues = events.filter((r) => r.result !== "ok" || r.hops?.some(h => h.result !== "ok") || ["incomplete", "unknown_effect"].includes(r.outcome));
    const turn = events.findLast((r) => r.phase === "turn");
    const label =
      events.find((r) => r.model)?.model ||
      (last.phase === "kpi" ? "KPI · " + last.build.slice(0, 8) : last.backend || phases[last.phase]);
    const search = [
      id,
      label,
      ...events.flatMap((r) => [
        idText(r.id),
        r.model,
        r.tool,
        r.backend,
        ...(phasesPairs[r.phase] || []),
        ...(metricsPairs[r.metric] || []),
        r.build,
        r.runId,
        ...(r.requestIds || []),
        ...(r.hops || []).flatMap(h => [h.service, h.model, h.http, h.result, ...(namesPairs[h.result] || [])]),
        ...(namesPairs[r.result] || []),
      ]),
    ]
      .join(" ")
      .toLowerCase();
    return { id, events, issues, last, turn, label, search };
  }).sort((a, b) => b.last.id - a.last.id);
}

export function traceSelection(groups, query, review, selected) {
  const term = query.trim().toLowerCase();
  const matched = groups.filter((g) => (!review || g.issues.length) && g.search.includes(term));
  return { matched, active: matched.find((g) => g.id === selected) || matched[0] };
}
