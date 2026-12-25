import type { Hop } from "./routes";
export type Link = {
  spanId: string;
  parentSpanId?: string;
  actionId: string;
  approvalId: string;
  targetId: string;
  action: "dial" | "booking" | "meeting";
  policyVersion: number;
  startedAt: number;
  evidenceId?: string;
};

export const uuid = (s: unknown): s is string =>
  typeof s === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(s);

export function parseLink(input: unknown, phase: string, result: string, ms: number): Link | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const { spanId, parentSpanId, actionId, approvalId, targetId, action, policyVersion, startedAt, evidenceId } =
    input as Link;
  if (
    !["approval", "dispatch", "verification", "delivery"].includes(phase) ||
    !uuid(spanId) ||
    !uuid(actionId) ||
    !uuid(approvalId) ||
    !uuid(targetId) ||
    !["dial", "booking", "meeting"].includes(action) ||
    !Number.isSafeInteger(policyVersion) ||
    policyVersion < 1 ||
    !Number.isSafeInteger(startedAt) ||
    startedAt < 0 ||
    startedAt + ms > 8640000000000000
  )
    return null;
  if (
    phase === "approval"
      ? parentSpanId !== undefined
      : !uuid(parentSpanId) || parentSpanId.toLowerCase() === spanId.toLowerCase()
  )
    return null;
  const proof = phase === "verification" || phase === "delivery";
  if (evidenceId !== undefined && (!proof || !uuid(evidenceId))) return null;
  if (proof && result === "ok" && !evidenceId) return null;
  return {
    spanId: spanId.toLowerCase(),
    parentSpanId: parentSpanId?.toLowerCase(),
    actionId: actionId.toLowerCase(),
    approvalId: approvalId.toLowerCase(),
    targetId: targetId.toLowerCase(),
    action,
    policyVersion,
    startedAt,
    evidenceId: evidenceId?.toLowerCase(),
  };
}

export type Sample = {
  requestIds?: string[];
  hops?: Hop[];
  runId?: string;
  outcome?: "turn_finished" | "verified" | "incomplete" | "unknown_effect";
  waitMs?: number;
  graph?: { runId: string; planRev: number; operationId: string; attemptId: string };
  usage?: { tokens: number; model_attempts: number; tool_calls: number; stopped: string | null };
  source?: "manta";
  backend?: string;
  tool?: string;
  cached?: number;
  metric?: string;
  passed?: number;
  total?: number;
  build?: string;
  link?: Link;
  trace: string;
  at: number;
  phase: string;
  result: string;
  ms: number;
  model?: string;
  http?: number;
  headersMs?: number;
  firstMs?: number;
  input?: number;
  output?: number;
  available?: number;
  calls?: number;
  finish?: string;
};

export const bookingPhases = ["fin_lookup", "fin_watch", "fin_signal", "fin_stock", "fin_proposal", "fin_consent", "fin_dial", "fin_call", "fin_receipt", "fin_replan"];
export const finRoles = ["fin_plan", "fin_review", "fin_execute", ...bookingPhases];

export function event(data: unknown): Sample | null {
  if (!data || typeof data !== "object") return null;
  const { trace, phase, result, ms, link } = data as Sample;
  if (
    !uuid(trace) ||
    ![...finRoles, "lookup", "tool", "approval", "dispatch", "verification", "watch", "delivery"].includes(phase) ||
    !["ok", "rejected", "failed", "cancelled", "timeout", "missing"].includes(result) ||
    !Number.isSafeInteger(ms) ||
    ms < 0 ||
    ms > 86400000
  )
    return null;
  const sample = { trace: trace.toLowerCase(), at: Date.now(), phase, result, ms };
  if (link === undefined) return phase === "delivery" ? null : sample;
  const valid = parseLink(link, phase, result, ms);
  return valid ? { ...sample, link: valid } : null;
}
