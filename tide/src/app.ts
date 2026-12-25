import { Database } from "bun:sqlite";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { ecosystem, probe } from "./ecosystem";
import { type Project } from "./projects";
import { recovery, routeReady } from "./recovery";
import { readDiagnostics, fetchReef, type Snapshot, type Issue } from "./reef";
import { casesFor, models, ports } from "./loop";
import { runJob, snapshot, suites, type Proposal, type Run } from "./worker";

type Config = {
  dir: string;
  fin: string;
  origin: string;
  reef: string;
  operations?: { recover?: boolean; auto: boolean; coral: number; arena?: number; remora: number };
};
export function createApp(config: Config, source = fetchReef, worker = runJob) {
  const { dir, fin, origin, reef } = config;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new Database(join(dir, "tide.db"), { create: true, strict: true });
  db.exec(
    "PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS state (id TEXT PRIMARY KEY, data TEXT NOT NULL)",
  );
  const put = db.query("INSERT OR REPLACE INTO state VALUES (?,?)");
  const load = (key: string) =>
    (db.query("SELECT data FROM state WHERE id=?").get(key) as { data: string } | null)?.data;
  const save = (run: Run) => put.run(run.id, JSON.stringify(run));
  const list = () =>
    (
      db.query("SELECT data FROM state WHERE id!='reef' ORDER BY json_extract(data,'$.at') DESC").all() as {
        data: string;
      }[]
    ).map((row) => JSON.parse(row.data) as Run);
  for (const run of list())
    if (run.status === "running") {
      run.status = "failed";
      run.summary = "서버 재시작으로 중단되었습니다. 자동으로 재실행하지 않습니다.";
      save(run);
    }
  const ops = config.operations;
  const services = { coral: ops?.coral ?? ports.coral, arena: ops?.arena ?? ports.arena };
  const fleet = ops ? ecosystem(db, dirname(fin), ops.auto) : undefined;
  const repair = ops ? recovery(db, !!ops.recover && ops.remora === 8343) : undefined;
  let diagnostics: Awaited<ReturnType<typeof readDiagnostics>> = null;
  let recheck: { at: number; ready: boolean; trace: string } | null = null;
  function launch(run: Run, issue: Issue, project?: Project, candidate?: Proposal) {
    const folder = mkdtempSync(join(dir, "work-"));
    save(run);
    busy = true;
    const persist = () => {
      if (run.status === "review" && candidate) run.candidate = candidate;
      save(run);
    };
    const exec = project
      ? runJob(run, issue, join(dirname(fin), project.dir), folder, () => save(run), { project })
      : worker(run, issue, fin, folder, persist, {
          services,
          agent: candidate ? async () => candidate : undefined,
        });
    void exec
      .catch(() => {
        run.status = "failed";
        run.summary = "실행 중 오류가 발생했습니다.";
        save(run);
      })
      .finally(() => {
        busy = false;
        rmSync(folder, { recursive: true, force: true });
        if (run.project) console.info("프로젝트 검사", run.project, run.status, run.id);
      });
  }
  function checkProject(key?: string) {
    if (!fleet || busy) return;
    const candidate = fleet.candidate(list(), key);
    if (!candidate) return;
    const { project, digest } = candidate;
    const issue = {
      key: "ci-" + project.key,
      title: project.name + " 회귀 검사",
      priority: 2,
      guide: "",
      samples: [],
    };
    const run: Run = {
      id: crypto.randomUUID(),
      at: Date.now(),
      mode: "check",
      status: "running",
      steps: [],
      project: project.key,
      automatic: key === undefined,
      key: issue.key,
      title: issue.title,
      total: 0,
      version: digest,
    };
    launch(run, issue, project);
    return run.id;
  }
  let report: Snapshot | null = JSON.parse(load("reef") ?? "null");
  let online = false,
    busy = false,
    pending: Promise<void> | null = null;
  const refresh = () =>
    (pending ??= (async () => {
      try {
        const next = await source(reef);
        put.run("reef", JSON.stringify(next));
        report = next;
        online = true;
      } catch {
        online = false;
      }
      if (fleet && ops) {
        const poll = () =>
          probe(
            online,
            Number(new URL(reef).port),
            Number(new URL(origin).port),
            ops.coral,
            ops.remora,
            services.arena,
          );
        const [results, evidence] = await Promise.all([poll(), readDiagnostics(reef)]);
        fleet.collect(results);
        diagnostics = evidence;
        if (await repair?.run(fleet.view())) fleet.collect(await poll());
        const failure = evidence?.latest[0];
        if (
          ops.remora === 8343 &&
          evidence?.listening &&
          failure &&
          failure.at > (recheck?.at ?? 0) &&
          Math.abs(Date.now() - failure.at) < 180000
        ) {
          const ready = await routeReady();
          recheck = { at: Date.now(), ready, trace: failure.trace };
        }
        checkProject();
      }
    })().finally(() => {
      pending = null;
    }));

  const json = (value: unknown, status = 200) => Response.json(value, { status });
  const error = (message: string, status = 400) => json({ error: message }, status);
  async function route(req: Request) {
    const path = new URL(req.url).pathname;
    if (
      req.headers.get("host") !== new URL(origin).host ||
      (req.headers.has("origin") && req.headers.get("origin") !== origin) ||
      (req.headers.get("sec-fetch-site") === "cross-site" && req.headers.get("sec-fetch-mode") !== "navigate")
    )
      return error("로컬 접근만 허용합니다.", 403);
    if (req.method === "GET") {
      if (["/", "/app.js", "/style.css", "/tide.svg", "/icons.js", "/fleet.js"].includes(path))
        return new Response(
          Bun.file(join(import.meta.dir, "../public", path === "/" ? "/index.html" : path)),
        );
      if (path === "/api/state")
        return json({
          report,
          fleet: fleet?.view(),
          recovery: repair?.view(),
          diagnostics,
          recheck,
          online,
          busy,
          reef,
          suites,
          codex: !!Bun.which("codex"),
          loop: {
            ...services,
            models,
            counts: Object.fromEntries((report?.issues ?? []).map((i) => [i.key, casesFor(i).length])),
          },
          runs: list().map(({ patch, candidate, ...run }) => ({ ...run, changed: !!patch })),
        });
      const match = path.match(/^\/api\/runs\/([0-9a-f-]{36})(\/patch)?$/);
      if (match) {
        const item = load(match[1]);
        if (!item) return error("작업을 찾을 수 없습니다.", 404);
        const run: Run = JSON.parse(item);
        if (!match[2]) {
          const { candidate, ...view } = run;
          if (run.status === "review")
            return json({ ...view, stale: snapshot(fin) !== run.digest, canRepeat: !!candidate });
          return json(view);
        }
        if (run.status !== "approved" || !run.patch) return error("승인이 필요합니다.", 403);
        return new Response(run.patch, {
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Content-Disposition": 'attachment; filename="tide-' + run.id + '.patch"',
          },
        });
      }
      return error("찾을 수 없습니다.", 404);
    }
    if (
      req.method !== "POST" ||
      req.headers.get("origin") !== origin ||
      req.headers.get("x-tide") !== "1" ||
      req.headers.get("content-type") !== "application/json"
    )
      return error("요청이 거절됐습니다.", 403);
    if (path === "/api/sync") {
      await refresh();
      return online
        ? json({ ok: true })
        : error("Fin 평가를 동기화할 수 없습니다. 이전 기록을 유지합니다.", 503);
    }
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") return error("요청을 확인하세요.");
    if (path === "/api/checks") {
      if (typeof body.project !== "string" || !body.project) return error("검사할 프로젝트가 필요합니다.");
      const id = checkProject(body.project);
      return id ? json({ id }, 202) : error("다른 작업이 실행 중이거나 소스를 확인할 수 없습니다.", 409);
    }
    if (path === "/api/runs") {
      if (busy) return error("실행 중인 작업이 있습니다.", 409);
      if (body.repeat) {
        const previous = list().find((r) => r.id === body.repeat);
        if (
          previous?.status !== "review" ||
          previous.loop?.scope !== "candidate" ||
          !previous.loop.parent ||
          !previous.candidate
        )
          return error("재검증할 로컬 제안이 없습니다.", 409);
        Object.assign(body, {
          mode: "loop",
          key: previous.key,
          version: previous.version,
          scope: "candidate",
          reuse: previous.loop.parent,
          proposal: previous.candidate,
        });
      }
      const issue = report?.issues.find((x) => x.key === body.key);
      if (!report || !issue || body.version !== report.version || !online || Date.now() - report.at > 120000)
        return error("Reef를 다시 동기화하세요.", 409);
      if (body.mode !== "check" && body.mode !== "codex" && body.mode !== "loop")
        return error("검증 방식을 선택하세요.");
      if (body.mode === "codex" && (!Bun.which("codex") || body.consent !== true))
        return error("Codex 설치 및 실행 동의가 필요합니다.");
      const run: Run = {
        id: crypto.randomUUID(),
        at: Date.now(),
        key: issue.key,
        version: report.version,
        title: issue.title,
        total: issue.samples.length,
        mode: body.mode,
        status: "running",
        steps: [],
      };
      if (body.mode === "loop") {
        if (!casesFor(issue).length) return error("합성 평가가 가능한 실패 기록이 없습니다.");
        const scope = body.scope;
        if (scope !== "local" && scope !== "synthetic" && scope !== "proposal" && scope !== "candidate")
          return error("평가 범위를 선택하세요.");
        if (
          scope === "candidate" &&
          (!body.reuse || !body.proposal?.edits?.length || typeof body.proposal?.regression !== "string")
        )
          return error("원본 작업과 재현 테스트가 포함된 제안이 필요합니다.");
        if (
          scope !== "candidate" &&
          scope !== "local" &&
          (body.consent !== true || body.model !== models.external)
        )
          return error("외부 모델 및 전송 범위 확인이 필요합니다.");
        run.loop = {
          scope,
          model: "Remora · " + (scope === "local" ? models.local : models.external),
          cases: [],
        };
        if (body.reuse) {
          const prev = list().find((r) => r.id === body.reuse);
          if (
            !prev?.loop?.arena ||
            prev.version !== run.version ||
            prev.key !== run.key ||
            prev.loop.model !== run.loop.model ||
            !prev.loop.cases.length ||
            prev.loop.cases.some((c) => c.pass == null)
          )
            return error("재사용할 평가 기록을 확인하세요.", 409);
          if (scope === "candidate") {
            if (
              prev.status !== "evaluated" ||
              prev.loop.scope !== "proposal" ||
              !prev.loop.cases.some((c) => c.pass === false)
            )
              return error("수정이 보류된 Manta 작업만 이어서 검증할 수 있습니다.", 409);
            run.loop.parent = prev.id;
          }
          run.loop.reuse = prev.loop.arena;
        }
      }
      launch(run, issue, undefined, run.loop?.scope === "candidate" ? body.proposal : undefined);
      return json({ id: run.id }, 202);
    }
    const match = path.match(/^\/api\/runs\/([0-9a-f-]{36})\/decision$/);
    if (!match) return error("찾을 수 없습니다.", 404);
    const data = load(match[1]);
    if (!data) return error("작업이 없습니다.", 404);
    const run: Run = JSON.parse(data);
    if (run.status !== "review" || !run.patch) return error("검토 대기 상태가 아닙니다.", 409);
    if (body.decision === "approve") {
      if (snapshot(fin) !== run.digest)
        return error("검증 후 Fin 코드가 바뀌었습니다. 새 작업을 시작하세요.", 409);
      run.status = "approved";
    } else if (body.decision === "reject") run.status = "rejected";
    else return error("승인 또는 반려를 선택하세요.");
    run.decisionAt = Date.now();
    save(run);
    return json({ ok: true });
  }
  async function handle(req: Request) {
    const res = await route(req).catch(() =>
      error("작업을 처리하지 못했습니다. 파일 및 서버 상태를 확인하세요.", 500),
    );
    res.headers.set("Cache-Control", "no-store");
    res.headers.set("X-Content-Type-Options", "nosniff");
    res.headers.set(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
    );
    res.headers.set("Referrer-Policy", "no-referrer");
    return res;
  }
  return { handle, refresh, close: () => db.close() };
}
