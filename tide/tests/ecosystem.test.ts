import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { due, ecosystem, record, reefHealth, type Fleet } from "../src/ecosystem";
import type { Run } from "../src/worker";

const initial: Fleet = { at: 0, incidents: [], services: [], revisions: [] };
const check = (ok: boolean, optional = false) => ({
  key: "app",
  name: "App",
  ok,
  optional,
  note: ok ? "ok" : "offline",
});

test("transient failure is visible without creating an incident; two separate failures open one", () => {
  const first = record(initial, [check(false)], 1000);
  expect(first.services[0].status).toBe("warning");
  const refresh = record(first, [check(false)], 1100);
  expect(refresh.incidents).toHaveLength(0);
  expect(record(refresh, [check(true)], 61000).incidents).toHaveLength(0);
  const second = record(refresh, [check(false)], 61000);
  const stillDown = record(second, [check(false)], 121000);
  expect(stillDown.services[0].status).toBe("down");
  expect(stillDown.incidents).toHaveLength(1);
  const up = record(stillDown, [check(true)], 181000);
  expect(up.incidents[0]).toMatchObject({ start: 1000, end: 181000 });
  expect(stillDown.incidents[0].end).toBeUndefined();
  expect(up.services[0].history).toBe("wwddg");
});

test("standby is not an outage until a real connection has been observed", () => {
  let state = initial;
  for (let n = 1; n < 40; n++) state = record(state, [check(false, true)], n * 60000);
  expect(state.services[0].status).toBe("standby");
  expect(state.services[0].history.length).toBe(30);
  expect(state.incidents.length).toBe(0);
  state = record(state, [check(true, true)], 2400000);
  state = record(state, [check(false, true)], 2460000);
  expect(record(state, [check(false, true)], 2520000).services[0].status).toBe("down");
  expect(record(state, [check(false, true)], 2810000).services[0].status).toBe("warning");
});

test("stable source selection waits two minutes, skips missing or already attempted inputs", () => {
  const digest = "a".repeat(64);
  const revisions = [
    { key: "unavailable", digest: "", since: 0 },
    { key: "fin", digest, since: 1000 },
  ];
  expect(due(revisions, [], 120999)).toBeUndefined();
  expect(due(revisions, [], 121000)?.key).toBe("fin");
  const failed = { project: "fin", version: digest, status: "failed" } as Run;
  expect(due(revisions, [failed], 500000)).toBeUndefined();
  expect(due(revisions, [{ ...failed, version: "older" }], 500000)?.key).toBe("fin");
});

test("incident state survives reopening the monitor and unavailable sources do not run", () => {
  const db = new Database(":memory:");
  try {
    const m = ecosystem(db, "/no-such-tide-workspace", true);
    m.collect([check(false)], 1000);
    const n = ecosystem(db, "/no-such-tide-workspace", true);
    n.collect([check(false)], 61000);
    expect(n.view().incidents).toHaveLength(1);
    expect(n.candidate([])).toBeUndefined();
    expect(n.candidate([], "../../unknown")).toBeUndefined();
  } finally {
    db.close();
  }
});

test("an empty Fin evaluation is independent from Reef availability", async () => {
  let valid = true;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      if (new URL(req.url).pathname !== "/api/overview") return new Response(null, { status: 404 });
      return Response.json(valid ? { spans: [], fin: { state: "off", rows: [] } } : {});
    },
  });
  try {
    expect((await reefHealth(false, server.port!)).ok).toBe(true);
    valid = false;
    expect((await reefHealth(false, server.port!)).ok).toBe(false);
  } finally {
    server.stop(true);
  }
});
