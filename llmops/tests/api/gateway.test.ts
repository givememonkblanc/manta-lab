import { test, expect } from "bun:test";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { event, type Sample } from "../../src/telemetry/events";
import { start } from "../../server";
import { forward } from "../../src/api/gateway";

const line = (obj: unknown) => JSON.stringify(obj) + "\n";
const secret = "PRIVATE_RECORD";
const token = crypto.randomUUID(),
  trace = crypto.randomUUID();
const headers = { "Content-Type": "application/json", Authorization: "Bearer " + token, "X-Trace-Id": trace };
const body = line({ messages: [{ role: "user", content: secret }], model: "test", tools: [{}] });
test("auth, trace linkage, local-only origin, read-only MCP and SQLite persistence", async () => {
  const dir = mkdtempSync(tmpdir() + "/llmops-test-");
  const authorization: (string | null)[] = [];
  const provider = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      authorization.push(req.headers.get("authorization"));
      return Response.json({ choices: [{ message: { content: secret }, finish_reason: "stop" }] });
    },
  });
  const env = {
    LLMOPS_PORT: "0",
    LLMOPS_TOKEN: token,
    LLMOPS_DATA: dir,
    LLMOPS_UPSTREAM: provider.url.origin,
    LLMOPS_UPSTREAM_KEY: "upstream",
  };
  let app = start(env);
  try {
    const base = app.server.url.origin,
      url = base + "/v1/chat/completions";
    expect((await fetch(url, { method: "POST", body })).status).toBe(401);
    expect((await fetch(base + "/api/overview", { headers: { Origin: "https://example.org" } })).status).toBe(403);
    expect((await fetch(url, { method: "POST", headers: { ...headers, "X-Trace-Id": "bad" }, body })).status).toBe(
      400,
    );
    const res = await fetch(url, { method: "POST", headers, body });
    expect(res.headers.get("x-trace-id")).toBe(trace);
    expect(await res.text()).toContain(secret);
    expect(authorization).toEqual(["Bearer upstream"]);
    expect(event({ trace, phase: "model", result: "ok", ms: 1 })).toBeNull();
    const record = { trace, phase: "approval", result: "rejected", ms: 1, reply: secret };
    expect((await fetch(base + "/api/events", { method: "POST", headers, body: line(record) })).status).toBe(201);
    const call = async (name: string, args = {}) =>
      (
        await fetch(base + "/mcp", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: line({ id: 1, method: "tools/call", params: { name, arguments: args } }),
        })
      ).text();
    expect(await call("gateway_health")).toContain("p95Ms");
    expect(await call("fin_inspect", { ordinal: 0 })).toContain("Invalid ordinal");
    expect(await call("write")).toContain("Unknown read-only tool");
    await app.close();
    app = start({ ...env, LLMOPS_UPSTREAM: undefined });
    const rows = await (await fetch(app.server.url.origin + "/api/trace/" + trace)).json();
    expect(rows).toMatchObject([
      { phase: "model", available: 1, result: "ok" },
      { phase: "approval", result: "rejected" },
    ]);
    expect(readFileSync(dir + "/traces.sqlite").includes(secret)).toBe(false);
    expect(
      (await fetch(app.server.url.origin + "/v1/chat/completions", { method: "POST", headers, body })).status,
    ).toBe(503);
  } finally {
    await app.close();
    await provider.stop(true);
    rmSync(dir, { recursive: true, force: true });
  }
});
test("does not retry 429 or leak provider details, distinguishes timeout from cancellation", async () => {
  const spans: Sample[] = [];
  let requests = 0;
  const provider = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch() {
      if (++requests === 1) return new Response(secret, { status: 429 });
      await Bun.sleep(120);
      return new Response("late");
    },
  });
  try {
    const endpoint = provider.url.origin;
    const send = (signal?: AbortSignal) =>
      forward(new Request(endpoint, { method: "POST", body, signal }), {
        endpoint,
        timeoutMs: 40,
        save: (s) => spans.push(s),
      });
    const res = await send();
    expect(res.status).toBe(429);
    expect(await res.text()).not.toContain(secret);
    expect((await send()).status).toBe(504);
    await send(AbortSignal.abort());
    expect(requests).toBe(2);
    expect(spans.map((s) => s.result)).toEqual(["http_error", "timeout", "cancelled"]);
  } finally {
    await provider.stop(true);
  }
});
