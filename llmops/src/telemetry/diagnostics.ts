import type { Hop } from "./routes";

function category(h: Hop) {
  if (h.result === "cancelled" || h.http === 499) return "cancelled";
  if (h.http === 401 || h.http === 403) return "credentials";
  if (h.http === 429 || ["queue_full", "provider_cooldown", "allocation_unavailable"].includes(h.result))
    return "capacity";
  if (h.http === 504 || h.http === 408 || h.result.endsWith("_timeout")) return "timeout";
  if (h.result === "empty") return "empty";
  if (["truncated", "interrupted"].includes(h.result)) return "stream";
  if (["invalid", "invalid_response", "unexpected_response_type"].includes(h.result)) return "format";
  if (h.http >= 400 && h.http < 500) return "request";
  if (h.service === "Serve" && (h.http >= 500 || h.result === "engine_unavailable")) return "engine";
  // A missing Serve record cannot prove that the gateway itself failed.
  return "unresolved";
}

const failed = (h: Hop) => h.result !== "ok" || h.http >= 400;

// Group by transport request, not by turn: a tool loop can contain several independent requests.
export function diagnostics(hops: Hop[]) {
  const requests = new Map<string, Hop[]>();
  for (const h of hops) {
    const key = h.trace + "/" + h.requestId;
    const group = requests.get(key) ?? [];
    group.push(h);
    requests.set(key, group);
  }
  const problems = [];
  let succeeded = 0,
    cancelled = 0,
    recovered = 0,
    incomplete = 0;
  let lastSuccess: Hop | undefined;
  for (const group of requests.values()) {
    const gateway = group.filter((h) => h.service === "Remora").sort((a, b) => a.attempt - b.attempt);
    const last = gateway.at(-1);
    const bad = gateway.find(failed) ?? group.find(failed);
    if (!last) incomplete++;
    if (!bad) {
      if (last) {
        succeeded++;
        if (!lastSuccess || last.at > lastSuccess.at) lastSuccess = last;
      }
      continue;
    }
    const cause = group.find((h) => h.service === "Serve" && h.model === bad.model && failed(h)) ?? bad;
    const kind = category(cause);
    if (kind === "cancelled") {
      cancelled++;
      continue;
    }
    const restored = !!last && last.attempt > bad.attempt && !failed(last);
    if (restored) recovered++;
    problems.push({ ...cause, kind, recovered: restored });
  }
  problems.sort((a, b) => b.at - a.at);
  return {
    requests: requests.size,
    succeeded,
    cancelled,
    incomplete,
    recovered,
    affected: problems.length,
    latest: problems.slice(0, 8),
    lastSuccess,
  };
}
