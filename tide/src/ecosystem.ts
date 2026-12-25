import type { Database } from "bun:sqlite";
import { gateway } from "./gateway";
import { homedir } from "node:os";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { files, projects, inventory } from "./projects";
import { snapshot, type Run } from "./worker";

type Result = { key: string; name: string; port?: number; ok: boolean; note: string; optional?: boolean };
type Health = Result & {
  at: number;
  since: number;
  status: "healthy" | "standby" | "warning" | "down";
  history: string;
  seen: boolean;
};
type Incident = { key: string; name: string; start: number; end?: number; note: string };
type Revision = { key: string; digest: string; since: number };
export type Fleet = {
  sources?: ReturnType<typeof inventory>;
  at: number;
  services: Health[];
  incidents: Incident[];
  revisions: Revision[];
};
const blank: Fleet = { at: 0, services: [], incidents: [], revisions: [] };

export function record(last: Fleet, results: Result[], at: number): Fleet {
  const incidents = last.incidents.map((i) => ({ ...i }));
  const services = results.map((r): Health => {
    const prior = last.services.find((s) => s.key === r.key);
    const seen = r.ok || !!prior?.seen;
    const active = incidents.find((i) => i.key === r.key && !i.end);
    const repeated = prior?.status === "warning" && at - prior.since >= 45000 && at - prior.at < 180000;
    const status = r.ok
      ? "healthy"
      : r.optional && !seen
        ? "standby"
        : active || repeated
          ? "down"
          : "warning";
    const since = prior && prior.status === status && at - prior.at < 180000 ? prior.since : at;
    if (status === "down" && !active)
      incidents.unshift({ key: r.key, name: r.name, start: prior?.since ?? at, note: r.note });
    if (r.ok && active) active.end = at;
    const history = (
      (prior?.history ?? "") + { healthy: "g", standby: "s", warning: "w", down: "d" }[status]
    ).slice(-30);
    return { ...r, at, since, status, history, seen };
  });
  return {
    at,
    services,
    incidents: [...incidents.filter((x) => !x.end), ...incidents.filter((x) => x.end).slice(0, 50)],
    revisions: last.revisions,
  };
}

async function http(
  key: string,
  name: string,
  port: number,
  path: string,
  describe: (body: any) => string | null,
  optional = false,
): Promise<Result> {
  const base = { key, name, port, optional };
  try {
    const resp = await fetch("http://127.0.0.1:" + port + path, {
      signal: AbortSignal.timeout(4000),
      redirect: "error",
      headers: key === "coral" ? { "X-Coral": "1" } : {},
    });
    if (!resp.ok) return { ...base, ok: false, note: "HTTP " + resp.status };
    const note = describe(await resp.json());
    return { ...base, ok: !!note, note: note ?? "응답 형식 불일치" };
  } catch {
    return { ...base, ok: false, note: "연결 또는 응답 확인 실패" };
  }
}

async function core(): Promise<Result> {
  const base = { key: "core", name: "Manta Core" };
  try {
    const child = Bun.spawn([join(homedir(), ".local/bin/manta"), "--version"], {
      env: { PATH: "/usr/bin:/bin" },
      stdout: "pipe",
      stderr: "ignore",
      timeout: 4000,
    });
    const version = (await new Response(child.stdout).text()).trim();
    if ((await child.exited) === 0 && /^manta [\d.]+[-\w.]*$/.test(version))
      return { ...base, ok: true, note: "실행 파일 · " + version.slice(6, 40) };
  } catch {}
  return { ...base, ok: false, note: "실행 파일 점검 실패" };
}

// A valid overview can have no Fin run, or a Fin run that cannot be graded.
export function reefHealth(online: boolean, port: number): Promise<Result> {
  if (online)
    return Promise.resolve({ key: "reef", name: "Reef", port, ok: true, note: "실행 추적 API 응답" });
  return http("reef", "Reef", port, "/api/overview", (x) =>
    Array.isArray(x?.spans) && Array.isArray(x?.fin?.rows) ? "실행 추적 API 응답" : null,
  );
}

export async function probe(
  online: boolean,
  reef: number,
  tide: number,
  coral: number,
  remora: number,
  arena = 8344,
) {
  return Promise.all<Result>([
    http("fin", "Fin", 7900, "/api/health", (x) =>
      x?.service === "fin" && x.ok === true && x.manta?.available === true
        ? x.manta.connected
          ? "Manta 연결 중"
          : "Manta 사용 가능"
        : null,
    ),
    core(),
    gateway(remora, process.env.XDG_CONFIG_HOME || join(homedir(), ".config")),
    http("serve", "Manta Serve", 8341, "/healthz", (x) => (x?.status === "ok" ? "서빙 API 응답" : null)),
    http("model", "DeepSeek", 18098, "/health", (x) => (x?.status === "ok" ? "모델 연결 경로 응답" : null)),
    reefHealth(online, reef),
    http("arena", "Manta Arena", arena, "/api/state", (x) =>
      Array.isArray(x?.models) && typeof x.running === "boolean" ? "모델 평가 API 응답" : null,
    ),
    http(
      "coral",
      "Manta Coral",
      coral,
      "/api/arena",
      (x) => (Array.isArray(x) ? "평가 데이터셋 API 응답" : null),
      true,
    ),
    { key: "tide", name: "Tide", port: tide, ok: true, note: "점검 루프 실행 중" },
  ]);
}

export function revisions(last: Revision[], root: string, now: number) {
  return projects.map((p) => {
    const dir = join(root, p.dir);
    let digest = "";
    try {
      if (p.key !== "coral" || existsSync(join(dir, "tests/store.test.js")))
        digest = snapshot(dir, undefined, files(p, dir));
    } catch {
      /* Missing or unsafe files must never trigger code execution. */
    }
    const old = last.find((x) => x.key === p.key);
    return { key: p.key, digest, since: old?.digest === digest ? old.since : now };
  });
}

export function due(revs: Revision[], runs: Run[], now: number) {
  return revs
    .filter(
      (r) =>
        r.digest && now - r.since >= 120000 && runs.find((x) => x.project === r.key)?.version !== r.digest,
    )
    .sort((a, b) => a.since - b.since)[0];
}

export function ecosystem(db: Database, root: string, auto: boolean) {
  db.exec("CREATE TABLE IF NOT EXISTS fleet (id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
  const row = db.query("SELECT data FROM fleet WHERE id=1").get() as { data: string } | null;
  let state: Fleet = row ? JSON.parse(row.data) : blank;
  function collect(results: Result[], now = Date.now()) {
    const next = record(state, results, now);
    next.revisions = revisions(state.revisions, root, now);
    next.sources = inventory(root);
    for (const s of next.services) {
      const prev = state.services.find((old) => old.key === s.key);
      if (s.status === "down" && prev?.status !== "down") console.warn("서비스 장애", s.name, s.note);
      if (s.status === "healthy" && prev?.status === "down") console.info("서비스 복구", s.name);
    }
    db.query("INSERT OR REPLACE INTO fleet VALUES (1,?)").run(JSON.stringify(next));
    state = next;
  }
  function view() {
    return { ...state, auto, projects: projects.map((p) => ({ key: p.key, name: p.name, types: p.types })) };
  }
  function candidate(runs: Run[], key?: string) {
    const rev = key
      ? state.revisions.find((r) => r.key === key)
      : auto
        ? due(state.revisions, runs, Date.now())
        : undefined;
    if (!rev?.digest) return;
    const project = projects.find((p) => p.key === rev.key);
    if (project) return { project, digest: rev.digest };
  }
  return { collect, view, candidate };
}
