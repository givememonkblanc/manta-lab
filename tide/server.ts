import { homedir } from "node:os";
import { resolve } from "node:path";
import { createApp } from "./src/app";
function port(s: string | undefined, fallback: number) {
  const p = Number(s ?? fallback);
  if (!Number.isInteger(p) || p < 1024 || p > 65535) throw Error("유효하지 않은 포트");
  return p;
}
process.umask(0o077);
const listen = port(process.env.TIDE_PORT, 8342);
const config = {
  operations: {
    remora: port(process.env.TIDE_REMORA_PORT, 8343),
    recover: process.env.TIDE_AUTO_RECOVER === "1",
    auto: process.env.TIDE_AUTO_CHECK === "1",
    arena: port(process.env.TIDE_ARENA_PORT, 8344),
    coral: port(process.env.TIDE_CORAL_PORT, 8345),
  },
  origin: "http://127.0.0.1:" + listen,
  reef: "http://127.0.0.1:" + port(process.env.TIDE_REEF_PORT, 8340),
  dir: resolve(process.env.TIDE_DATA ?? homedir() + "/.local/state/tide"),
  fin: resolve(import.meta.dir, "../fin"),
};
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: listen,
  fetch: () => new Response("Tide starting", { status: 503 }),
  maxRequestBodySize: 4096,
  idleTimeout: 20,
});
const app = createApp(config);
server.reload({ fetch: app.handle });
console.log("Tide", config.origin);
const tick = () => app.refresh().catch(() => console.error("Tide 상태 점검 실패", new Date().toISOString()));
void tick();
setInterval(tick, 60000);
