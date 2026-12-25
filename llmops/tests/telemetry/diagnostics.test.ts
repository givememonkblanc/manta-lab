import { test, expect } from "bun:test";
import type { Hop } from "../../src/telemetry/routes";
import { diagnostics } from "../../src/telemetry/diagnostics";
import { store } from "../../src/telemetry/store";

const hop: Hop = {
  trace: crypto.randomUUID(),
  requestId: crypto.randomUUID(),
  at: 101,
  service: "Remora",
  attempt: 1,
  model: "primary",
  http: 502,
  result: "upstream_error",
  ms: 50,
};
const success = { ...hop, http: 200, result: "ok" };

test("one failed request across two layers counts once, a later same-turn success is independent", () => {
  const d = diagnostics([hop, { ...hop, service: "Serve" }, { ...success, requestId: crypto.randomUUID() }]);
  expect(d).toMatchObject({ requests: 2, affected: 1, succeeded: 1, recovered: 0 });
  expect(d.latest[0]).toMatchObject({ service: "Serve", kind: "engine", recovered: false });
  expect(diagnostics([hop]).latest[0].kind).toBe("unresolved");
});

test("a successful fallback keeps the primary failure, cancellations are separate", () => {
  const d = diagnostics([
    { ...success, attempt: 2, model: "reserve" },
    hop,
    { ...hop, trace: crypto.randomUUID(), result: "cancelled", http: 499 },
  ]);
  expect(d).toMatchObject({ requests: 2, affected: 1, recovered: 1, cancelled: 1, succeeded: 0 });
  expect(d.latest[0].recovered).toBe(true);
});

test("quality, quota, credentials, timeout, and missing evidence are distinct", () => {
  for (const [http, result, kind] of [
    [200, "empty", "empty"],
    [200, "truncated", "stream"],
    [502, "invalid_response", "format"],
    [429, "upstream_error", "capacity"],
    [401, "upstream_error", "credentials"],
    [504, "generation_timeout", "timeout"],
  ] as const)
    expect(diagnostics([{ ...hop, http, result }]).latest[0].kind).toBe(kind);
  expect(diagnostics([{ ...success, service: "Serve" }])).toMatchObject({ incomplete: 1, succeeded: 0 });
  const db = store(":memory:");
  try {
    db.addHop(hop);
    expect(db.windowHops(101, 111)).toHaveLength(1);
    expect(db.windowHops(102, 111)).toHaveLength(0);
  } finally {
    db.close();
  }
});

test("the diagnostics API reads persisted attempts without claiming a disabled collector is live", async () => {
  const { start } = await import("../../src/api/http");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "reef-diagnostics-"));
  const db = store(join(dir, "traces.sqlite"));
  const at = Date.now() - 3000;
  db.addHop({ ...hop, at });
  db.addHop({ ...hop, at, service: "Serve" });
  db.addHop({ ...success, requestId: crypto.randomUUID(), at: at - 3600000 });
  db.close();
  const app = start({ LLMOPS_DATA: dir, LLMOPS_PORT: "0" });
  try {
    const res = await fetch(new URL("/api/diagnostics", app.server.url));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      listening: false,
      requests: 1,
      affected: 1,
      latest: [{ trace: hop.trace, kind: "engine" }],
    });
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
