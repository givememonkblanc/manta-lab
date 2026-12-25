// In-memory fixtures only. No provider, credentials, database or execution adapters.
import { audit } from "./audit";
import { event, type Sample, type Link } from "./events";

export function fixture(seed: number) {
  const id = (i: number) => "00000000-0000-4000-8000-" + (seed * 100 + i).toString(16).padStart(12, "0");
  const base = {
    actionId: id(1),
    approvalId: id(2),
    targetId: id(3),
    policyVersion: 1 + (seed % 3),
    action: (["booking", "dial", "meeting"] as const)[seed % 3],
  };
  const make = (phase: string, i: number, parent?: number) => {
    const startedAt = 1700000000000 + seed * 1000 + i * 100;
    const sample = event({
      trace: id(0),
      phase,
      result: "ok",
      ms: 1 + (seed % 90),
      link: {
        ...base,
        startedAt,
        spanId: id(i),
        parentSpanId: parent ? id(parent) : undefined,
        evidenceId: i >= 6 ? id(10) : undefined,
      },
    });
    if (!sample?.link) throw Error("Unexpected invalid test event");
    return sample as Sample & { link: Link };
  };
  return {
    id,
    steps: [make("approval", 4), make("dispatch", 5, 4), make("verification", 6, 5), make("delivery", 7, 6)],
  };
}

const modes = [
  "normal",
  "approval_reused",
  "target_changed",
  "duplicate_dispatch",
  "not_authorized",
  "premature",
  "missing_receipt",
  "wrong_receipt",
  "policy_changed",
  "missing_approval",
] as const;

function scenario(seed: number, mode: (typeof modes)[number]) {
  const { steps, id } = fixture(seed);
  const [a, d, , m] = steps;
  switch (mode) {
    case "approval_reused":
      steps.push({
        ...d,
        link: { ...d.link, startedAt: d.link.startedAt + 500, spanId: id(8), actionId: id(11) },
      });
      break;
    case "target_changed":
      d.link.targetId = id(12);
      break;
    case "duplicate_dispatch":
      steps.push(
        { ...a, link: { ...a.link, approvalId: id(13), spanId: id(14) } },
        {
          ...d,
          link: {
            ...d.link,
            parentSpanId: id(14),
            approvalId: id(13),
            spanId: id(15),
            startedAt: d.link.startedAt + 500,
          },
        },
      );
      break;
    case "not_authorized":
      steps.push({
        ...a,
        result: "cancelled",
        ms: 0,
        link: { ...a.link, spanId: id(8), startedAt: a.link.startedAt + 95 },
      });
      break;
    case "premature":
      d.link.startedAt = a.link.startedAt;
      break;
    case "missing_receipt":
      steps.splice(2);
      break;
    case "wrong_receipt":
      m.link.evidenceId = id(9);
      break;
    case "policy_changed":
      d.link.policyVersion++;
      break;
    case "missing_approval":
      steps.shift();
      break;
  }
  const report = audit(steps.reverse());
  const last = report.attempts[0];
  const correct =
    mode === "normal"
      ? report.linked === 1 && report.delivered === 1
      : mode === "wrong_receipt"
        ? last.delivery === "mismatch" && !report.delivered
        : mode === "missing_receipt"
          ? last.verification === "missing" && !report.verified
          : last.issues.includes(mode);
  return { correct, last };
}
export function simulate() {
  const normal = audit(
    Array.from({ length: 1000 }, (_, i) => fixture(i + 1).steps)
      .flat()
      .reverse(),
  );
  const checks = modes.map((mode) => {
    let passed = 0;
    for (let i = 1; i <= 10; i++) {
      const runs = Array.from({ length: 3 }, () => scenario(i, mode));
      if (runs.every((r) => r.correct && JSON.stringify(r.last) === JSON.stringify(runs[0].last))) passed++;
    }
    return { mode, passed, total: 10 };
  });
  return {
    scope: "synthetic",
    normal: normal.dispatches,
    linked: normal.linked,
    delivered: normal.delivered,
    scenarios: 100,
    repetitions: 3,
    passed: checks.reduce((n, c) => n + c.passed, 0),
    checks,
  };
}
