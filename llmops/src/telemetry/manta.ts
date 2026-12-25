import { lstatSync, readFileSync, readdirSync, renameSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { uuid, type Sample } from "./events";
import type { store } from "./store";

const metrics = ["coding", "recovery", "permission", "duplicate_free", "verification", "commit"];
const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const label = (v: unknown) => (typeof v === "string" && /^[A-Za-z0-9_.:/-]{1,100}$/.test(v) ? v : "other");

function decode(raw: string, trace: string): Sample[] | null {
  const data = JSON.parse(raw);
  if (
    data?.trace !== trace ||
    ![undefined, 1, 2].includes(data.version) ||
    !["native", "agy-acp", "codex-app", "ide-agy", "eval"].includes(data.backend) ||
    !Array.isArray(data.spans) ||
    !data.spans.length ||
    data.spans.length > 10000
  )
    return null;
  const rows: Sample[] = [];
  for (const s of data.spans) {
    if (
      !s ||
      !count(s.at) ||
      s.at > 8640000000000000 ||
      !count(s.ms) ||
      (!["ok", "failed", "rejected", "cancelled", "missing", "timeout"].includes(s.result) &&
        !(data.version === 2 && s.phase === "tool" && s.result === "blocked"))
    )
      return null;
    const row: Sample = {
      trace,
      at: s.at,
      phase: s.phase,
      result: s.result,
      ms: s.ms,
      source: "manta",
      backend: data.backend,
    };
    if (data.backend === "eval") {
      if (
        s.phase !== "kpi" ||
        !metrics.includes(s.metric) ||
        !count(s.passed) ||
        !count(s.total) ||
        !s.total ||
        s.passed > s.total ||
        typeof s.build !== "string" ||
        !/^[a-f0-9]{64}$/.test(s.build)
      )
        return null;
      row.metric = s.metric;
      row.passed = s.passed;
      row.total = s.total;
      row.build = s.build;
    } else if (["model", "turn"].includes(s.phase)) {
      if (s.model !== undefined) row.model = label(s.model);
      for (const key of ["input", "output", "cached", "available", "calls"] as const) {
        if (count(s[key])) row[key] = s[key];
      }
    } else if (s.phase === "tool" || s.phase === "verification") {
      row.tool = label(s.tool);
    } else if (s.phase !== "recovery") return null;
    if (data.version === 2 && data.backend === "native") {
      if (s.phase === "model" && s.requestIds !== undefined) {
        if (!Array.isArray(s.requestIds) || s.requestIds.length > 32 || !s.requestIds.every(uuid)) return null;
        row.requestIds = [...new Set<string>(s.requestIds.map((id: string) => id.toLowerCase()))];
      }
      if (s.runId !== undefined) {
        if (!uuid(s.runId)) return null;
        row.runId = s.runId;
      }
      if (s.phase === "turn" && s.outcome !== undefined) {
        if (!row.runId || !["turn_finished", "verified", "incomplete", "unknown_effect"].includes(s.outcome)) return null;
        row.outcome = s.outcome;
        const u = s.usage;
        if (!u || !count(u.tokens) || !count(u.model_attempts) || !count(u.tool_calls) ||
            ![null, "tokens", "model_attempts", "tool_calls", "deadline"].includes(u.stopped)) return null;
        row.usage = { tokens: u.tokens, model_attempts: u.model_attempts, tool_calls: u.tool_calls, stopped: u.stopped };
      }
      if (s.phase === "tool" && s.graph !== undefined) {
        const g = s.graph;
        if (!g || !uuid(g.runId) || !uuid(g.operationId) || !uuid(g.attemptId) ||
            !count(g.planRev) || g.planRev === 0 || !count(s.waitMs)) return null;
        row.graph = { runId: g.runId, operationId: g.operationId, attemptId: g.attemptId, planRev: g.planRev };
        row.waitMs = s.waitMs;
      }
    }
    rows.push(row);
  }
  return rows;
}

// Producers rename completed batches into a private local directory. Delete after SQLite commit only.
export function drainManta(dir: string, db: ReturnType<typeof store>) {
  let files: string[];
  try {
    files = readdirSync(dir);
  } catch {
    return;
  }
  let budget = 64;
  for (const name of files) {
    if (!name.endsWith(".json") || !uuid(name.slice(0, -5))) continue;
    if (!budget--) break;
    const path = join(dir, name);
    try {
      const stat = lstatSync(path);
      if (!stat.isFile()) continue;
      let rows = null;
      if (stat.size <= 4 * 1024 * 1024) {
        try {
          rows = decode(readFileSync(path, "utf8"), name.slice(0, -5));
        } catch (e) {
          if (!(e instanceof SyntaxError)) throw e;
        }
      }
      if (!rows) {
        renameSync(path, path + ".invalid");
        continue;
      }
      db.addManta(rows);
      unlinkSync(path);
    } catch {
      // A transient read, commit or unlink failure is retried on the next poll.
      console.warn("Reef could not import a Manta trace");
    }
  }
}
