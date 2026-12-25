import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { uuid } from "./events";
import type { store } from "./store";

const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const outcomes = new Set([
  "ok", "empty", "invalid", "truncated", "cancelled", "upstream_error", "interrupted",
  "invalid_response", "unexpected_response_type", "engine_unavailable", "runtime_unavailable",
  "context_length_exceeded", "tokenizer_unavailable", "provider_cooldown", "allocation_unavailable",
  "generation_timeout", "queue_full", "queue_timeout", "queue_cancelled",
  "quality_invalid", "quality_incomplete", "quality_truncated", "quality_missing_tool", "quality_empty", "quality_json", "quality_schema", "quality_tool_policy", "quality_unknown_tool", "quality_arguments", "blocked_response", "verification_limit",
  "quality_arithmetic", "quality_fact", "quality_intent", "quality_semantic", "quality_uncertain", "review_pass", "review_fail", "review_unknown", "review_invalid", "review_unavailable", "review_context_missing", "review_limit",
]);

// Only persist allowlisted attempt fields. Unit identity comes from journald, never the message.
export function parseRoute(line: string) {
  if (line.length > 16384) return;
  try {
    const { _SYSTEMD_USER_UNIT: unit, MESSAGE } = JSON.parse(line);
    const service = unit === "remora.service" ? "Remora" : unit === "manta-serve.service" ? "Serve" : null;
    if (!service || typeof MESSAGE !== "string") return;
    const r = JSON.parse(MESSAGE);
    if (!uuid(r.trace) || !uuid(r.requestId) || !count(r.at) || !count(r.attemptMs) ||
        !count(r.http) || r.http < 100 || r.http > 599 || !count(r.attempt) || r.attempt < 1 ||
        typeof r.model !== "string" || !/^[A-Za-z0-9_.:/-]{1,160}$/.test(r.model)) return;
    return {
      trace: r.trace.toLowerCase(), requestId: r.requestId.toLowerCase(), service,
      model: r.model as string, at: r.at, ms: r.attemptMs, attempt: r.attempt, http: r.http,
      result: outcomes.has(r.outcome) ? String(r.outcome) : "unknown",
    };
  } catch { return; }
}

export type Hop = NonNullable<ReturnType<typeof parseRoute>>;

export function followRoutes(db: ReturnType<typeof store>) {
  let stopped = false, listening = false;
  let retry: ReturnType<typeof setTimeout>;
  function follow() {
    const child = spawn("journalctl", [
      "--user", "-u", "remora.service", "-u", "manta-serve.service", "--no-pager",
      "-n", "2000", "--follow", "-o", "json", "--output-fields=_SYSTEMD_USER_UNIT,MESSAGE",
    ], { stdio: ["ignore", "pipe", "ignore"] });
    child.once("spawn", () => { listening = true; });
    const lines = createInterface({ input: child.stdout });
    lines.on("line", line => {
      const hop = parseRoute(line);
      if (stopped || !hop) return;
      try { db.addHop(hop); } catch { console.warn("Reef could not store a route attempt"); }
    });
    child.on("error", () => console.warn("Reef could not open the local journal"));
    child.once("close", () => {
      listening = false;
      if (!stopped) retry = setTimeout(() => { close = follow(); }, 10000);
    });
    return () => { lines.close(); child.kill(); };
  }
  let close = follow();
  return { listening: () => listening, stop() { stopped = true; clearTimeout(retry); close(); } };
}
