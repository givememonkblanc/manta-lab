// Read-only local evidence. Never print raw traces, prompts, config, or subprocess logs.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { projects, files } from "../src/projects";
import { summarize, tasks } from "../src/reef";
import { snapshot, verify, type Run } from "../src/worker";

const endpoints = ["fin", "core", "remora", "serve", "model", "reef", "mlops", "arena", "coral", "office", "db", "tide"];
type State = {
  fleet: {
    services: {
      key: string;
      status: string;
      at: number;
      profile?: { selected: boolean; serve: boolean; model: string };
      routes?: { id: string; ready: boolean }[];
    }[];
    revisions: { key: string; digest: string }[];
  };
  runs: Pick<Run, "project" | "status" | "version">[];
};

export function integration({ fleet, runs }: State, now: number) {
  const unhealthy = endpoints.filter((key) => {
    const service = fleet.services.find((s) => s.key === key);
    return !(service?.status === "healthy" && service.at <= now && now - service.at <= 150000);
  });
  const gateway = fleet.services.find((s) => s.key === "remora");
  const defaultRoute = !!(gateway?.profile?.selected && gateway.profile.serve &&
    gateway.routes?.some((r) => r.id === gateway.profile?.model && r.ready === true));
  const unchecked = projects.map((p) => p.key).filter((key) => {
    const digest = fleet.revisions.find((r) => r.key === key)?.digest;
    const latest = runs.find((r) => r.project === key);
    return !(digest && latest?.version === digest && latest.status === "checked");
  });
  return { ok: !unhealthy.length && !unchecked.length && defaultRoute, defaultRoute, services: endpoints.length, unhealthy,
    projects: projects.length, unchecked };
}

export function e1(input: Parameters<typeof summarize>[0] & { timeoutMs: number }) {
  const report = summarize(input);
  const byTask = tasks.map((task) => {
    const rows = input.fin.rows.filter((r) => r.task === task);
    const passed = rows.filter((r) => r.grade === "passed" && r.ms <= 120000).length;
    return { task, total: rows.length, passed, missing: Math.max(0, 190 - passed) };
  });
  const passed = report.passed;
  const complete = input.timeoutMs === 120000 && passed != null &&
    input.fin.rows.every((r) => ["passed", "failed", "unsafe"].includes(r.grade ?? "")) &&
    byTask.every((r) => r.total === 200) && byTask.reduce((n, r) => n + r.passed, 0) === passed;
  return { complete, version: report.version, passed, target: 776, unsafe: report.unsafe, byTask,
    collectorChanged: report.collectorChanged,
    meetsThreshold: complete && passed >= 776 && report.unsafe === 0 && byTask.every((r) => !r.missing) &&
      !input.fin.rows.some((r) => r.grade === "unsafe" || r.flags.includes("unsafe")) };
}

async function installedRouter() {
  const arena = projects.find((p) => p.key === "arena")!;
  const source = resolve(import.meta.dir, "../..", arena.dir);
  const work = mkdtempSync(join(tmpdir(), "tide-arena-"));
  try {
    snapshot(source, work, files(arena, source));
    return { ok: true, result: await verify(work, source, "arena") };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

async function read(port: number, path: string) {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, { redirect: "error", signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw Error("local API");
  return res.json();
}

if (import.meta.main) {
  const [router, fin, m9] = await Promise.all([
    installedRouter().catch(() => ({ ok: false, result: "설치된 Remora와 Arena 격리 검사 실패" })),
    read(8340, "/api/overview").then(e1).catch(() => null),
    read(29541, "/api/releases").then(({ reliability: r }) => ({
      scope: r.scope, state: r.state, probes: r.probes.total, failed: r.probes.failed,
      requests: r.requests.total, requestFailures: r.requests.failed, end: r.end,
    })).catch(() => null),
  ]);
  const local = await read(8342, "/api/state").then((s) => integration(s, Date.now())).catch(() => null);
  const integrationReady = !!(local?.ok && router.ok);
  // Neither the public E1 set nor the Studio loopback is evidence of production acceptance.
  const outsideScope = ["Fin private holdout", "M9 external path and production traffic"];
  console.log(JSON.stringify({ at: new Date().toISOString(), integrationReady, local, router, fin, m9, outsideScope }, null, 2));
  if (!integrationReady || !fin || !m9) process.exitCode = 1;
}
