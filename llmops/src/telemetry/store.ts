import type { Hop } from "./routes";
import { Database } from "bun:sqlite";
import { finRoles, type Sample } from "./events";

export function store(path: string) {
  const db = new Database(path, { create: true });
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS spans (
      id INTEGER PRIMARY KEY,
      at INTEGER NOT NULL,
      trace TEXT NOT NULL,
      sample TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS model_hops (
      id INTEGER PRIMARY KEY, trace TEXT NOT NULL, request TEXT NOT NULL, service TEXT NOT NULL,
      attempt INTEGER NOT NULL, sample TEXT NOT NULL, UNIQUE(trace, request, service, attempt)
    );
    CREATE INDEX IF NOT EXISTS by_trace ON spans(trace, id);
    CREATE UNIQUE INDEX IF NOT EXISTS by_span
      ON spans(json_extract(sample, '$.link.spanId'))
      WHERE json_extract(sample, '$.link.spanId') IS NOT NULL;
  `);

  // total_changes tracks this connection, data_version tracks commits by other connections.
  const revision = db.prepare("SELECT total_changes() || ':' || data_version AS version FROM pragma_data_version");
  const existing = db.prepare("SELECT sample FROM spans WHERE json_extract(sample,'$.link.spanId')=?");
  const byRole = db.prepare("SELECT sample FROM spans WHERE trace=? AND json_extract(sample,'$.phase')=?");
  const retained = db.prepare(`
    SELECT id, sample FROM spans
    WHERE json_extract(sample, '$.link.spanId') IS NOT NULL
       OR json_extract(sample, '$.phase') = 'dispatch'
    ORDER BY id
  `);
  const insert = db.prepare("INSERT INTO spans(at, trace, sample) VALUES(?,?,?)");
  const trim = db.prepare("DELETE FROM spans WHERE id <= (SELECT MAX(id)-10000 FROM spans)");
  const read = db.prepare("SELECT id,sample FROM spans ORDER BY id DESC LIMIT 500");
  const scores = db.prepare(`
    SELECT id, sample FROM spans
    WHERE json_extract(sample,'$.phase') = 'kpi'
    ORDER BY at DESC, id DESC
  `);
  const detail = db.prepare("SELECT id,sample FROM spans WHERE trace=? ORDER BY id");

  // Keep infrastructure attempts out of the model/token totals and Manta's replay guard.
  const putHop = db.prepare("INSERT OR IGNORE INTO model_hops(trace,request,service,attempt,sample) VALUES(?,?,?,?,?)");
  const trimHops = db.prepare("DELETE FROM model_hops WHERE id <= (SELECT MAX(id)-20000 FROM model_hops)");
  const route = db.prepare("SELECT sample FROM model_hops WHERE trace=? AND request=? ORDER BY service,attempt");
  const windowHops = db.prepare("SELECT sample FROM model_hops WHERE json_extract(sample,'$.at') BETWEEN ? AND ?");
  const allHops = db.prepare("SELECT sample FROM model_hops WHERE trace=? ORDER BY json_extract(sample,'$.at'),id");
  const hop = (row: unknown): Hop => JSON.parse((row as {sample:string}).sample);
  const unpack = (row: unknown) => {
    const { id, sample } = row as { id: number; sample: string };
    const span = JSON.parse(sample) as Sample;
    if (span.requestIds) span.hops = span.requestIds.flatMap(key => route.all(span.trace, key).map(hop));
    return { id, ...span };
  };
  return {
    addHop: db.transaction((h: Hop) => {
      if (putHop.run(h.trace, h.requestId, h.service, h.attempt, JSON.stringify(h)).changes) trimHops.run();
    }),
    windowHops: (from: number, to: number) => windowHops.all(from, to).map(hop),
    route: (trace: string) => allHops.all(trace).map(hop),
    addManta: db.transaction((rows: Sample[]) => {
      if (detail.get(rows[0].trace)) return;
      for (const row of rows) insert.run(row.at, row.trace, JSON.stringify(row));
      trim.run();
    }),
    add: db.transaction((sample: Sample) => {
      const prior = (sample.link ? existing.get(sample.link.spanId)
        : finRoles.includes(sample.phase) ? byRole.get(sample.trace, sample.phase) : null) as {sample:string} | null;
      if (prior) {
        const previous = JSON.parse(prior.sample);
        return JSON.stringify({ ...sample, at: previous.at }) === prior.sample ? "duplicate" : "conflict";
      }
      insert.run(sample.at, sample.trace, JSON.stringify(sample));
      trim.run();
      return "added";
    }),
    revision: () => (revision.get() as { version: string }).version,
    retained: () => retained.all().map(unpack),
    latestScores: () => {
      const latest = new Map<string, Sample>();
      for (const row of scores.all().map(unpack)) {
        if (row.metric && !latest.has(row.metric)) latest.set(row.metric, row);
      }
      return [...latest.values()];
    },
    recent: () => read.all().map(unpack),
    detail: (id: string) => detail.all(id).map(unpack),
    close: () => db.close(),
  };
}
