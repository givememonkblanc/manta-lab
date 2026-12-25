import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { start } from "../../server";

test("Reef reads only complete metric rows and ignores links, invalid data and private fields", async () => {
  const root = mkdtempSync(join(tmpdir(), "reef-train-"));
  const app = start({ LLMOPS_PORT: "0", LLMOPS_DATA: root });
  const url = new URL("/api/training", app.server.url);
  const dir = join(root, "training");
  try {
    expect(await (await fetch(url)).json()).toEqual([]);
    mkdirSync(dir);
    const row = {method:"lora", step:10, steps:60, world_size:2, best_step:10, best_loss:0.5,
      valid:{loss:0.5}, peak_allocated_mib:1024, prompt:"private", secret:"never"};
    writeFileSync(join(dir,"run.jsonl"), JSON.stringify(row) + "\n{");
    writeFileSync(join(dir,"bad.jsonl"), JSON.stringify({...row,step:999}) + "\n");
    symlinkSync(join(dir,"run.jsonl"), join(dir,"link.jsonl"));
    const res = await fetch(url);
    const text = await res.text();
    expect(text).not.toContain("private");
    expect(text).not.toContain("never");
    const items = JSON.parse(text);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({id:"run", gpus:2, step:10, bestLoss:0.5});
    expect((await fetch(url, {headers:{Origin:"https://example.com"}})).status).toBe(403);
  } finally {
    await app.close();
    rmSync(root, {recursive:true, force:true});
  }
});
