import { test, expect } from "bun:test";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fixture, simulate } from "../../src/telemetry/simulation";
import { audit } from "../../src/telemetry/audit";
import { event } from "../../src/telemetry/events";
import { store } from "../../src/telemetry/store";
import { start } from "../../server";
test("linked evidence is scoped, ordered, and never inferred from a plain dispatch", () => {
  const { steps, id } = fixture(1);
  const [a, d, v, m] = steps;
  expect(audit([...steps].reverse())).toMatchObject({ linked: 1, verified: 1, delivered: 1 });
  expect(audit([a, d, { ...v, trace: id(50) }, m]).attempts[0].verification).toBe("mismatch");
  expect(audit([a, { ...d, trace: id(50) }]).attempts[0].issues).toContain("wrong_parent");
  expect(audit([a, d, v, { ...v, link: { ...v.link, spanId: id(43) } }]).attempts[0].verification).toBe(
    "ambiguous",
  );
  expect(audit([a, d, v, { ...m, link: { ...m.link, startedAt: 0 } }]).delivered).toBe(0);
  expect(
    audit([a, d, { ...d, link: { ...d.link, spanId: id(87), startedAt: d.link.startedAt + 500 } }]).attempts[0]
      .issues,
  ).toEqual(["approval_reused", "duplicate_dispatch"]);
  expect(audit([{ ...d, link: undefined }])).toMatchObject({ dispatches: 0, legacy: 1 });
  expect(audit([a, { ...d, result: "failed" }, v, m]).verified).toBe(0);
});
test("reject incomplete linkage and malformed or raw target values", () => {
  const [, d, v, m] = fixture(2).steps;
  for (const link of [
    { ...d.link, parentSpanId: d.link.spanId },
    { ...d.link, targetId: "raw phone" },
    { ...d.link, startedAt: -1 },
    { ...d.link, action: "other" },
    { ...d.link, policyVersion: 0 },
  ]) {
    expect(event({ ...d, link })).toBeNull();
  }
  expect(event({ ...v, link: { ...v.link, evidenceId: undefined } })).toBeNull();
  expect(event({ ...m, link: undefined })).toBeNull();
  expect(event({ ...d, link: { ...d.link, private: "sensitive value" } })?.link).toEqual(d.link);
});
test("the full retention window is used, not the dashboard's 500-row limit", () => {
  const db = store(":memory:");
  const [a, d, v, m] = fixture(3).steps;
  db.add(a);
  for (let i = 0; i < 505; i++) db.add({ phase: "tool", result: "ok", at: 1, ms: 1, trace: a.trace });
  db.add(d);
  db.add(v);
  db.add(m);
  expect(db.recent().length).toBe(500);
  expect(audit(db.retained()).linked).toBe(1);
  db.close();
});
test("POST, duplicate retry, conflict and MCP use the same persisted evidence", async () => {
  const dir = mkdtempSync(tmpdir() + "/reef-audit-"),
    token = crypto.randomUUID();
  const app = start({ LLMOPS_PORT: "0", LLMOPS_DATA: dir, LLMOPS_TOKEN: token });
  const url = app.server.url.origin;
  const post = (path: string, payload: object) =>
    fetch(url + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify(payload),
    });
  const { steps, id } = fixture(50);
  try {
    for (const step of [...steps].reverse()) expect((await post("/api/events", step)).status).toBe(201);
    expect((await post("/api/events", steps[0])).status).toBe(200);
    expect((await post("/api/events", { ...steps[0], result: "rejected" })).status).toBe(409);
    const report = (await (await fetch(url + "/api/overview")).json()) as { audit: ReturnType<typeof audit> };
    expect(report.audit).toMatchObject({ linked: 1, dispatches: 1, verified: 1, delivered: 1 });
    const body = await (
      await post("/mcp", {
        method: "tools/call",
        id: 1,
        params: { name: "approval_audit", arguments: { trace: id(0) } },
      })
    ).text();
    expect(JSON.parse(JSON.parse(body).result.content[0].text)).toMatchObject({
      matches: 1,
      totals: { linked: 1 },
    });
    expect(body).not.toContain(id(3));
    expect(body).not.toContain(id(10));
    const path = dir + "/traces.sqlite";
    await app.close();
    const reopened = store(path);
    expect(reopened.add(steps[0])).toBe("duplicate");
    expect(audit(reopened.retained()).delivered).toBe(1);
    reopened.close();
    expect(readFileSync(path).includes(token)).toBe(false);
  } finally {
    if (app.server.port) await app.close().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);
test("isolated simulation links 1000 actions and reproduces ten scenario families", () => {
  const report = simulate();
  expect(report).toMatchObject({ normal: 1000, linked: 1000, delivered: 1000, passed: 100, repetitions: 3 });
  expect(report.checks.every((c) => c.passed === 10)).toBe(true);
});
