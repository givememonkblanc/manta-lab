import { agentReport, paths, tasks } from "./fin/agent";
import { audit } from "./telemetry/audit";
import type { comparison } from "./fin/compare";
import type { Rows, Snapshot } from "./fin/observations";
import { summarizeOutcomes } from "./fin/outcomes";
import type { store } from "./telemetry/store";

type Comparison = ReturnType<ReturnType<typeof comparison>>;

function groupReport(rows: Rows) {
  return { ...agentReport(rows), outcomes: summarizeOutcomes(rows) };
}

function collect(rows: Rows) {
  const byTask = Object.fromEntries(
    tasks.map((task) => [task, groupReport(rows.filter((row) => row.task === task))]),
  );
  return { paths, all: groupReport(rows), byTask };
}

// finSource replaces the row array whenever the observations or the verdicts change.
const reports = new WeakMap<Rows, ReturnType<typeof collect>>();
export function agentReports(rows: Rows) {
  let report = reports.get(rows);
  if (!report) {
    report = collect(rows);
    reports.set(rows, report);
  }
  return report;
}

export function dashboard(db: ReturnType<typeof store>, gateway: boolean, timeoutMs: number) {
  let lastAudit: { revision: string; report: ReturnType<typeof audit> } | undefined;
  let lastPage:
    | {
        rows: Rows;
        comparison: Comparison;
        revision: string;
        body: Blob;
        etag: string;
      }
    | undefined;

  function readAudit(revision = db.revision()) {
    if (lastAudit?.revision !== revision) {
      lastAudit = { revision, report: audit(db.retained()) };
    }
    return lastAudit.report;
  }

  function overview(fin: Snapshot, comparison: Comparison,
    run?: { id: string; choices: {id: string; label: string}[] }) {
    const revision = db.revision();
    if (
      lastPage &&
      lastPage.rows === fin.rows &&
      lastPage.comparison === comparison &&
      lastPage.revision === revision
    )
      return lastPage;

    const { attempts, ...totals } = readAudit(revision);
    const json = JSON.stringify({
      run,
      fin,
      agents: agentReports(fin.rows),
      audit: { ...totals, attempts: attempts.slice(0, 100) },
      comparison,
      spans: db.recent(),
      mantaScores: db.latestScores(),
      gateway,
      timeoutMs,
    });
    lastPage = {
      rows: fin.rows,
      comparison,
      revision,
      body: new Blob([json], { type: "application/json;charset=utf-8" }),
      etag: '"' + Bun.SHA256.hash(json, "hex") + '"',
    };
    return lastPage;
  }
  return { overview, readAudit };
}
