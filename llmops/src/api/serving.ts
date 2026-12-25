import { readFileSync } from "node:fs";

// Reef can read aggregate serving counters. Only the local server sees the key.
export function servingMonitor(env: Record<string, string | undefined>) {
  const port = Number(env.LLMOPS_SERVE_PORT);
  const file = env.LLMOPS_SERVE_TOKEN_FILE;
  if (!file || !Number.isInteger(port) || port < 1 || port > 65535) return;
  return async () => {
    const token = readFileSync(file, "utf8").trim();
    const response = await fetch("http://127.0.0.1:" + port + "/metrics", {
      headers: { Authorization: "Bearer " + token },
      redirect: "error",
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) throw new Error("Manta Serve unavailable");
    const data = (await response.json()) as { models: Record<string, unknown>[] };
    return data.models.map((m) => {
      if (typeof m.id !== "string" || !/^[A-Za-z0-9_.:/-]{1,100}$/.test(m.id)) throw new Error("Invalid model");
      const counts: Record<string, number> = {};
      for (const key of [
        "active",
        "parallel",
        "waiting",
        "queue",
        "completed",
        "failed",
        "timedOut",
        "cancelled",
        "rejected",
        ...["adaptiveSimple", "adaptiveQuality", "semanticReviews", "semanticLocal", "semanticReused", "semanticDisagreements", "semanticUnresolved", "qualityChecked", "qualityRejected", "qualityRetries", "qualityRecovered", "qualityRetryMs"].filter((key) => Object.hasOwn(m, key)),
      ]) {
        const value = m[key];
        if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
          throw new Error("Invalid counter");
        counts[key] = value;
      }
      return { id: m.id, ready: m.ready === true, ...counts };
    });
  };
}
