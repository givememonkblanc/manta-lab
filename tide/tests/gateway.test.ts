import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gateway } from "../src/gateway";

test("only Remora receives the monitor token, and only public route counters reach Tide", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tide-gateway-"));
  let service = "manta-serve",
    metrics = 0,
    bad = false;
  const api = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      if (new URL(req.url).pathname === "/healthz") return Response.json({ status: "ok", service });
      metrics++;
      if (req.headers.get("authorization") !== "Bearer monitor-marker")
        return new Response(null, { status: 403 });
      return Response.json({
        models: [
          {
            id: "chat",
            ready: true,
            completed: bad ? -1 : 6,
            active: 0,
            waiting: 1,
            failed: 1,
            rejected: 1,
            cancelled: 0,
            timedOut: 1,
            secret: "extra-marker",
          },
        ],
      });
    },
  });
  try {
    const port = api.port!;
    mkdirSync(join(dir, "remora"));
    mkdirSync(join(dir, "rustcode"));
    writeFileSync(join(dir, "remora/metrics.key"), "monitor-marker");
    writeFileSync(
      join(dir, "rustcode/config.toml"),
      `default_backend="native"
default_provider="openai"
default_model="chat"
default_base_url="http://127.0.0.1:${port}/v1"
default_api_key="private-marker"`,
    );
    writeFileSync(
      join(dir, "remora/router.json"),
      JSON.stringify({
        port,
        models: [{ id: "chat", runtime: "manta-serve", baseUrl: "http://127.0.0.1:8341/v1" }],
      }),
    );
    expect((await gateway(port, dir)).ok).toBe(false);
    expect(metrics).toBe(0);
    service = "remora";
    const good = await gateway(port, dir);
    expect(good).toMatchObject({
      ok: true,
      profile: { selected: true, model: "chat", serve: true },
      routes: [{ id: "chat", ready: true, completed: 6, waiting: 1, errors: 3 }],
    });
    expect(JSON.stringify(good)).not.toContain("marker");
    bad = true;
    const invalid = await gateway(port, dir);
    expect(invalid.ok).toBe(true);
    expect(invalid).not.toHaveProperty("routes");
    writeFileSync(join(dir, "rustcode/config.toml"), 'default_backend="agy"');
    expect((await gateway(port, dir)).profile).toMatchObject({ selected: false });
  } finally {
    api.stop(true);
    rmSync(dir, { recursive: true, force: true });
  }
});
