// Exercise the real HTTP handler with an isolated SQLite database and no model upstream.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { start } from "../server";
import { store } from "../src/telemetry/store";
import { fixture } from "../src/telemetry/simulation";

async function run(actions: number) {
  const dir = mkdtempSync(join(tmpdir(), "reef-bench-"));
  try {
    const db = store(join(dir, "traces.sqlite"));
    try {
      for (let i = 0; i < actions; i++) for (const span of fixture(i).steps) db.add(span);
    } finally {
      db.close();
    }
    const app = start({
      LLMOPS_PORT: "0",
      LLMOPS_DATA: dir,
      FIN_RUN_DIR: process.env.FIN_RUN_DIR,
      FIN_BASELINE_DIR: process.env.FIN_BASELINE_DIR,
    });
    try {
      const url = app.server.url.origin + "/api/overview";
      const first = await fetch(url),
        etag = first.headers.get("etag");
      const data = (await first.json()) as { audit: { dispatches: number }; fin: { rows: unknown[] } };
      assert.equal(data.audit.dispatches, actions);
      for (const conditional of [false, true]) {
        const timings: number[] = [];
        let bytes = 0;
        for (let i = -5; i < 40; i++) {
          const t = performance.now();
          const r = await fetch(url, { headers: conditional && etag ? { "If-None-Match": etag } : {} });
          bytes = (await r.arrayBuffer()).byteLength;
          assert.equal(r.status, conditional && etag ? 304 : 200);
          if (i >= 0) timings.push(performance.now() - t);
        }
        timings.sort((a, b) => a - b);
        console.log(
          JSON.stringify({
            fin: data.fin.rows.length,
            spans: actions * 4,
            conditional,
            bytes,
            medianMs: +((timings[19] + timings[20]) / 2).toFixed(3),
            p95Ms: +timings[37].toFixed(3),
          }),
        );
      }
    } finally {
      await app.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
await run(0);
await run(2500);
