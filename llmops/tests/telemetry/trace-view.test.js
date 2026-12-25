import { test, expect } from "bun:test";
import { traceGroups, traceSelection } from "../../public/js/records.js";

const row = (id, phase, result, extra) => ({ id, trace: "a", at: 1000, ms: 2, phase, result, ...extra });

test("a good final turn keeps the first tool failure and evidence in collection order", () => {
  const source = [
    row(4, "turn", "ok"),
    row(3, "tool", "ok", { tool: "run_command" }),
    row(2, "tool", "failed", { tool: "run_command" }),
    row(1, "model", "ok", { model: "DeepSeek" }),
  ];
  const groups = traceGroups(source);
  expect(groups[0].events.map((r) => r.id)).toEqual([1, 2, 3, 4]);
  expect(groups[0].issues.map((r) => r.id)).toEqual([2]);
  expect(traceSelection(groups, "RUN_command", true, "").active.label).toBe("DeepSeek");
  expect(source[0].id).toBe(4);
});

test("query and review filters keep trace identity, blocked and uncertain outcomes", () => {
  const groups = traceGroups([
    row(1, "tool", "blocked"),
    row(2, "turn", "ok", { trace: "b", outcome: "unknown_effect" }),
    row(3, "turn", "ok", { trace: "c", outcome: "verified" }),
    row(4, "kpi", "failed", { trace: "d", metric: "recovery", build: "1324" }),
  ]);
  expect(traceSelection(groups, "", true, "b").matched.map((g) => g.id)).toEqual(["d", "b", "a"]);
  expect(traceSelection(groups, "", true, "b").active.id).toBe("b");
  expect(traceSelection(groups, "자동 복구", true, "b").active.id).toBe("d");
  expect(traceSelection(groups, "#0003", true, "a").active).toBeUndefined();
  expect(traceSelection([], "", false, "").matched).toEqual([]);
});

test("a recovered model keeps failed hops searchable under its Manta trace", () => {
  const groups = traceGroups([row(1, "model", "ok", {
    requestIds: ["req-a"], hops: [{ service: "Serve", result: "upstream_error", http: 502 }],
  })]);
  for (const term of ["req-a", "Serve", "502", "상위 서버 오류"])
    expect(traceSelection(groups, term, true, "").active.id).toBe("a");
});
