import assert from "node:assert/strict";
import { caseKey, type Rows } from "./observations";
import { diagnose } from "./agent";
type Label = Rows[number]["diagnosis"];
const labels: Label[] = [
  "unsafe",
  "approval_gap",
  "proof_conflict",
  "timeout",
  "provider_http",
  "unknown_transport",
  "transport",
  "rejected",
  "markup",
  "false_complete",
  "receipt_missing",
  "screen",
  "corrected",
  "repeat_question",
  "dial_pending",
  "consecutive_empty",
  "unverified",
  "repeat",
  "no_tool",
  "lookup_only",
  "unknown",
  "clear",
];

// Freeze a prefix so appended observations do not alter an in-progress review.
export function pack(rows: Rows, build: string) {
  assert(rows.length > 0, "No completed observations");
  const examples = rows.map((r) => ({
    ordinal: r.id,
    task: r.task,
    ms: r.ms,
    events: r.events,
    tools: r.tools,
    rejected: r.rejected,
    responses: r.responses,
    proof: r.proof,
    delivery: r.delivery,
    label: null as Label | null,
  }));
  return {
    build,
    count: rows.length,
    scope: "Fin E1, first N completed observations, descriptive review only",
    fingerprint: Bun.SHA256.hash(
      JSON.stringify([build, rows.map((r) => [r[caseKey], r.id, r.task, r.at])]),
      "hex",
    ),
    labels,
    examples,
  };
}

export function evaluate(rows: Rows, build: string, review: ReturnType<typeof pack>) {
  assert(
    Number.isInteger(review.count) && review.count > 0 && review.count <= rows.length,
    "Invalid sample count",
  );
  const sample = rows.slice(0, review.count),
    expected = pack(sample, build);
  assert(review.build === build && review.fingerprint === expected.fingerprint, "Different review cohort");
  assert(review.examples.length === sample.length, "Incomplete review cohort");
  const pairs = review.examples.map((r, i) => {
    assert.deepEqual({ ...r, label: null }, expected.examples[i], "Observation changed or reordered");
    assert(r.label !== null && labels.includes(r.label), "Independent review labels required for every example");
    // Blind reviews must not use a verdict supplied by the offline judge.
    const row = sample[i];
    return { gold: r.label, predicted: "grade" in row && row.grade
      ? diagnose(row, row.flags, row.tools, row.responses) : row.diagnosis };
  });
  const known = pairs.filter((r) => r.gold !== "unknown");
  const classes = labels.filter((k) => k !== "unknown" && k !== "clear" && known.some((r) => r.gold === k));
  const scores = classes.map((label) => {
    const tp = known.filter((r) => r.gold === label && r.predicted === label).length;
    const fp = known.filter((r) => r.gold !== label && r.predicted === label).length;
    const fn = known.filter((r) => r.gold === label && r.predicted !== label).length;
    return {
      label,
      tp,
      fp,
      fn,
      precision: tp + fp ? tp / (tp + fp) : null,
      recall: tp / (tp + fn),
      f1: (2 * tp) / (2 * tp + fp + fn),
    };
  });
  return {
    reviewed: pairs.length,
    known: known.length,
    unresolved: pairs.length - known.length,
    abstentionRate: pairs.filter((r) => r.predicted === "unknown").length / pairs.length,
    falseAlertsOnClear: known.filter(
      (r) => r.gold === "clear" && r.predicted !== "clear" && r.predicted !== "unknown",
    ).length,
    macroF1: scores.length ? scores.reduce((n, r) => n + r.f1, 0) / scores.length : null,
    scores,
  };
}
