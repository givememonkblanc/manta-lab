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
    CREATE TABLE IF NOT EXISTS trajectories (
      id INTEGER PRIMARY KEY,
      at INTEGER NOT NULL,
      trace TEXT NOT NULL,
      record TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS traj_by_trace ON trajectories(trace, id);
