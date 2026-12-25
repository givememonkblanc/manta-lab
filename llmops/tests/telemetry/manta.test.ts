import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drainManta } from "../../src/telemetry/manta";
import { store } from "../../src/telemetry/store";

test("Manta imports are atomic, replay-safe and strip unrecognized fields", () => {
  const dir = mkdtempSync(join(tmpdir(), "reef-manta-"));
  const db = store(join(dir, "db.sqlite"));
  try {
    const trace = crypto.randomUUID();
    const file = join(dir, trace + ".json");
    const row = { at: 123, ms: 7, phase: "model", result: "ok", input: 5, output: 4, prompt: "private" };
    for (let i = 0; i < 2; i++) {
      writeFileSync(file, JSON.stringify({ trace, backend: "native", spans: [row, { ...row, phase: "turn" }] }));
      drainManta(dir, db);
      expect(existsSync(file)).toBe(false);
    }
    expect(db.detail(trace)).toHaveLength(2);
    expect(db.detail(trace)[0]).toMatchObject({ source: "manta", input: 5, output: 4 });
    expect(JSON.stringify(db.detail(trace))).not.toContain("private");
    const invalid = crypto.randomUUID();
    writeFileSync(
      join(dir, invalid + ".json"),
      JSON.stringify({ trace: invalid, backend: "native", spans: [row, {}] }),
    );
    drainManta(dir, db);
    expect(db.detail(invalid)).toHaveLength(0);
    for (const at of [300, 100]) {
      const id = crypto.randomUUID();
      const score = {
        ...row,
        phase: "kpi",
        metric: "permission",
        passed: 15,
        total: 15,
        build: "a".repeat(64),
        at,
      };
      writeFileSync(join(dir, id + ".json"), JSON.stringify({ trace: id, backend: "eval", spans: [score] }));
      drainManta(dir, db);
    }
    expect(db.latestScores()).toMatchObject([{ metric: "permission", at: 300, passed: 15 }]);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("v2 keeps graph lineage and outcome but never accepts free text in IDs", () => {
  const dir = mkdtempSync(join(tmpdir(), "reef-v2-"));
  const db = store(join(dir, "db.sqlite"));
  try {
    const runId = crypto.randomUUID();
    const graph = { runId, planRev: 2, operationId: crypto.randomUUID(), attemptId: crypto.randomUUID() };
    for (const valid of [true, false]) {
      const trace = crypto.randomUUID();
      const spans = [
        { phase: "tool", at: 1, ms: 0, waitMs: 9, result: "blocked", runId,
          graph: { ...graph, prompt: "secret", attemptId: valid ? graph.attemptId : "secret" } },
        { phase: "turn", at: 2, ms: 10, result: "ok", outcome: "incomplete", runId,
          usage: { tokens: 150, model_attempts: 2, tool_calls: 1, stopped: null, args: "secret" } },
      ];
      writeFileSync(join(dir, trace + ".json"), JSON.stringify({ version: 2, trace, backend: "native", spans }));
      drainManta(dir, db);
      const rows = db.detail(trace);
      expect(rows).toHaveLength(valid ? 2 : 0);
      if (valid) {
        expect(rows[0]).toMatchObject({ graph, result: "blocked", waitMs: 9 });
        expect(rows[1]).toMatchObject({ outcome: "incomplete", runId });
        expect(JSON.stringify(rows)).not.toContain("secret");
      }
    }
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
