import { readFileSync } from "node:fs";
import { join } from "node:path";

type Route = {
  id: string;
  ready: boolean;
  active: number;
  waiting: number;
  completed: number;
  errors: number;
};

function route(row: Record<string, unknown>): Route {
  const count = (key: string) => {
    const n = row[key];
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) throw Error("invalid counter");
    return n;
  };
  if (
    typeof row.id !== "string" ||
    !/^[a-zA-Z0-9_.:/-]{1,100}$/.test(row.id) ||
    typeof row.ready !== "boolean"
  )
    throw Error("invalid model");
  return {
    id: row.id,
    ready: row.ready,
    active: count("active"),
    waiting: count("waiting"),
    completed: count("completed"),
    errors: count("failed") + count("timedOut") + count("rejected") + count("cancelled"),
  };
}

function profile(config: string, port: number) {
  try {
    const manta = Bun.TOML.parse(readFileSync(join(config, "rustcode/config.toml"), "utf8")) as Record<
      string,
      unknown
    >;
    const selected =
      (manta.default_backend ?? "native") === "native" &&
      manta.default_provider === "openai" &&
      manta.default_base_url === "http://127.0.0.1:" + port + "/v1";
    if (!selected) return { selected: false };
    const model = manta.default_model;
    if (typeof model !== "string" || !/^[a-zA-Z0-9_.:/-]{1,100}$/.test(model)) return { selected };
    const router = JSON.parse(readFileSync(join(config, "remora/router.json"), "utf8"));
    const serve =
      router.port === port &&
      router.models.some(
        (m: Record<string, unknown>) =>
          m.id === model && m.runtime === "manta-serve" && m.baseUrl === "http://127.0.0.1:8341/v1",
      );
    return { selected, model, serve };
  } catch {
    return {};
  }
}

export async function gateway(port: number, config: string) {
  const origin = "http://127.0.0.1:" + port;
  const base = { key: "remora", name: "Remora", port, optional: true, profile: profile(config, port) };
  const options = { redirect: "error", signal: AbortSignal.timeout(4000) } as const;
  try {
    const res = await fetch(origin + "/healthz", options);
    const info = res.ok && (await res.json());
    if (info.service !== "remora" || info.status !== "ok")
      return { ...base, ok: false, note: "Remora 라우터 응답 확인 필요" };
  } catch {
    return { ...base, ok: false, note: "게이트웨이 연결 대기" };
  }
  // Service health, model availability and the client default are independent.
  try {
    const key = readFileSync(join(config, "remora/metrics.key"), "utf8").trim();
    if (!key) throw Error("missing monitor key");
    const res = await fetch(origin + "/metrics", {
      ...options,
      headers: { Authorization: "Bearer " + key },
    });
    if (!res.ok) throw Error("metrics unavailable");
    const data = await res.json();
    if (!Array.isArray(data.models)) throw Error("invalid metrics");
    const routes: Route[] = data.models.map(route);
    return { ...base, ok: true, routes, note: "게이트웨이 응답 · 모델 " + routes.length + "개" };
  } catch {
    return { ...base, ok: true, note: "게이트웨이 응답 · 조회 키와 지표 확인 필요" };
  }
}
