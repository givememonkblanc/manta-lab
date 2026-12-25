import { diagnostics } from "../telemetry/diagnostics";
import { followRoutes } from "../telemetry/routes";
import { dashboard } from "../reports";
import { simulate } from "../telemetry/simulation";
import { comparison } from "../fin/compare";
import { rpc } from "./mcp";
import { mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { timingSafeEqual } from "node:crypto";
import { finSource, outputDir } from "../fin/source";
import { trainingRuns } from "./training";
import { servingMonitor } from "./serving";
import { forward } from "./gateway";
import { event, uuid } from "../telemetry/events";
import { drainManta } from "../telemetry/manta";
import { store } from "../telemetry/store";

const root = join(import.meta.dir, "../..");

// The public URLs stay stable even when the files are grouped on disk.
const assets = new Map([
  ["/", "index.html"],
  ["/style.css", "style.css"],
  ["/app.js", "js/app.js"],
  ["/ui.js", "js/ui.js"],
  ["/summary.js", "js/summary.js"],
  ["/agents.js", "js/agents.js"],
  ["/outcomes.js", "js/outcomes.js"],
  ["/detail.js", "js/detail.js"],
  ["/records.js", "js/records.js"],
]);

const headers = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy":
    "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
};

function readSettings(env: Record<string, string | undefined>) {
  const dir = env.LLMOPS_DATA ?? join(root, "data");
  const endpoint = env.LLMOPS_UPSTREAM;
  const timeoutMs = Number(env.LLMOPS_TIMEOUT_MS ?? 120000);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 600000) throw new Error("Invalid timeout");
  if (endpoint) {
    const url = new URL(endpoint);
    const localHttp = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    const invalidLocation = url.username || url.password || url.search || url.hash;
    if (invalidLocation || !(url.protocol === "https:" || localHttp)) {
      throw new Error("Use HTTPS or loopback HTTP");
    }
  }
  const token =
    env.LLMOPS_TOKEN ?? (env.LLMOPS_TOKEN_FILE ? readFileSync(env.LLMOPS_TOKEN_FILE, "utf8").trim() : undefined);
  const bearer = token && token.length >= 24 ? Buffer.from("Bearer " + token) : undefined;
  return { dir, endpoint, timeoutMs, bearer };
}

function authorized(req: Request, expected?: Buffer) {
  if (!expected) return false;
  const actual = Buffer.from(req.headers.get("authorization") ?? "");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function start(env: Record<string, string | undefined> = process.env) {
  const { dir, endpoint, timeoutMs, bearer } = readSettings(env);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const serving = servingMonitor(env);
  // Only server-configured runs are addressable. A URL never supplies a filesystem path.
  const runs = [
    { id: "current", label: "최신 하네스", dir: env.FIN_RUN_DIR, base: env.FIN_BASELINE_DIR },
    { id: "baseline", label: "비교 빌드", dir: env.FIN_BASELINE_DIR, base: env.FIN_SKILLS_DIR || env.FIN_PREVIOUS_DIR || env.FIN_ARCHIVE_DIR },
    { id: "skills", label: "스킬 적용 빌드", dir: env.FIN_SKILLS_DIR, base: env.FIN_PREVIOUS_DIR || env.FIN_ARCHIVE_DIR },
    { id: "previous", label: "이전 안전성 빌드", dir: env.FIN_PREVIOUS_DIR, base: env.FIN_ARCHIVE_DIR },
    { id: "archive", label: "최초 평가", dir: env.FIN_ARCHIVE_DIR, base: env.FIN_ARCHIVE_BASELINE_DIR },
  ].filter((r) => r.id === "current" || r.dir).map((r) => ({
    id: r.id, label: r.label, fin: finSource(r.dir), compare: comparison(r.dir, r.base),
    source: () => r.dir && Bun.SHA256.hash(resolve(outputDir(r.dir)), "hex"),
  }));
  const { fin, compare } = runs[0];
  const choices = runs.map(({id, label}) => ({id, label}));
  const db = store(join(dir, "traces.sqlite"));
  const { overview, readAudit } = dashboard(db, !!endpoint && !!bearer, timeoutMs);
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: Number(env.LLMOPS_PORT ?? 8340),
    idleTimeout: 0,
    maxRequestBodySize: 4 * 1024 * 1024,
    error() {
      return new Response("Internal error", { status: 500 });
    },
    async fetch(req) {
      const url = new URL(req.url),
        path = url.pathname;
      if (
        !["127.0.0.1", "localhost"].includes(url.hostname) ||
        (req.headers.has("origin") && req.headers.get("origin") !== url.origin)
      )
        return new Response(null, { status: 403 });
      if (req.method === "GET") {
        const file = assets.get(path);
        if (file) return new Response(Bun.file(join(root, "public", file)), { headers });
        if (path === "/api/training") {
          return Response.json(trainingRuns(join(dir, "training")), { headers });
        }
        if (path === "/api/diagnostics") {
          const at = Date.now();
          return Response.json({ at, listening: collector?.listening() ?? false,
            ...diagnostics(db.windowHops(at - 3600000, at)) }, { headers });
        }
        if (path === "/api/serving") {
          if (!serving) return new Response(null, { status: 204, headers });
          try {
            return Response.json(await serving(), { headers });
          } catch {
            return new Response(null, { status: 503, headers });
          }
        }
        if (path === "/api/fin/status") {
          if (!authorized(req, bearer)) return new Response(null, { status: 401, headers });
          const { state, rows, score, scoreInvalid } = fin();
          return Response.json({
            state, count: rows.length,
            scoreInvalid: !!scoreInvalid,
            score: score && { passed: score.passed, unsafe: score.unsafe, pass: score.pass },
          }, { headers });
        }
        if (path === "/api/fin/source") {
          const run = runs.find((r) => r.source() === url.searchParams.get("id"));
          if (!run) return new Response(null, { status: 404, headers });
          const snap = run.fin();
          return Response.json({ id: run.id, state: snap.state, count: snap.rows.length }, { headers });
        }
        if (path === "/api/overview") {
          const run = runs.find((r) => r.id === (url.searchParams.get("run") ?? "current"));
          if (!run) return new Response(null, { status: 404, headers });
          const snapshot = run.fin();
          const { body, etag } = overview(snapshot, run.compare(snapshot), { id: run.id, choices });
          const unchanged = req.headers.get("if-none-match") === etag;
          return new Response(unchanged ? null : body, {
            status: unchanged ? 304 : 200,
            headers: { ...headers, ETag: etag },
          });
        }
        if (path === "/api/simulation") return Response.json(simulate(), { headers });
        const prefix = "/api/trace/";
        if (path.startsWith(prefix)) {
          const trace = path.slice(prefix.length);
          if (trace.endsWith("/route") && uuid(trace.slice(0, -6)))
            return Response.json(db.route(trace.slice(0, -6).toLowerCase()), { headers });
          if (uuid(trace)) return Response.json(db.detail(trace.toLowerCase()), { headers });
        }
      }
      if (req.method === "POST" && path === "/mcp") {
        if (!req.headers.get("content-type")?.includes("application/json"))
          return new Response(null, { status: 415 });
        return rpc(await req.json().catch(() => null), fin, db.recent, compare, readAudit);
      }
      if (req.method === "POST" && ["/api/events", "/v1/chat/completions"].includes(path)) {
        if (!authorized(req, bearer)) return new Response("Unauthorized", { status: 401 });
        if (path === "/api/events") {
          const record = event(await req.json().catch(() => null));
          if (!record) return new Response("Invalid event", { status: 400 });
          const status = db.add(record);
          if (status === "conflict") return new Response("Span ID conflict", { status: 409 });
          return Response.json(
            { trace: record.trace, status },
            { status: status === "duplicate" ? 200 : 201, headers },
          );
        }
        if (!endpoint) return new Response("No upstream configured", { status: 503 });
        return forward(req, { endpoint, key: env.LLMOPS_UPSTREAM_KEY, timeoutMs, save: (s) => db.add(s) });
      }
      return new Response("Not found", { status: 404 });
    },
  });
  const collector = env.LLMOPS_ROUTE_JOURNAL === "1" ? followRoutes(db) : undefined;
  const inbox = env.LLMOPS_MANTA_INBOX;
  if (inbox) drainManta(inbox, db);
  const timer = inbox ? setInterval(() => drainManta(inbox, db), 2000) : undefined;
  return {
    server,
    close: async () => {
      clearInterval(timer);
      collector?.stop();
      await server.stop(true);
      db.close();
    },
  };
}
