import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { record, type Fleet } from "../src/ecosystem";
import { recovery, startable } from "../src/recovery";
import { readDiagnostics } from "../src/reef";

const blank: Fleet = { at: 0, services: [], incidents: [], revisions: [] };
function sample(state: Fleet, at: number, ok: boolean, key = "remora") {
  return record(state, [{ key, name: key, ok, note: "probe" }], at);
}
const healthy = sample(blank, 1000, true);
const warning = sample(healthy, 61000, false);
const down = sample(warning, 121000, false);

test("only loaded, enabled, failed systemd units can be started", () => {
  const props = "LoadState=loaded\nUnitFileState=enabled\nActiveState=failed\n";
  expect(startable(props)).toBe(true);
  for (const value of ["inactive", "active", "activating", "deactivating"])
    expect(startable(props.replace("failed", value))).toBe(false);
  for (const value of ["disabled", "masked", "static"])
    expect(startable(props.replace("enabled", value))).toBe(false);
  expect(startable(props.replace("loaded", "not-found"))).toBe(false);
});

test("concurrent checks and controller reopen cannot replay a claimed incident", async () => {
  const db = new Database(":memory:");
  let starts = 0;
  const control = {
    failed: async () => true,
    start: async () => {
      starts++;
      return true;
    },
    ready: async () => true,
  };
  try {
    const repair = recovery(db, true, control);
    await Promise.all([repair.run(down, down.at), repair.run(down, down.at)]);
    expect(repair.view().history).toMatchObject([{ service: "remora", result: "verified" }]);
    const reopened = recovery(db, true, control);
    await reopened.run(sample(down, 901000, false), 901000);
    expect(starts).toBe(1);
    const next = sample(sample(sample(down, 181000, true), 241000, false), 301000, false);
    expect(await reopened.run(next, next.at)).toBe(false);
    expect(starts).toBe(1);
  } finally {
    db.close();
  }
});

test("an unreachable or manually stopped unit, stale evidence, and external services do not start", async () => {
  const db = new Database(":memory:");
  let starts = 0;
  const control = {
    failed: async () => true,
    start: async () => {
      starts++;
      return false;
    },
    ready: async () => true,
  };
  try {
    const repair = recovery(db, true, control);
    await repair.run(warning, warning.at);
    await repair.run(down, down.at + 91000);
    await repair.run(sample(sample(blank, 61000, false), 121000, false), 121000);
    await repair.run(
      sample(sample(sample(blank, 1000, true, "model"), 61000, false, "model"), 121000, false, "model"),
      121000,
    );
    await recovery(db, false, control).run(down, down.at);
    await recovery(db, true, { ...control, failed: async () => false }).run(down, down.at);
    expect(starts).toBe(0);
    await repair.run(down, down.at);
    expect(repair.view().history[0].result).toBe("failed");
    expect(starts).toBe(1);
  } finally {
    db.close();
  }
});

test("a startup command alone does not prove the model path recovered", async () => {
  const db = new Database(":memory:");
  try {
    let probes = 0;
    const repair = recovery(db, true, {
      failed: async () => true,
      start: async () => true,
      ready: async () => {
        probes++;
        return false;
      },
    });
    await repair.run(down, down.at);
    expect(probes).toBe(3);
    expect(repair.view().history[0].result).toBe("unverified");
  } finally {
    db.close();
  }
}, 12000);

test("Reef evidence is filtered and cannot supply commands or links", async () => {
  const sample = {
    trace: crypto.randomUUID(),
    service: "Serve",
    kind: "engine",
    http: 502,
    at: Date.now(),
    command: "private",
  };
  const api = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () =>
      Response.json({
        at: Date.now(),
        listening: true,
        requests: 1,
        affected: 1,
        recovered: 0,
        cancelled: 0,
        incomplete: 0,
        latest: [sample],
      }),
  });
  try {
    const d = await readDiagnostics(api.url.origin);
    expect(d?.latest[0].kind).toBe("engine");
    expect(JSON.stringify(d)).not.toContain("private");
    Object.assign(sample, { trace: "javascript:fake" });
    expect(await readDiagnostics(api.url.origin)).toBeNull();
  } finally {
    api.stop(true);
  }
});
