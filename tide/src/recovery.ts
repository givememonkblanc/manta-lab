import type { Database } from "bun:sqlite";
import type { Fleet } from "./ecosystem";
import { gateway } from "./gateway";
import { homedir } from "node:os";
import { join } from "node:path";

const units = { serve: "manta-serve.service", remora: "remora.service" } as const;
type Key = keyof typeof units;
type Action = { service: Key; incident: number; at: number; result: string; checked: number | null };
type Controller = {
  failed(key: Key): Promise<boolean>;
  start(key: Key): Promise<boolean>;
  ready(): Promise<boolean>;
};

async function systemctl(...args: string[]) {
  const child = Bun.spawn(["/usr/bin/systemctl", "--user", ...args], {
    stdout: "pipe",
    stderr: "ignore",
    timeout: 5000,
  });
  const text = await new Response(child.stdout).text();
  if ((await child.exited) !== 0) throw Error("systemctl failed");
  return text;
}

// A manual stop, a disabled unit, or systemd's own recovery must never be overridden.
export function startable(properties: string) {
  const values = new Set(properties.split("\n"));
  return (
    values.has("UnitFileState=enabled") && values.has("ActiveState=failed") && values.has("LoadState=loaded")
  );
}

export async function routeReady() {
  try {
    const [router, response] = await Promise.all([
      gateway(8343, process.env.XDG_CONFIG_HOME || join(homedir(), ".config")),
      fetch("http://127.0.0.1:8341/healthz", { signal: AbortSignal.timeout(4000), redirect: "error" }),
    ]);
    return (
      response.ok &&
      (await response.json()).status === "ok" &&
      router.profile.serve === true &&
      "routes" in router &&
      router.routes.some((r) => r.id === router.profile.model && r.ready)
    );
  } catch {
    return false;
  }
}

const local: Controller = {
  failed: async (key) =>
    startable(await systemctl("show", "-p", "UnitFileState,ActiveState,LoadState", units[key])),
  start: async (key) => {
    await systemctl("start", "--no-block", units[key]);
    return true;
  },
  ready: routeReady,
};

export function recovery(db: Database, enabled: boolean, control: Controller = local) {
  db.exec(`CREATE TABLE IF NOT EXISTS recoveries(
    service TEXT, incident INTEGER, at INTEGER, result TEXT, checked INTEGER, PRIMARY KEY(service,incident))`);
  const reserve = db.query(`INSERT OR IGNORE INTO recoveries(service,incident,at,result)
    SELECT ?,?,?,'starting' WHERE NOT EXISTS(SELECT 1 FROM recoveries WHERE service=? AND at>?)`);
  const finish = db.query("UPDATE recoveries SET result=?,checked=? WHERE service=? AND incident=?");
  const recent = db.query("SELECT * FROM recoveries ORDER BY at DESC LIMIT 20");
  function view() {
    return { enabled, history: recent.all() as Action[] };
  }

  async function run(fleet: Fleet, now = Date.now()) {
    if (!enabled || now < fleet.at || now - fleet.at > 90000) return false;
    const started: { key: Key; incident: number }[] = [];
    for (const key of ["serve", "remora"] as const) {
      const state = fleet.services.find((s) => s.key === key);
      const incident = fleet.incidents.find((i) => i.key === key && !i.end);
      if (
        !incident ||
        state?.status !== "down" ||
        state.ok ||
        !state.seen ||
        !/[wd]d$/.test(state.history) ||
        now - incident.start < 45000
      )
        continue;
      if (!(await control.failed(key).catch(() => false))) continue;
      // Claim before issuing a command. A crash or a repeated sync cannot replay the same action.
      if (!reserve.run(key, incident.start, now, key, now - 600000).changes) continue;
      console.info("Tide 서비스 시작 시도", units[key]);
      if (await control.start(key).catch(() => false)) started.push({ key, incident: incident.start });
      else finish.run("failed", Date.now(), key, incident.start);
    }
    if (!started.length) return false;
    let ready = false;
    for (const wait of [500, 1500, 3000]) {
      await Bun.sleep(wait);
      if (await control.ready().catch(() => false)) {
        ready = true;
        break;
      }
    }
    for (const { key, incident } of started) {
      finish.run(ready ? "verified" : "unverified", Date.now(), key, incident);
      console.info("Tide 기본 경로 재검증", units[key], ready ? "통과" : "미확인");
    }
    db.exec(
      "DELETE FROM recoveries WHERE rowid IN (SELECT rowid FROM recoveries ORDER BY at DESC LIMIT -1 OFFSET 100)",
    );
    return true;
  }
  return { run, view };
}
