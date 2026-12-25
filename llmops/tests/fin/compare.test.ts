import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { comparison, pairRuns } from "../../src/fin/compare";
import { parseFin } from "../../src/fin/observations";
import { finSource } from "../../src/fin/source";
import { agentReport } from "../../src/fin/agent";
import { rpc } from "../../src/api/mcp";

function fixture(ids: string[], completed: string[] = []) {
  const lines = (rows: object[]) => rows.map((x) => JSON.stringify(x) + "\n").join("");
  return [
    lines(ids.map((_, i) => ({ done: i + 1, at: new Date(), tasks: { call: i + 1 }, elapsedMs: 10 + i }))),
    lines(
      ids.map((id, i) => ({
        id,
        elapsedMs: 10 + i,
        facts: {},
        events: completed.includes(id) ? [{ type: "dialApproved" }, { type: "dial" }] : [],
        diagnostic: { tools: ["lookup"], responses: [200], reply: "" },
      })),
    ),
  ] as const;
}
test("pair identical cases by private ID, independent of order, never use full-run denominators", () => {
  const before = parseFin(...fixture(["privateA", "privateB", "privateC"], ["privateA"]));
  const after = parseFin(...fixture(["privateB", "privateA", "privateX"], ["privateB", "privateX"]));
  const a = pairRuns(before, after);
  expect(a.matched).toBe(2);
  expect(a.pairs.map((p) => [p.baseId, p.id, p.change])).toEqual([
    [2, 1, "gained"],
    [1, 2, "lost"],
  ]);
  expect(a.current.complete).toBe(1);
  expect(a.current.medianMs).toBe(10.5);
  expect(JSON.stringify([before, after, a])).not.toContain("private");
  expect(pairRuns(before, [{ ...after[0], task: "booking" }]).matched).toBe(0);
  expect(pairRuns([], after).current.medianMs).toBeNull();
});
test("baseline is opt-in, dataset and collector are checked, incomplete sources are suppressed", async () => {
  const dir = mkdtempSync(tmpdir() + "/reef-compare-");
  function build(folder: string, dataset: string) {
    const [p, r] = fixture(["privateX"], folder === "new" ? ["privateX"] : []);
    const root = dir + "/" + folder;
    for (const name of ["eval/fin-hard-v1", "observations", "scripts"])
      mkdirSync(root + "/" + name, { recursive: true });
    writeFileSync(root + "/progress.jsonl", p);
    writeFileSync(root + "/observations/observations.jsonl", r);
    const files = { "eval/fin-hard-v1/manifest.json": dataset, "scripts/measure-hard-e1.ts": folder };
    writeFileSync(
      root + "/manifest.sha256",
      Object.entries(files)
        .map(([file, value]) => {
          writeFileSync(root + "/" + file, value);
          return Bun.SHA256.hash(value, "hex") + "  " + file + "\n";
        })
        .join(""),
    );
    return root;
  }
  try {
    const old = build("old", "v1"),
      cur = build("new", "v1");
    const fin = finSource(cur),
      compare = comparison(cur, old);
    expect(comparison(cur)(fin()).state).toBe("off");
    expect(compare(fin())).toMatchObject({ state: "ready", matched: 1, collectorChanged: true });
    expect(compare({ ...fin(), state: "stale" }).state).toBe("unavailable");
    const m = await rpc(
      { id: 1, method: "tools/call", params: { name: "agent_compare" } },
      fin,
      () => [],
      compare,
    ).text();
    expect(m).toContain("gained");
    expect(m).not.toContain("privateX");
    expect(comparison(cur, build("other", "v2"))(fin()).state).toBe("different_dataset");
    writeFileSync(old + "/scripts/measure-hard-e1.ts", "changed");
    expect(comparison(cur, old)(fin()).state).toBe("unverified");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("prioritizes observed failures, preserves other evidence and separates unknown causes", () => {
  const [progress, obs] = fixture(["private"]);
  const diagnose = (patch: object) =>
    parseFin(
      progress,
      JSON.stringify({
        ...JSON.parse(obs),
        diagnostic: { reply: "", tools: ["clarify"], responses: [200], ...patch },
      }) + "\n",
    )[0];
  const rows = [
    diagnose({ responses: [0], issue: "timeout" }),
    diagnose({ responses: [0] }),
    diagnose({ responses: [503] }),
    diagnose({ tools: ["lookup"] }),
    diagnose({ tools: [] }),
    diagnose({ rejectedTools: [{ name: "phone_call" }] }),
    diagnose({}),
  ];
  expect(rows.map((r) => r.diagnosis)).toEqual([
    "timeout",
    "unknown_transport",
    "provider_http",
    "lookup_only",
    "no_tool",
    "rejected",
    "unknown",
  ]);
  expect(rows[0].flags).toContain("unknown_transport");
  expect(agentReport(rows).diagnoses.reduce((n, d) => n + d.runs, 0)).toBe(rows.length);
});
