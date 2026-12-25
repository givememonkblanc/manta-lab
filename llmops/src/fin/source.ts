import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { snapshot, type Snapshot, type Rows } from "./observations";
import { diagnose } from "./agent";

function signature(path: string) {
  const stat = statSync(path, { throwIfNoEntry: false });
  return stat ? [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(":") : "";
}

// Original E1 runs wrote observations/. Isolated candidate builds use results/.
export function outputDir(dir: string) {
  return join(dir, existsSync(join(dir, "observations")) ? "observations" : "results");
}

export function finSource(dir?: string): () => Snapshot {
  const file = join(dir ?? "", "progress.jsonl");
  const replayFile = join(dir ?? "", "reef-skill-replay.json");
  let stamp = "",
    current: Snapshot | undefined;
  const empty: Rows = [];
  return () => {
    if (!dir) return { state: "off", rows: empty };
    try {
      const output = outputDir(dir);
      const logFile = join(output, "observations.jsonl");
      const scoreFile = join(output, "score.json");
      const scoreStamp = signature(scoreFile);
      const key = [output, signature(file), signature(logFile), scoreStamp, signature(replayFile)].join("/");
      if (!current || key !== stamp) {
        const progress = readFileSync(file, "utf8");
        const log = progress.trim() ? readFileSync(logFile, "utf8") : "";
        const replay = existsSync(replayFile) ? JSON.parse(readFileSync(replayFile, "utf8")) : undefined;
        current = snapshot(progress, log, scoreStamp ? () => readFileSync(scoreFile, "utf8") : undefined, replay);
        stamp = key;
      }
      return current;
    } catch {
      // Drop cached verdicts while the underlying measurements cannot be checked.
      stamp = "";
      return { state: "stale", rows: (current?.rows ?? empty).map((r) => ({
        ...r, grade: undefined, diagnosis: diagnose(r, r.flags, r.tools, r.responses),
      })) };
    }
  };
}
