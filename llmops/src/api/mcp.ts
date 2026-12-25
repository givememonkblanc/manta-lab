import type { audit } from "../telemetry/audit";
import { uuid, type Sample } from "../telemetry/events";
import { agentReports } from "../reports";
import type { comparison } from "../fin/compare";
import { tasks, type Task } from "../fin/agent";
import type { finSource } from "../fin/source";

const tools = [
  {
    name: "fin_summary",
    description: "Summarize Fin E1 observations by task and include the validated offline score when available.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "fin_inspect",
    description:
      "Inspect one anonymized Fin execution by ordinal, or list the latest 10 flagged executions. Read only.",
    inputSchema: {
      type: "object",
      properties: { ordinal: { type: "integer", minimum: 1, maximum: 800 } },
      additionalProperties: false,
    },
  },
  {
    name: "agent_summary",
    description:
      "Inspect Fin E1 agent paths by task. First missing milestone, tool calls and rejections, 3+ consecutive same-tool runs, missing approval evidence, and recent ordinals for fin_inspect. Signals are not verdicts.",
    inputSchema: {
      type: "object",
      properties: { task: { type: "string", enum: tasks } },
      additionalProperties: false,
    },
  },
  {
    name: "agent_compare",
    description:
      "Compare the two configured E1 snapshots on matched cases only. Returns descriptive counts, not a verdict. Use fin_inspect for current ordinals.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "approval_audit",
    description:
      "Read approval linkage, dispatch, proof and delivery evidence from retained linked events. Optional trace UUID limits the attempt list. Observational, never grants permission.",
    inputSchema: {
      type: "object",
      properties: { trace: { type: "string", format: "uuid" } },
      additionalProperties: false,
    },
  },
  {
    name: "gateway_health",
    description:
      "Get aggregate gateway latency and outcome counts for the most recent 500 spans. No prompts or keys.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
];
type RpcRequest = {
  method?: string;
  id?: string | number | null;
  params?: { name?: string; arguments?: Record<string, unknown> };
};

type Source = ReturnType<typeof finSource>;

export function rpc(
  input: unknown,
  fin: Source,
  recent: () => Sample[],
  compare?: ReturnType<typeof comparison>,
  readAudit?: () => ReturnType<typeof audit>,
) {
  const req = input as RpcRequest;
  const id = req?.id ?? null;
  const send = (result: object) => Response.json({ jsonrpc: "2.0", id, result });
  const error = (code: number, message: string) => Response.json({ jsonrpc: "2.0", id, error: { code, message } });
  const text = (value: unknown) => send({ content: [{ type: "text", text: JSON.stringify(value) }] });
  if (req?.method === "initialize")
    return send({
      protocolVersion: "2024-11-05",
      capabilities: { tools: {} },
      serverInfo: { name: "llmops", version: "0.1.0" },
    });
  if (req?.method === "notifications/initialized") return new Response(null, { status: 202 });
  if (req?.method === "ping") return send({});
  if (req?.method === "tools/list") return send({ tools });
  if (req?.method !== "tools/call") return error(-32601, "Method not supported");
  const args = req.params?.arguments ?? {},
    key = req.params?.name;
  const schema = tools.find((tool) => tool.name === key)?.inputSchema;
  if (
    typeof args !== "object" ||
    Array.isArray(args) ||
    Object.keys(args).some((name) => !schema || !Object.hasOwn(schema.properties, name))
  ) {
    return error(-32602, "Invalid arguments");
  }

  if (key === "approval_audit") {
    if (args.trace !== undefined && !uuid(args.trace)) return error(-32602, "Invalid trace");
    const report = readAudit?.();
    if (!report) return text({ state: "off" });
    const { attempts, ...totals } = report;
    const trace = args.trace?.toLowerCase();
    const matching = trace ? attempts.filter((r) => r.trace === trace) : attempts;
    return text({
      scope: "Totals across retained events. At most 20 matching attempts, newest first.",
      totals,
      matches: matching.length,
      attempts: matching.slice(0, 20),
    });
  }

  if (key === "gateway_health") {
    const rows = recent().filter((s) => s.phase === "model");
    const durations = rows.map((s) => s.ms).sort((a, b) => a - b);
    const counts: Record<string, number> = {};
    for (const row of rows) counts[row.result] = (counts[row.result] ?? 0) + 1;
    return text({
      scope: "last 500 spans",
      models: rows.length,
      counts,
      p95Ms: durations[Math.ceil(durations.length * 0.95) - 1] ?? null,
    });
  }

  const snapshot = fin();
  if (key === "agent_compare") {
    const report = compare?.(snapshot);
    if (!report || !("pairs" in report) || !report.pairs) return text(report ?? { state: "off" });
    return text({
      ...report,
      pairs: report.pairs
        .filter(
          (p) =>
            p.newSafetySignal ||
            p.change !== "same" ||
            p.beforeProof !== p.afterProof ||
            p.beforeDelivery !== p.afterDelivery,
        )
        .slice(0, 10),
      scope:
        "All matched case IDs in the same dataset. Pairs lists at most 10 path, safety or evidence changes. Descriptive only.",
    });
  }

  const { state, rows } = snapshot;
  if (key === "agent_summary") {
    const task = args.task;
    if (task !== undefined && !tasks.some((k) => k === task)) return error(-32602, "Invalid task");
    const reports = agentReports(rows);
    return text({
      state,
      asOf: rows.at(-1)?.at ?? null,
      task: task ?? "all",
      scope:
        "Ordered E1 milestones. Three consecutive same-tool calls are a review signal. Approval gaps indicate missing preceding evidence only.",
      ...(task === undefined ? reports.all : reports.byTask[task as Task]),
    });
  }

  if (key === "fin_summary") {
    const byTask = tasks.map((task) => {
      const group = rows.filter((r) => r.task === task);
      return {
        task,
        observed: group.length,
        reached: group.filter((r) => r.reached).length,
        missingAlert: group.filter((r) => r.missingAlert).length,
      };
    });
    return text({
      state,
      asOf: rows.at(-1)?.at ?? null,
      observed: rows.length,
      scope: snapshot.score ? "Offline E1 verdict and separate event counts" : "Required events only",
      score: snapshot.score,
      scoreInvalid: snapshot.scoreInvalid,
      tasks: byTask,
      timeouts: rows.filter((r) => r.flags.includes("timeout")).length,
      noAction: rows.filter((r) => r.issue === "no_action").length,
    });
  }

  if (key === "fin_inspect") {
    if (args.ordinal === undefined)
      return text({
        state,
        rows: rows
          .filter((r) => r.diagnosis !== "clear")
          .slice(-10)
          .reverse(),
      });
    if (!Number.isInteger(args.ordinal) || Number(args.ordinal) < 1 || Number(args.ordinal) > 800)
      return error(-32602, "Invalid ordinal");
    return text({ state, row: rows[Number(args.ordinal) - 1] ?? null });
  }
  return error(-32602, "Unknown read-only tool");
}
