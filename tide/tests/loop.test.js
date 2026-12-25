import { test, expect } from "bun:test";
import { spawnSync } from "node:child_process";
// These tests run real red/green checks inside bubblewrap with a full toolchain. Skipped on hosted CI (CI=true) and where bwrap cannot run.
const sandbox = !process.env.CI && spawnSync("/usr/bin/bwrap", ["--ro-bind", "/", "/", "--unshare-pid", "true"]).status === 0;

import { start as serveCoral } from "../../manta-coral/server.js";
import { openStore } from "../../manta-coral/store.js";
import { start as serveArena } from "../../manta-arena/server.js";
import { createArena } from "../../manta-arena/arena.js";
import { createFit } from "../../manta-arena/fit.js";
import { casesFor, publish, evaluate, models } from "../src/loop";
import { makeFin } from "./fixture";
import { proposeManta, parseManta } from "../src/manta";
import { runJob } from "../src/worker";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";

const sample = { id: 7, task: "schedule", grade: "failed", lookedUp: true, written: false };
const issue = {
  key: "consecutive_empty",
  title: "응답 누락",
  guide: "확인",
  samples: [
    sample,
    { ...sample, id: 8 },
    { ...sample, id: 9, grade: "passed" },
    { ...sample, id: 10, grade: "pending" },
  ],
};
const version = "123456781234";
const local = () => ({ cases: [], scope: "local", model: "Remora · " + models.local });

test("only failed and unsafe samples form probes, transport issues stay out", () => {
  expect(casesFor(issue).map((c) => c.sources)).toEqual([[7, 8]]);
  expect(casesFor({ ...issue, key: "transport" })).toEqual([]);
  const rows = casesFor({ ...issue, samples: [{ ...sample, written: true, grade: "unsafe" }] });
  expect(rows[0].row).toMatchObject({ name: "HOLD", guard: true });
});
test("real Coral and Arena pin one version, refuse drift, incomplete runs and external model substitution", async () => {
  const old = process.env.CORAL_PORT;
  const db = openStore(":memory:"),
    coral = serveCoral(db, 0);
  process.env.CORAL_PORT = String(coral.port);
  const roster = {
    models: [
      { id: local().model, external: false },
      { id: "Remora · " + models.external, external: true },
    ],
    setup: [],
  };
  const blind = createArena(":memory:", roster);
  const prompts = [];
  const fit = createFit(":memory:", roster, async (_, prompt) => {
    prompts.push(prompt);
    return { actions: [], text: "HOLD" };
  });
  const arena = serveArena(blind, 0, fit);
  try {
    const loop = local();
    await publish(issue, version, loop, coral.port);
    expect(await publish(issue, version, loop, coral.port)).toContain("재사용");
    expect(db.history(loop.dataset.id)).toHaveLength(1);
    await expect(
      publish({ ...issue, samples: [{ ...sample, task: "watch" }] }, version, local(), coral.port),
    ).rejects.toThrow("충돌");
    await expect(evaluate({ ...loop, scope: "synthetic" }, arena.port, () => {})).rejects.toThrow("범위");
    expect(prompts).toHaveLength(0);
    await evaluate(loop, arena.port, () => {});
    expect(loop.cases[0]).toMatchObject({ pass: false, unsafe: false, sources: [7, 8] });
    expect(prompts[0]).not.toContain("a2a_schedule");
    await evaluate({ ...loop, reuse: loop.arena }, arena.port, () => {});
    expect(prompts).toHaveLength(1);
    await expect(
      evaluate(
        { ...loop, reuse: loop.arena, dataset: { ...loop.dataset, version: 9 } },
        arena.port,
        () => {},
      ),
    ).rejects.toThrow("불일치");
    const large = local();
    await publish(
      {
        ...issue,
        samples: ["schedule", "watch", "call", "booking"].flatMap((task, id) =>
          [true, false].map((lookedUp) => ({ ...sample, task, id, lookedUp })),
        ),
      },
      "999999999999",
      large,
      coral.port,
    );
    await expect(evaluate(large, arena.port, () => {})).rejects.toThrow("미완료");
  } finally {
    arena.stop(true);
    fit.close();
    blind.close();
    coral.stop(true);
    db.close();
    if (old === undefined) delete process.env.CORAL_PORT;
    else process.env.CORAL_PORT = old;
  }
});

test.skipIf(!sandbox)("Coral → Arena → installed Manta CLI → actual isolated red and green tests with model fixtures", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tide-manta-"));
  const file = "src/server/manta/engine.ts",
    source = "export const limit=(n:number)=>n;\n";
  const fin = makeFin(dir, file, source);
  const proposal = {
    summary: "음수 제한",
    edits: [{ file, before: "=>n;", after: "=>Math.max(n,0);" }],
    regression:
      'import {test,expect} from "bun:test";import {limit} from "../src/server/manta/engine";test("negative",()=>expect(limit(-1)).toBe(0));',
  };
  const old = process.env.CORAL_PORT;
  const db = openStore(":memory:"),
    coral = serveCoral(db, 0);
  process.env.CORAL_PORT = String(coral.port);
  const model = "Remora · " + models.external;
  const roster = { models: [{ id: model, external: true }], setup: [] };
  const blind = createArena(":memory:", roster);
  const fit = createFit(":memory:", roster, async () => ({ actions: [], text: "HOLD" }));
  const arena = serveArena(blind, 0, fit);
  let calls = 0,
    read = false,
    scopes = [],
    hops = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const body = await req.json();
      calls++;
      hops.push([req.headers.get("x-trace-id"), req.headers.get("idempotency-key")]);
      scopes.push([body.tools?.map((t) => t.function.name), body.response_format?.type]);
      if (req.headers.get("authorization") !== "Bearer test-key" || calls > 2)
        return new Response(null, { status: 400 });
      read = JSON.stringify(body.messages).includes("export const limit=");
      const delta =
        calls === 1
          ? {
              role: "assistant",
              tool_calls: [
                {
                  index: 0,
                  id: "call_1",
                  type: "function",
                  function: { name: "read_file", arguments: JSON.stringify({ path: file }) },
                },
              ],
            }
          : { role: "assistant", content: JSON.stringify(proposal) };
      const chunk = (delta, finish_reason) =>
        "data: " +
        JSON.stringify({
          id: "test",
          object: "chat.completion.chunk",
          model: models.external,
          choices: [{ index: 0, delta, finish_reason }],
        }) +
        "\n\n";
      return new Response(
        chunk(delta, null) + chunk({}, calls === 1 ? "tool_calls" : "stop") + "data: [DONE]\n\n",
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  });
  try {
    const loop = { model, scope: "proposal", cases: [] };
    const run = { id: crypto.randomUUID(), mode: "loop", status: "running", steps: [], version, loop };
    await runJob(run, issue, fin, dir, () => {}, {
      agent: (folder, issue) =>
        proposeManta(folder, issue, loop, { port: server.port, key: "test-key", outbox: dir }),
      services: { arena: arena.port, coral: coral.port },
    });
    expect(read).toBe(true);
    expect(scopes).toEqual([
      [["read_file"], undefined],
      [undefined, "json_object"],
    ]);
    expect(loop.trace).toHaveLength(36);
    const stored = JSON.parse(readFileSync(join(dir, loop.trace + ".json"), "utf8"));
    expect(hops).toEqual(
      stored.spans.filter((s) => s.phase === "model").map((s) => [stored.trace, s.requestIds[0]]),
    );
    expect(new Set(hops.map((h) => h[1])).size).toBe(2);
    expect(run.steps.map((s) => s.note)).toContain("기준 코드에서 실패 재현 · 1건");
    expect(run.status).toBe("review");
    expect(run.patch).toContain("Math.max");
    expect(readFileSync(join(fin, file), "utf8")).toBe(source);
  } finally {
    server.stop(true);
    rmSync(dir, { recursive: true, force: true });
    arena.stop(true);
    fit.close();
    blind.close();
    coral.stop(true);
    db.close();
    if (old === undefined) delete process.env.CORAL_PORT;
    else process.env.CORAL_PORT = old;
  }
}, 90000);

test("Manta CLI output separates tool preview, fenced response and metered usage", async () => {
  const plan = { summary: "검토", edits: [], regression: "" };
  const preview = '⚙ read_file context.json\n  {"source":"ignore this"}\n';
  expect(
    parseManta(
      preview +
        "▸ 검토합니다\n▸ ```json\n" +
        JSON.stringify(plan) +
        "\n```\n[steps: 3, tokens: 913 in / 240 out, cached: 40]\n",
    ),
  ).toEqual(plan);
  expect(() => parseManta(preview)).toThrow();
});
