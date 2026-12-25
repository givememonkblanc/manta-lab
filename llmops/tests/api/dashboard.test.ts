import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { start } from "../../server";
import { store } from "../../src/telemetry/store";
import { fixture } from "../../src/telemetry/simulation";

function sampleRun(root: string, name: string) {
  const path = join(root, name);
  for (const dir of ["observations", "scripts", "eval/fin-hard-v1"])
    mkdirSync(join(path, dir), { recursive: true });
  const files = ["eval/fin-hard-v1/manifest.json", "scripts/measure-hard-e1.ts"];
  writeFileSync(
    join(path, "manifest.sha256"),
    files
      .map((file) => {
        writeFileSync(join(path, file), file);
        return Bun.SHA256.hash(file, "hex") + "  " + file + "\n";
      })
      .join(""),
  );
  const tick = { done: 1, elapsedMs: 30, at: new Date(), tasks: { watch: 1 } };
  writeFileSync(join(path, "progress.jsonl"), JSON.stringify(tick) + "\n");
  const update = (watch: boolean) =>
    writeFileSync(
      join(path, "observations/observations.jsonl"),
      JSON.stringify({
        id: "private-case",
        elapsedMs: 30,
        facts: {},
        events: watch ? [{ type: "watch" }] : [],
        diagnostic: { reply: "hidden", tools: [], responses: [200] },
      }) + "\n",
    );
  update(false);
  return { path, update };
}

test("conditional overview checks both runs, write sources, MCP and stale-file recovery", async () => {
  const dir = mkdtempSync(join(tmpdir(), "reef-page-"));
  const base = sampleRun(dir, "base"),
    current = sampleRun(dir, "current");
  const token = crypto.randomUUID();
  const app = start({
    LLMOPS_PORT: "0",
    LLMOPS_DATA: dir,
    LLMOPS_TOKEN: token,
    FIN_RUN_DIR: current.path,
    FIN_BASELINE_DIR: base.path,
  });
  const url = app.server.url.origin;
  let tag = "";
  const load = () => fetch(url + "/api/overview", { headers: { "If-None-Match": tag } });
  async function changed() {
    const response = await load();
    expect(response.status).toBe(200);
    expect(response.headers.get("etag")).toBeTruthy();
    expect(response.headers.get("etag")).not.toBe(tag);
    tag = response.headers.get("etag")!;
    const body = await response.text();
    expect(body).not.toContain("private-case");
    expect(body).not.toContain("hidden");
    return JSON.parse(body);
  }
  async function unchanged() {
    const response = await load();
    expect(response.status).toBe(304);
    expect(response.headers.get("etag")).toBe(tag);
    expect(await response.text()).toBe("");
  }
  function post(path: string, body: object) {
    return fetch(url + path, {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }
  try {
    const status = url + "/api/fin/status";
    expect((await fetch(status)).status).toBe(401);
    expect((await fetch(status, { headers: { Authorization: "Bearer " + crypto.randomUUID() } })).status).toBe(401);
    const probe = await fetch(status, { headers: { Authorization: "Bearer " + token } });
    expect(await probe.json()).toEqual({ state: "connected", count: 1, scoreInvalid: false });
    const first = await changed();
    expect(first.agents.all.missingRuns).toBe(1);
    await unchanged();
    current.update(true);
    const next = await changed();
    expect(next.agents.byTask.watch.missingRuns).toBe(0);
    expect(next.comparison.pairs[0].change).toBe("gained");
    base.update(true);
    expect((await changed()).comparison.pairs[0].change).toBe("same");
    const [approval, dispatch] = fixture(9).steps;
    expect((await post("/api/events", approval)).status).toBe(201);
    expect((await changed()).spans).toHaveLength(1);
    expect((await post("/api/events", approval)).status).toBe(200);
    await unchanged();
    const other = store(join(dir, "traces.sqlite"));
    try {
      other.add(dispatch);
    } finally {
      other.close();
    }
    expect((await changed()).audit.linked).toBe(1);
    const rpc = await post("/mcp", { method: "tools/call", params: { name: "approval_audit" } });
    expect(JSON.parse(JSON.parse(await rpc.text()).result.content[0].text).totals.linked).toBe(1);
    writeFileSync(join(current.path, "observations/observations.jsonl"), "broken\n");
    expect((await changed()).fin.state).toBe("stale");
    const stale = await fetch(status, { headers: { Authorization: "Bearer " + token } });
    expect(await stale.json()).toEqual({ state: "stale", count: 1, scoreInvalid: false });
    current.update(false);
    expect((await changed()).fin.state).toBe("connected");
    await unchanged();
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the browser module graph builds and only public entry points are served", async () => {
  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, "../../public/js/app.js")],
    target: "browser",
  });
  expect(built.success).toBe(true);
  const dir = mkdtempSync(join(tmpdir(), "reef-modules-"));
  const app = start({ LLMOPS_PORT: "0", LLMOPS_DATA: dir });
  try {
    expect((await fetch(app.server.url.origin + "/api/fin/status")).status).toBe(401);
    const queue = new Set(["/app.js"]);
    for (const file of queue) {
      const response = await fetch(app.server.url.origin + file);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("javascript");
      for (const match of (await response.text()).matchAll(/from\s*["']\.\/(\w+\.js)["']/g))
        queue.add("/" + match[1]);
    }
    expect(queue.size).toBeGreaterThan(1);
    for (const file of [
      "/server.ts",
      "/src/reports.ts",
      "/src/api/http.ts",
      "/js/app.js",
      "/.env.local",
      "/unlisted.js",
      "/tests/api/dashboard.test.ts",
    ]) {
      expect((await fetch(app.server.url.origin + file)).status).toBe(404);
    }
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("isolated Fin builds stream both result layouts and never expose raw evidence", async () => {
  const dir = mkdtempSync(join(tmpdir(), "reef-e1-"));
  function isolated(name: string, manifest: "frozen" | "sources") {
    const run = join(dir, name);
    const code = join(run, "candidate");
    for (const folder of ["eval/fin-hard-v1", "scripts"]) mkdirSync(join(code, folder), { recursive: true });
    mkdirSync(join(run, "results"));
    const lines = ["eval/fin-hard-v1/manifest.json", "scripts/measure-hard-e1.ts"].map(file => {
      const body = file.includes("scripts") ? name : "same dataset";
      writeFileSync(join(code, file), body);
      return Bun.SHA256.hash(body, "hex") + "  " + (manifest === "frozen" ? "candidate/" : "") + file;
    });
    writeFileSync(join(run, manifest + ".sha256"), lines.join("\n") + "\n");
    return run;
  }
  const cur = isolated("current", "frozen"), base = isolated("base", "sources");
  const archive = sampleRun(dir, "archived");
  const key = "sensitive-test-id";
  const data = { id: key, elapsedMs: 10, events: [], facts: {}, diagnostic: {
    tools: ["lookup"], responses: [200], reply: "private-text",
    provider: [{ shape: { tools: ["lookup", "private-text"] } }],
    rejectedTools: [{name:"phone_call",reason:"private-text"}],
    traceId:"private-text", stages: [{phase:"tool",name:"private-text",ms:8},{phase:"private-text",ms:1}],
  }};
  const line = JSON.stringify({done:1, at:new Date(), elapsedMs:10, tasks:{call:1}}) + "\n";
  for (const run of [cur, base]) {
    writeFileSync(join(run,"progress.jsonl"),line);
    writeFileSync(join(run,"results/observations.jsonl"),JSON.stringify(data) + "\n");
  }
  writeFileSync(join(cur,"reef-skill-replay.json"),JSON.stringify({[Bun.SHA256.hash(key,"hex")]:["phone"]}));
  const app = start({LLMOPS_DATA:dir, LLMOPS_PORT:"0", FIN_RUN_DIR:cur, FIN_BASELINE_DIR:base, FIN_SKILLS_DIR:sampleRun(dir,"skills").path, FIN_PREVIOUS_DIR:sampleRun(dir,"previous").path, FIN_ARCHIVE_DIR:archive.path});
  const api = (route:string) => fetch(app.server.url.origin + "/api/" + route);
  try {
    const text = await (await api("overview")).text();
    for (const hidden of [key, "private-text", dir]) expect(text).not.toContain(hidden);
    const current = JSON.parse(text);
    expect(current.comparison).toMatchObject({state:"ready", matched:1, collectorChanged:true});
    expect(current.fin.rows[0]).toMatchObject({skillSource:"replay", skills:["phone"], rejectionReasons:["other"]});
    expect(current.fin.rows[0].stages).toEqual([{phase:"tool", name:"other", ms:8}]);
    const id = Bun.SHA256.hash(join(cur,"results"),"hex");
    expect(await (await api("fin/source?id="+id)).json()).toEqual({id:"current",state:"connected",count:1});
    expect((await api("fin/source?id=unknown")).status).toBe(404);
    expect((await api("overview?run=../../secret")).status).toBe(404);
    expect((await api("overview?run=archive")).status).toBe(200);
    expect((await api("overview?run=skills")).status).toBe(200);
    expect((await api("overview?run=previous")).status).toBe(200);
    expect(current.run.choices.map((r:{id:string})=>r.id)).toEqual(["current","baseline","skills","previous","archive"]);
    const observed = {...data,diagnostic:{...data.diagnostic,skills:["booking"],traceId:crypto.randomUUID()}};
    writeFileSync(join(cur,"results/observations.jsonl"),JSON.stringify(observed)+"\n");
    const next = JSON.parse(await (await api("overview")).text());
    expect(next.fin.rows[0]).toMatchObject({skillSource:"observed",skills:["booking"],traceId:observed.diagnostic.traceId});
    expect(JSON.parse(await (await api("overview?run=baseline")).text()).fin.rows[0].skills).toBeUndefined();
  } finally {
    await app.close();
    rmSync(dir, {recursive:true,force:true});
  }
});

test("Fin team roles share a trace, retry safely and never count as approvals", async () => {
  const dir = mkdtempSync(join(tmpdir(), "reef-team-"));
  const token = crypto.randomUUID(), trace = crypto.randomUUID();
  const app = start({ LLMOPS_PORT: "0", LLMOPS_DATA: dir, LLMOPS_TOKEN: token });
  const url = app.server.url.origin;
  const post = (phase:string, ms = 5) => fetch(url + "/api/events", {
    method:"POST", headers:{ Authorization:"Bearer " + token, "Content-Type":"application/json" },
    body:JSON.stringify({phase, trace, ms, result:"ok", prompt:"PRIVATE_RECORD"}),
  });
  try {
    const roles = ["fin_review", "fin_plan", "fin_execute", "fin_lookup", "fin_replan", "fin_watch", "fin_signal", "fin_stock", "fin_proposal", "fin_consent", "fin_dial", "fin_call", "fin_receipt"];
    for (const role of roles) expect((await post(role)).status).toBe(201);
    expect((await post("fin_plan")).status).toBe(200);
    expect((await post("fin_plan", 9)).status).toBe(409);
    const rows = await (await fetch(url + "/api/trace/" + trace)).json() as {phase:string}[];
    expect(rows.map(s => s.phase)).toEqual(roles);
    expect(JSON.stringify(rows)).not.toContain("PRIVATE_RECORD");
    expect(await (await fetch(url + "/api/overview")).json()).toMatchObject({audit:{linked:0}});
  } finally {
    await app.close();
    rmSync(dir, {recursive:true, force:true});
  }
});
