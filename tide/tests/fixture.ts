import { join, resolve } from "node:path";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { suites } from "../src/worker";
export function makeFin(dir: string, source: string, original: string) {
  const fin = join(dir, "fin");
  for (const p of ["src/server", "tests", "eval", "scripts"]) mkdirSync(join(fin, p), { recursive: true });
  for (const p of ["package.json", "tsconfig.json", "bun.lock"]) writeFileSync(join(fin, p), "{}");
  writeFileSync(
    join(fin, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        skipLibCheck: true,
        types: ["bun"],
        moduleResolution: "bundler",
        module: "esnext",
        target: "es2022",
      },
    }),
  );
  mkdirSync(join(fin, source, ".."), { recursive: true });
  writeFileSync(join(fin, source), original);
  for (const name of suites)
    writeFileSync(
      join(fin, "tests", name + ".test.ts"),
      'import {test,expect} from "bun:test"; import {limit} from "../' +
        source.slice(0, -3) +
        '";test("valid",()=>expect(limit(1)).toBe(1))',
    );
  symlinkSync(resolve(import.meta.dir, "../node_modules"), join(fin, "node_modules"));
  return fin;
}
