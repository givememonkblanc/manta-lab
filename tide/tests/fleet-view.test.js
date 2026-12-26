import { test, expect } from "bun:test";
import { checkSummary, gatewayPanel, projectChecks, serviceDetail, setLang } from "../public/fleet.js";

const helpers = {
  date: String,
  esc: String,
  openLink: (href) => href,
  button: (action) => action,
};
function sample() {
  return {
    reef: "http://127.0.0.1:8340",
    fleet: {
      projects: [{ key: "reef", name: "Reef" }],
      revisions: [{ key: "reef", digest: "current" }],
      services: [
        { key: "reef", name: "Reef", status: "healthy", history: "dwgg", at: Date.now(), port: 8340 },
      ],
      incidents: [],
    },
    runs: [{ id: "old", project: "reef", version: "previous", status: "checked" }],
  };
}
test("a healthy service does not imply that its latest revision has passed", () => {
  setLang("en");
  const data = sample();
  const detail = serviceDetail(data, "reef", helpers);
  expect(detail.body).toContain("No check results for the current revision");
  expect(detail.body).toContain("Last 4 checks");
  expect(detail.actions).toContain("http://127.0.0.1:8340/#models");
  data.runs.unshift({ id: "new", project: "reef", version: "current", status: "failed" });
  expect(serviceDetail(data, "reef", helpers).body).toContain("Current revision failed");
  data.runs[0].status = "checked";
  expect(serviceDetail(data, "reef", helpers).body).toContain("Current revision passed");
  // Verify Korean toggle still renders Korean labels cleanly
  setLang("ko");
  expect(serviceDetail(data, "reef", helpers).body).toContain("현재 버전 검증 통과");
  setLang("en");
});
test("missing source metadata never matches an undefined run version", () => {
  const data = sample();
  data.fleet.revisions = [];
  delete data.runs[0].version;
  expect(projectChecks(data)[0].current).toBe(false);
  expect(serviceDetail(data, "absent", helpers)).toBeUndefined();
});

test("the gateway keeps missing metrics distinct from zero, with no dead console link", () => {
  setLang("en");
  const info = { at: Date.now(), status: "standby", profile: { selected: false }, port: 8343, note: "Standby" };
  const html = gatewayPanel(info, String);
  expect(html).not.toContain("href=");
  expect(html).not.toContain("Manta CLI");
  expect(html).toContain("Done<b>—");
  const online = gatewayPanel(
    { ...info, status: "healthy", routes: [], profile: { selected: true, model: "chat", serve: true } },
    String,
  );
  expect(online).toContain("http://127.0.0.1:8343/console?page=overview");
  expect(online).toContain("Done<b>0");
  expect(online).toContain("Manta CLI");
  expect(online).toContain("Manta Serve");
});

test("recovery shows the collection gap and keeps a failed request linked after fallback", async () => {
  setLang("en");
  const { recoveryPanel } = await import("../public/fleet.js");
  const trace = crypto.randomUUID();
  const data = {
    ...sample(),
    recovery: { enabled: true, history: [] },
    diagnostics: {
      at: Date.now(),
      listening: false,
      requests: 2,
      affected: 1,
      recovered: 1,
      latest: [{ trace, at: 123, kind: "empty" }],
    },
  };
  expect(recoveryPanel(data, String, String)).toContain("Check collector status");
  data.diagnostics.listening = true;
  const html = recoveryPanel(data, String, String);
  expect(html).toContain("1 errors · 1 recovered");
  expect(html).toContain("Empty response");
  expect(html).toContain("http://127.0.0.1:8340/#models?trace=" + trace);
});

test("Office and DB link to the local UI without claiming regression coverage", () => {
  setLang("en");
  const data = sample();
  for (const [key, name, port] of [["office", "Manta 365", 8365], ["db", "Remora DB", 8346]]) {
    data.fleet.services.push({ key, name, port, status: "healthy", history: "g", at: Date.now() });
    const detail = serviceDetail(data, key, helpers);
    expect(detail.actions).toContain("http://127.0.0.1:" + port);
    expect(detail.body).not.toContain("Current revision passed");
    expect(detail.body).not.toContain("현재 버전 검증 통과");
  }
});

test("combined Rust and Bun totals count only successful test steps", () => {
  setLang("en");
  const run = { steps: [
    { ok: true, note: "99건 통과 · 실패 0건" },
    { ok: true, note: "타입 오류 없음" },
    { ok: true, note: "24건 통과 · 실패 0건" },
    { ok: false, note: "7건 통과 · 실패 0건" },
  ] };
  expect(checkSummary(run)).toBe("123 passed");
  setLang("ko");
  expect(checkSummary(run)).toBe("123건 통과");
  setLang("en");
});
