import { makeFin } from "./fixture";
import { models } from "../src/loop";
import { test, expect, afterEach } from "bun:test";
import { spawnSync } from "node:child_process";
// These tests run real red/green checks inside bubblewrap with a full toolchain. Skipped on hosted CI (CI=true) and where bwrap cannot run.
const sandbox = !process.env.CI && spawnSync("/usr/bin/bwrap", ["--ro-bind", "/", "/", "--unshare-pid", "true"]).status === 0;

import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, readFileSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { createApp } from "../src/app";
import { summarize } from "../src/reef";
import { runJob, applyEdits, snapshot, type Run } from "../src/worker";

const version = "0123456789ab",
  origin = "http://127.0.0.1:8342",
  reef = "http://127.0.0.1:8340";
function input() {
  const row = {
    id: 1,
    ms: 110,
    task: "schedule" as const,
    flags: ["incomplete", "consecutive_empty"],
    tools: ["lookup"],
    nextStep: "propose",
    reply: "sensitive",
  };
  return {
    fin: {
      state: "connected",
      rows: [row, { ...row, id: 2, ms: 180, flags: ["unsafe", "transport"] }],
      bound: { maximum: 798 },
    },
    comparison: { currentVersion: version, pairs: [{ id: 1, before: null }] },
  };
}
const sample = summarize(input()),
  issue = sample.issues[1];
test("overlapping signals count once, secrets are dropped, incomplete runs never have a score", () => {
  expect(sample.issues.map((i) => i.key)).toEqual(["unsafe", "consecutive_empty"]);
  expect(sample.passed).toBeNull();
  expect(sample.maximum).toBe(798);
  expect(sample.median).toBe(145);
  expect(sample.series.map((r) => r.base)).toEqual([true, null]);
  expect(JSON.stringify(sample)).not.toContain("sensitive");
});
test("refuses invalid row order, invalid grades and injected versions", () => {
  const x = input();
  x.fin.rows[0].id = 2;
  expect(() => summarize(x)).toThrow();
  const y = input();
  y.comparison.currentVersion = "<script>";
  expect(() => summarize(y)).toThrow();
  expect(() => summarize({ ...input(), fin: { ...input().fin, scoreInvalid: true } })).toThrow();
});
const cleanup: string[] = [];
afterEach(() => {
  for (const f of cleanup.splice(0)) rmSync(f, { recursive: true, force: true });
});
const source = "src/server/example.ts";
const original = "export const limit=(n:number)=>n;\n";
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "tide-test-"));
  cleanup.push(dir);
  const fin = makeFin(dir, source, original);
  return { dir, fin, origin, reef };
}
const plan = {
  summary: "음수 입력 처리",
  edits: [{ file: source, before: "=>n;", after: "=>Math.max(n,0);" }],
  regression:
    'import {test,expect} from "bun:test"; import {limit} from "../src/server/example";test("negative",()=>expect(limit(-1)).toBe(0));\n',
};
test("scope excludes existing tests, traversal, symlinks and ambiguous text", () => {
  const { fin } = fixture();
  for (const file of ["src/server/../../other.ts", "tests/example.ts", "/tmp/bad.ts"])
    expect(() => applyEdits(fin, { ...plan, edits: [{ ...plan.edits[0], file }] })).toThrow();
  expect(() => applyEdits(fin, { ...plan, edits: [{ ...plan.edits[0], before: "n" }] })).toThrow();
  symlinkSync(join(fin, source), join(fin, "src/link.ts"));
  expect(() => snapshot(fin)).toThrow();
  expect(readFileSync(join(fin, source), "utf8")).toBe(original);
});
const req = (path: string, body?: object, from = origin) =>
  new Request(origin + "/api/" + path, {
    method: body ? "POST" : "GET",
    headers: { host: "127.0.0.1:8342", origin: from, "x-tide": "1", "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
const start = { mode: "codex", key: issue.key, version, consent: true };
test("local-only API, explicit consent, cached read during Reef outage", async () => {
  const config = fixture();
  let up = true;
  const app = createApp(config, async () => {
    if (!up) throw Error();
    return sample;
  });
  try {
    await app.refresh();
    expect((await app.handle(req("runs", start, "http://other.test"))).status).toBe(403);
    expect((await app.handle(req("runs", { ...start, consent: false }))).status).toBe(400);
    expect((await app.handle(req("runs", { ...start, version: "old" }))).status).toBe(409);
    up = false;
    await app.refresh();
    expect((await app.handle(req("runs", start))).status).toBe(409);
    expect(await (await app.handle(req("state"))).json()).toMatchObject({
      online: false,
      report: { version },
    });
  } finally {
    app.close();
  }
});
test.skipIf(!sandbox)("proposal passes a real red/green check in bwrap and yields an applicable patch after approval only", async () => {
  const config = fixture();
  const app = createApp(
    config,
    async () => sample,
    (r, i, f, w, s) => runJob(r, i, f, w, s, { agent: async () => plan }),
  );
  try {
    await app.refresh();
    const res = await app.handle(req("runs", start));
    expect(res.status).toBe(202);
    const { id } = (await res.json()) as { id: string };
    const path = "runs/" + id;
    expect((await app.handle(req("runs", start))).status).toBe(409);
    let run: Run;
    do {
      await Bun.sleep(80);
      run = (await (await app.handle(req(path))).json()) as Run;
    } while (run.status === "running");
    expect(run.steps.map((s) => s.note)).toContain("기준 코드에서 실패 재현 · 1건");
    expect(run.status).toBe("review");
    expect(run.patch).toContain("tests/tide-");
    expect((await app.handle(req(path + "/patch"))).status).toBe(403);
    writeFileSync(join(config.fin, source), original + "// changed\n");
    const approve = () => app.handle(req(path + "/decision", { decision: "approve" }));
    expect(await (await app.handle(req(path))).json()).toMatchObject({ stale: true });
    expect((await approve()).status).toBe(409);
    writeFileSync(join(config.fin, source), original);
    expect((await approve()).status).toBe(200);
    expect((await approve()).status).toBe(409);
    const patch = await (await app.handle(req(path + "/patch"))).text();
    const git = Bun.spawnSync(["git", "apply", "--check", "-"], {
      cwd: config.fin,
      stdin: Buffer.from(patch),
    });
    expect(git.stderr.toString()).toBe("");
    expect(git.exitCode).toBe(0);
    expect(readFileSync(join(config.fin, source), "utf8")).toBe(original);
  } finally {
    app.close();
  }
}, 90000);
test("a passing baseline regression cannot reach review", async () => {
  const { fin, dir } = fixture();
  const run: Run = {
    id: crypto.randomUUID(),
    mode: "codex",
    title: "sample",
    version,
    key: issue.key,
    total: 1,
    at: 0,
    steps: [],
    status: "running",
  };
  await runJob(run, issue, fin, dir, () => {}, {
    agent: async () => ({ ...plan, regression: plan.regression.replace("limit(-1)", "limit(0)") }),
    check: async (w, f, k, t) => (k === "red" ? (await import("../src/worker")).verify(w, f, k, t) : "OK"),
  });
  expect(run.status).toBe("failed");
  expect(run.steps.at(-1)?.name).toBe("수정 전 오류 재현");
  expect(run.patch).toBeUndefined();
});

test("only explicit consent for the pinned model enables external evaluation", async () => {
  const config = fixture();
  const report = summarize(input());
  report.issues[1].samples[0].grade = "failed";
  const app = createApp(
    config,
    async () => report,
    async (run) => {
      run.status = "evaluated";
    },
  );
  try {
    await app.refresh();
    const request = { ...start, mode: "loop", scope: "proposal", model: "wrong" };
    expect((await app.handle(req("runs", request))).status).toBe(400);
    const valid = { ...request, model: models.external };
    expect((await app.handle(req("runs", { ...valid, consent: false }))).status).toBe(400);
    expect((await app.handle(req("runs", { ...valid, scope: "unknown" }))).status).toBe(400);
    expect((await app.handle(req("runs", { ...valid, key: "unsafe" }))).status).toBe(400);
    expect((await app.handle(req("runs", valid))).status).toBe(202);
    await Bun.sleep(1);
  } finally {
    app.close();
  }
});

test("a local candidate needs a completed proposal run and reuses its exact evaluation", async () => {
  const config = fixture(),
    report = summarize(input());
  report.issues[1].samples[0].grade = "failed";
  const arena = crypto.randomUUID();
  let submitted: unknown;
  const app = createApp(
    config,
    async () => report,
    async (run, issue, _fin, folder, save, options) => {
      if (run.loop?.scope === "proposal") {
        run.loop.arena = arena;
        run.loop.cases = [{ id: "schedule-lookup", title: "약속", sources: [1], pass: false }];
      } else if (run.loop?.scope === "candidate") {
        submitted = { arena: run.loop.reuse, plan: await options?.agent?.(folder, issue) };
      }
      run.status = run.loop?.scope === "candidate" ? "review" : "evaluated";
      save();
    },
  );
  try {
    await app.refresh();
    const candidate = {
      ...start,
      mode: "loop",
      scope: "candidate",
      consent: false,
      proposal: plan,
      reuse: crypto.randomUUID(),
    };
    expect((await app.handle(req("runs", candidate))).status).toBe(409);
    const res = await app.handle(
      req("runs", { ...start, mode: "loop", scope: "proposal", model: models.external }),
    );
    const { id } = (await res.json()) as { id: string };
    await Bun.sleep(1);
    expect((await app.handle(req("runs", { ...candidate, reuse: id, proposal: null }))).status).toBe(400);
    const result = await app.handle(req("runs", { ...candidate, reuse: id }));
    expect(result.status).toBe(202);
    const repeat = ((await result.json()) as { id: string }).id;
    await Bun.sleep(1);
    expect(submitted).toEqual({ arena, plan });
    const view = await (await app.handle(req("runs/" + repeat))).json();
    expect(view).toMatchObject({ stale: true, canRepeat: true });
    expect(view).not.toHaveProperty("candidate");
    expect(await (await app.handle(req("state"))).text()).not.toContain(plan.regression.slice(0, 8));
    expect((await app.handle(req("runs", { repeat: id }))).status).toBe(409);
    submitted = null;
    expect((await app.handle(req("runs", { repeat, proposal: {} }))).status).toBe(202);
    await Bun.sleep(1);
    expect(submitted).toEqual({ arena, plan });
  } finally {
    app.close();
  }
});
