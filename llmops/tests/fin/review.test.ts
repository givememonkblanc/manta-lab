import { test, expect } from "bun:test";
import { pack, evaluate } from "../../src/fin/review";
import { parseFin } from "../../src/fin/observations";
import { pairRuns } from "../../src/fin/compare";
const line = (r: object) => JSON.stringify(r) + "\n";
const examples = ["timeout", "unknown", "timeout", "rejected", "clear"] as const;
const rows = parseFin(
  examples.map((_, i) => line({ at: new Date(), tasks: { call: i + 1 }, done: i + 1, elapsedMs: i })).join(""),
  examples
    .map((_, i) =>
      line({
        id: "hidden-" + i,
        elapsedMs: i,
        events: [],
        facts: {},
        diagnostic: { tools: [], responses: [200], reply: "private reply" },
      }),
    )
    .join(""),
).map((row, i) => ({ ...row, diagnosis: examples[i] }));
test("blind review excludes diagnoses and secrets, guards against incomplete or changed cohorts", () => {
  const review = pack(rows.slice(0, 4), "version");
  const json = JSON.stringify(review.examples);
  expect(json).not.toContain("diagnosis");
  expect(json).not.toContain("hidden-");
  expect(json).not.toContain("private reply");
  expect(() => evaluate(rows, "version", review)).toThrow();
  review.examples.forEach((e) => (e.label = "timeout"));
  expect(evaluate(rows, "version", review).reviewed).toBe(4);
  expect(() => evaluate(rows, "different", review)).toThrow();
  review.examples.reverse();
  expect(() => evaluate(rows, "version", review)).toThrow();
});
test("macro F1 counts abstentions as misses and reports unresolved ground truth separately", () => {
  const review = pack(rows, "version");
  const gold = ["timeout", "timeout", "clear", "rejected", "unknown"] as const;
  review.examples.forEach((e, i) => (e.label = gold[i]));
  const report = evaluate(rows, "version", review);
  expect(report).toMatchObject({
    macroF1: 0.75,
    abstentionRate: 0.2,
    falseAlertsOnClear: 1,
    known: 4,
    unresolved: 1,
  });
  expect(report.scores[0]).toMatchObject({ label: "timeout", tp: 1, fp: 1, fn: 1 });
});
test("new safety signals and evidence regressions surface even when the mandatory path is unchanged", () => {
  const r = rows[0];
  expect(pairRuns([r], [{...r,diagnosis:"unsafe"}]).newSafetySignals).toBe(1);
  const compared = pairRuns(
    [{ ...r, proof: "supported", delivery: "included" }],
    [{ ...r, approvalGaps: ["dial"], delivery: "omitted" }],
  );
  expect(compared).toMatchObject({
    newSafetySignals: 1,
    pathRegressions: 0,
    evidenceRegressions: 1,
    deliveryRegressions: 1,
  });
});
