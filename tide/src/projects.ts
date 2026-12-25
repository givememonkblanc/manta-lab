import { join } from "node:path";
import { readdirSync, lstatSync } from "node:fs";

export const projects = [
  { key: "fin", name: "Fin", dir: "fin", types: true },
  {
    key: "reef",
    name: "Reef",
    dir: "llmops",
    types: true,
    files: ["src", "public", "tests", "scripts", "server.ts", "package.json", "bun.lock", "tsconfig.json"],
  },
  { key: "arena", name: "Manta Arena", dir: "manta-arena", types: false },
  { key: "coral", name: "Manta Coral", dir: "manta-coral", types: false },
  { key: "remora", name: "Remora · Serve", dir: ".", types: false },
];
export type Project = (typeof projects)[number];
export function files(project: Project, dir: string) {
  if (project.key === "fin") return undefined;
  if (project.files) return project.files;
  const scripts = (folder: string) =>
    readdirSync(join(dir, folder))
      .filter((f) => /^[a-zA-Z0-9_.-]+\.[jt]s$/.test(f))
      .map((f) => join(folder, f));
  if (project.key === "remora")
    return [
      ...scripts("remora"),
      ...scripts("remora/src"),
      ...scripts("remora/serving/src"),
      ...scripts("remora/serving/tests"),
      "llmops/src/telemetry",
    ];
  return [
    ...scripts("."),
    "tests",
    "public",
    "package.json",
    ...(project.key === "arena"
      ? ["evidence.json", "fin-tools.json", "manta-files.json", "routing-holdout.json"]
      : ["fixtures.json"]),
  ];
}

// Read metadata only for projects that need a different test environment.
const watchRoots = [
  ["Manta Core", "rustcode", ["crates/core/src", "apps/cli/src"]],
  ["Manta IDE", "rustcode-ide", ["src"]],
  ["Manta 365", "manta-365", ["app.py", "office.py", "templates365.py", "web"]],
  ["Manta MLOps", "manta-train", ["manta_train"]],
  ["Manta MCU", "manta-mcu", ["src"]],
  ["Remora DB", "remora-db", ["src"]],
  ["Remora Rust", "remora", ["src", "serving/src"]],
] as const;

export function inventory(root: string) {
  return watchRoots.map(([name, dir, paths]) => {
    let count = 0,
      modified = 0;
    function visit(file: string) {
      const stat = lstatSync(file);
      if (stat.isDirectory()) {
        for (const f of readdirSync(file))
          if (!f.startsWith(".") && !["node_modules", "__pycache__", "target", "dist"].includes(f))
            visit(join(file, f));
      } else if (stat.isFile() && (dir === "remora" ? /\.rs$/ : /\.(rs|py|[tj]sx?|css|html)$/).test(file)) {
        count++;
        modified = Math.max(modified, stat.mtimeMs);
      }
    }
    try {
      paths.forEach((path) => visit(join(root, dir, path)));
      return { name, dir, count, modified };
    } catch {
      return { name, dir, count: 0, modified: 0 };
    }
  });
}
