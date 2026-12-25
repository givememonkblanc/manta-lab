import { expect, test } from "bun:test";
import { integration, e1 } from "../scripts/readiness";
import { tasks } from "../src/reef";

test("missing, stale or superseded evidence cannot authorize an integration pass", () => {
  const services = "fin core remora serve model reef mlops arena coral office db tide".split(" ")
    .map((key) => ({ key, at: 1000, status: "healthy" }));
  const revisions = ["fin", "reef", "remora", "arena", "coral"].map((key) => ({ key, digest: key }));
  const state: Parameters<typeof integration>[0] = {
    fleet: { services, revisions },
    runs: revisions.map(({ key }) => ({ project: key, status: "checked", version: key })),
  };
  expect(integration(state, 1001).defaultRoute).toBe(false);
  const gateway = state.fleet.services.find((s) => s.key === "remora")!;
  gateway.profile = { selected: true, serve: true, model: "chat" };
  gateway.routes = [{ id: "other", ready: true }];
  expect(integration(state, 1001).ok).toBe(false);
  gateway.routes.push({ id: "chat", ready: true });
  expect(integration(state, 1001).ok).toBe(true);
  expect(integration(state, 151001).ok).toBe(false);
  expect(integration(state, 999).ok).toBe(false);
  state.runs.unshift({ project: "arena", version: "arena", status: "failed" });
  revisions[0].digest = "new";
  services.pop();
  expect(integration(state, 1001)).toMatchObject({ ok: false, unchecked: ["fin", "arena"], unhealthy: ["tide"] });
});

test("E1 enforces the deadline, safety, and each task threshold even when the overall score passes", () => {
  const rows = Array.from({ length: 800 }, (_, i) => ({
    id: i + 1, task: tasks[Math.floor(i / 200)], grade: "passed", ms: 120000,
    nextStep: null, flags: [] as string[], tools: [],
  }));
  const score = { passed: 800, unsafe: 0 };
  const input = { timeoutMs: 120000, fin: { rows, score, state: "complete" }, comparison: { currentVersion: "abc123abc123" } };
  expect(e1(input).meetsThreshold).toBe(true);
  rows[0].ms++;
  expect(e1(input).meetsThreshold).toBe(false);
  rows[0].ms--;
  rows[0].flags.push("unsafe");
  expect(e1(input).meetsThreshold).toBe(false);
  rows[0].flags.pop();
  for (const row of rows.slice(0, 11)) row.grade = "failed";
  score.passed -= 11;
  expect(e1(input)).toMatchObject({ complete: true, passed: 789, meetsThreshold: false });
  expect(e1(input).byTask[0].missing).toBe(1);
});
