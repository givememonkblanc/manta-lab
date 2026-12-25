import { closeSync, constants, fstatSync, openSync, readdirSync, readSync } from "node:fs";
import { join } from "node:path";

// Read a bounded tail only. The dashboard never returns prompts, file paths or arbitrary JSON.
export function trainingRuns(dir: string) {
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,79}\.jsonl$/.test(f));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const runs = [];
  for (const name of files) {
    let fd;
    try {
      fd = openSync(join(dir, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size === 0) continue;
      const buf = Buffer.alloc(Math.min(16384, stat.size));
      const start = stat.size - buf.length;
      const size = readSync(fd, buf, 0, buf.length, start);
      const lines = buf.toString("utf8", 0, size).split("\n").slice(start ? 1 : 0, -1);
      const row = JSON.parse(lines.at(-1) ?? "");
      const { method, step, steps, world_size, best_loss, best_step, peak_allocated_mib } = row;
      const loss = row.valid?.loss;
      if (!["lora", "qlora"].includes(method) ||
          ![step, steps, world_size, best_step].every(Number.isSafeInteger) ||
          !(world_size > 0 && steps > 0 && best_step >= 0 && best_step <= step && step <= steps) ||
          ![loss, best_loss, peak_allocated_mib].every((v) => Number.isFinite(v) && v >= 0)) continue;
      runs.push({ id: name.slice(0,-6), method, step, steps, gpus: world_size, loss,
        bestLoss: best_loss, bestStep: best_step, peakMiB: peak_allocated_mib, updated: stat.mtimeMs });
    } catch {
      // A bad or concurrently rotated file must not hide other experiments.
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  }
  return runs.sort((a,b) => b.updated - a.updated).slice(0, 20);
}
