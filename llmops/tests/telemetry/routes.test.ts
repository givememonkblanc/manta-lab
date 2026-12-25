import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drainManta } from "../../src/telemetry/manta";
import { parseRoute } from "../../src/telemetry/routes";
import { store } from "../../src/telemetry/store";

test("late, replayed, concurrent and retried gateway attempts match both IDs and never inflate model totals", () => {
  const dir = mkdtempSync(join(tmpdir(), "reef-route-"));
  const db = store(join(dir, "db.sqlite"));
  try {
    const trace = crypto.randomUUID(), ids = [crypto.randomUUID(), crypto.randomUUID()];
    const log = (unit: string, extra = {}) => JSON.stringify({
      _SYSTEMD_USER_UNIT: unit, MESSAGE: JSON.stringify({ trace, requestId: ids[0], at: 10, attempt: 1,
        model: "test", attemptMs: 7, http: 200, outcome: "empty", prompt: "secret-text", ...extra }),
    });
    expect(parseRoute(log("other.service"))).toBeUndefined();
    expect(parseRoute(log("remora.service", { trace: "private" }))).toBeUndefined();
    expect(parseRoute(log("remora.service", { requestId: "private" }))).toBeUndefined();
    const first = parseRoute(log("remora.service"))!;
    db.addHop(first);
    db.addHop(first);
    db.addHop({...first, trace:crypto.randomUUID()});
    db.addHop({...first, requestId:crypto.randomUUID()});
    const model = { at: 100, ms: 19, phase:"model", result:"ok", input: 6, output:2, requestIds:ids };
    writeFileSync(join(dir,trace+".json"),JSON.stringify({ trace, version:2, backend:"native", spans:[model] }));
    drainManta(dir,db);
    expect(db.detail(trace)[0].hops).toHaveLength(1);
    db.addHop(parseRoute(log("manta-serve.service"))!);
    db.addHop({...first, requestId:ids[1], result:"ok"});
    const rows = db.recent();
    expect(rows).toHaveLength(1);
    expect(rows[0].hops?.map(h=>[h.service,h.requestId,h.result])).toEqual([
      ["Remora",ids[0],"empty"],["Serve",ids[0],"empty"],["Remora",ids[1],"ok"],
    ]);
    expect(JSON.stringify(db.route(trace))).not.toContain("secret-text");
  } finally {
    db.close();
    rmSync(dir, {recursive:true, force:true});
  }
});
