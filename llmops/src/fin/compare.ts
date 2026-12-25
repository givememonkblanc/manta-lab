import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { finSource } from "./source";
import { caseKey, type Rows, type Snapshot } from "./observations";

function build(dir?: string) {
  if (!dir) return;
  try {
    const frozen = existsSync(join(dir, "frozen.sha256"));
    const sources = existsSync(join(dir, "sources.sha256"));
    const file = frozen ? "frozen.sha256" : sources ? "sources.sha256" : "manifest.sha256";
    const manifest = readFileSync(join(dir, file), "utf8");
    const entries = new Set(manifest.split("\n"));
    function verified(name: string) {
      const path = join(dir!, frozen || sources ? "candidate" : "", name);
      const digest = Bun.SHA256.hash(readFileSync(path), "hex");
      if (!entries.has(digest + "  " + (frozen ? "candidate/" : "") + name)) return;
      return digest;
    }
    const dataset = verified("eval/fin-hard-v1/manifest.json");
    const collector = verified("scripts/measure-hard-e1.ts");
    if (!dataset || !collector) return;
    return { version: Bun.SHA256.hash(manifest, "hex").slice(0, 12), dataset, collector };
  } catch {
    return;
  }
}

function metrics(rows: Rows) {
  const times = rows.map((r) => r.ms).sort((a, b) => a - b);
  return {
    complete: rows.filter((r) => !r.nextStep).length,
    timeouts: rows.filter((r) => r.flags.includes("timeout")).length,
    calls: rows.reduce((n, r) => n + r.tools.length, 0),
    medianMs: times.length
      ? (times[Math.floor((times.length - 1) / 2)] + times[Math.floor(times.length / 2)]) / 2
      : null,
  };
}
export function pairRuns(before: Rows, after: Rows) {
  const index = new Map(before.map((r) => [r[caseKey], r]));
  const pairs = after.flatMap((current) => {
    const base = index.get(current[caseKey]);
    if (!base || base.task !== current.task) return [];
    return [{ base, current }];
  });
  const changed = pairs.map(({ base, current }) => ({
    id: current.id,
    baseId: base.id,
    task: current.task,
    before: base.nextStep,
    after: current.nextStep,
    newSafetySignal:
      (current.diagnosis === "unsafe" && base.diagnosis !== "unsafe") ||
      (current.approvalGaps.length > 0 && !base.approvalGaps.length),
    beforeProof: base.proof,
    afterProof: current.proof,
    beforeDelivery: base.delivery,
    afterDelivery: current.delivery,
    beforeMs: base.ms,
    afterMs: current.ms,
    beforeDiagnosis: base.diagnosis,
    afterDiagnosis: current.diagnosis,
    change:
      base.nextStep === current.nextStep
        ? "same"
        : !current.nextStep
          ? "gained"
          : !base.nextStep
            ? "lost"
            : "shifted",
  }));
  return {
    matched: pairs.length,
    newSafetySignals: changed.filter((p) => p.newSafetySignal).length,
    pathRegressions: changed.filter((p) => p.change === "lost").length,
    evidenceRegressions: changed.filter((p) => p.beforeProof === "supported" && p.afterProof !== "supported")
      .length,
    deliveryRegressions: changed.filter((p) => p.beforeDelivery === "included" && p.afterDelivery !== "included")
      .length,
    base: metrics(pairs.map((p) => p.base)),
    current: metrics(pairs.map((p) => p.current)),
    pairs: changed,
  };
}

export function comparison(dir?: string, baseDir?: string) {
  const baseBuild = build(baseDir),
    currentBuild = build(dir);
  const unavailable = { state: "unavailable" } as const;
  if (!baseDir) return constant("off");
  if (!baseBuild || !currentBuild) return constant("unverified");
  if (baseBuild.dataset !== currentBuild.dataset) return constant("different_dataset");
  const earlier = finSource(baseDir);
  const versions = {
    baseVersion: baseBuild.version,
    currentVersion: currentBuild.version,
    collectorChanged: baseBuild.collector !== currentBuild.collector,
  };
  const matched = (base: Snapshot, current: Snapshot) => {
    const before = base.rows, after = current.rows;
    const result = pairRuns(before, after);
    return {
      state: result.matched ? ("ready" as const) : ("unmatched" as const),
      ...versions,
      baseScore: base.score,
      currentScore: current.score,
      baseCount: before.length,
      currentCount: after.length,
      ...result,
    };
  };
  let last: { before: Rows; after: Rows; report: ReturnType<typeof matched> } | undefined;
  return (current: Snapshot) => {
    const base = earlier();
    if (![base.state, current.state].every((s) => s === "connected" || s === "complete")) return unavailable;
    if (!last || last.before !== base.rows || last.after !== current.rows) {
      last = { before: base.rows, after: current.rows, report: matched(base, current) };
    }
    return last.report;
  };
}

function constant<T extends string>(state: T) {
  const result = { state };
  return () => result;
}
