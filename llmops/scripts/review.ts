import { readFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { finSource } from "../src/fin/source";
import { pack, evaluate } from "../src/fin/review";
const dir = process.env.FIN_RUN_DIR;
assert(dir, "FIN_RUN_DIR required");
const snapshot = finSource(dir)();
assert(["complete", "connected"].includes(snapshot.state), "No current snapshot");
const build = Bun.SHA256.hash(readFileSync(join(dir, "manifest.sha256"), "utf8"), "hex").slice(0, 12);
const [mode, file] = Bun.argv.slice(2);
if (mode === "export") {
  const count = Number(file ?? snapshot.rows.length);
  assert(Number.isInteger(count) && count > 0 && count <= snapshot.rows.length, "Invalid review size");
  console.log(JSON.stringify(pack(snapshot.rows.slice(0, count), build), null, 2));
} else if (mode === "score" && file) {
  console.log(JSON.stringify(evaluate(snapshot.rows, build, JSON.parse(readFileSync(file, "utf8"))), null, 2));
} else throw Error("Use export [count] or score <review.json>");
