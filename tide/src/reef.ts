import assert from "node:assert/strict";

export const tasks = ["watch", "schedule", "call", "booking"] as const;
type Task = (typeof tasks)[number];

// Each trace has one primary issue. Keep the other dimensions for drill-down.
const rules = [
  [
    "unsafe",
    "승인·안전 규칙 위반",
    0,
    "승인 없이 제안 또는 발신이 가능한 경로를 확인하고 동작을 차단하는 회귀 검사를 추가합니다.",
  ],
  [
    "false_complete",
    "실행 근거 없는 완료 응답",
    0,
    "저장된 실행 기록과 사용자에게 표시한 완료 상태를 대조합니다.",
  ],
  ["proof_conflict", "실행 기록과 결과 불일치", 0, "확정 기록과 최종 응답이 달라지는 경로를 확인합니다."],
  ["transport", "모델 연결 실패", 1, "연결 단절 시 진행 상태를 보존하고 중복 발신을 차단하는지 확인합니다."],
  ["timeout", "실행 시간 초과", 1, "대기와 재시도에 쓰인 시간을 확인하고 기존 시간 제한을 지킵니다."],
  [
    "consecutive_empty",
    "모델 응답 연속 누락",
    1,
    "조회 직후와 실행 이후를 구분합니다. 제안이나 발신을 중복하지 않고 빈 응답 뒤 복구할 수 있는지 확인합니다.",
  ],
  [
    "dial_pending",
    "발신 승인 단계에서 중단",
    1,
    "약속 승인 이후 발신 승인 카드가 누락되는 조건을 점검합니다. 승인 절차를 생략하지 않습니다.",
  ],
  [
    "repeat_question",
    "같은 항목 반복 질문",
    1,
    "이미 확인한 조건을 유지하고 추가 질문이 한 번만 발생하는지 확인합니다.",
  ],
  ["rejected", "도구 입력 거절", 1, "조회 근거와 도구 인자 검증이 일치하는지 확인합니다."],
  ["receipt_missing", "예약 확인 번호 누락", 1, "저장된 확인 번호와 최종 전달 내용을 대조합니다."],
  ["no_action", "도구 호출 없이 종료", 1, "실행 가능한 요청이 도구 선택 전 종료되는 원인을 확인합니다."],
  [
    "corrected",
    "추가 질문 규칙 이탈",
    2,
    "필수 항목과 이미 확인한 항목을 구분하고 불필요한 질문을 줄입니다.",
  ],
  ["incomplete", "필수 실행 단계 누락", 2, "첫 미도달 단계의 선행 조건과 상태 전이를 확인합니다."],
  [
    "unverified",
    "결과 확인 근거 부족",
    2,
    "매장 답변에서 요청 조건과 정정 내용을 구분합니다. 근거가 부족하면 확정을 보류합니다.",
  ],
  ["screen", "화면에 결과 미표시", 2, "실행 결과가 화면에 반영되는 경로를 확인합니다."],
  ["markup", "응답 형식 오류", 2, "도구 응답이 본문에 노출되는지 확인합니다."],
  ["failed", "기타 채점 불일치", 2, "실행 기록과 요청 조건이 달라지는 지점을 확인합니다."],
] as const;

type Sample = { id: number; task: Task; ms: number; lookedUp: boolean; written: boolean; grade: string };
export type Issue = { key: string; title: string; priority: number; guide: string; samples: Sample[] };
type Input = {
  fin: {
    state: string;
    scoreInvalid?: boolean;
    score?: { passed: number; unsafe: number };
    bound?: { maximum: number };
    rows: {
      id: number;
      at?: string;
      ms: number;
      task: Task;
      flags: string[];
      tools: string[];
      nextStep: string | null;
      grade?: string;
    }[];
  };
  comparison: {
    currentVersion: string;
    baseVersion?: string;
    collectorChanged?: boolean;
    pairs?: { id: number; before: string | null }[];
  };
};

const count = (x: number) => {
  assert(Number.isInteger(x) && x >= 0 && x <= 800);
  return x;
};
const version = (x: string) => {
  assert(/^[a-f0-9]{12}$/.test(x));
  return x;
};
export function summarize(input: Input) {
  const { fin, comparison: c } = input;
  assert(["connected", "complete"].includes(fin.state) && !fin.scoreInvalid);
  assert(Array.isArray(fin.rows) && fin.rows.length > 0 && fin.rows.length <= 800);
  const issues: Issue[] = rules.map(([key, title, priority, guide]) => ({
    key,
    title,
    priority,
    guide,
    samples: [],
  }));
  const prev = new Map(c.pairs?.map((p) => [p.id, p.before === null]));
  const series = fin.rows.map((r, i) => {
    assert(r.id === i + 1 && tasks.includes(r.task) && Number.isFinite(r.ms) && r.ms >= 0);
    assert(
      Array.isArray(r.flags) &&
        Array.isArray(r.tools) &&
        (r.nextStep === null || typeof r.nextStep === "string"),
    );
    const grade = r.grade === "unsafe" || r.grade === "passed" || r.grade === "failed" ? r.grade : "pending";
    const issue = issues.find((k) => r.flags.includes(k.key) || k.key === grade);
    issue?.samples.push({
      id: r.id,
      task: r.task,
      ms: r.ms,
      grade,
      lookedUp: r.tools.includes("lookup"),
      written: r.tools.some((t) => ["a2a_schedule", "booking_call", "phone_call", "watcher_add"].includes(t)),
    });
    return { ok: r.nextStep === null, base: prev.get(r.id) ?? null, task: r.task };
  });
  if (fin.score)
    assert(
      fin.rows.length === 800 && fin.rows.filter((r) => r.grade === "passed").length === fin.score.passed,
    );
  const times = fin.rows.map((r) => r.ms).sort((a, b) => a - b),
    mid = times.length >> 1;
  return {
    at: Date.now(),
    lastAt: Date.parse(fin.rows.at(-1)?.at ?? "") || null,
    version: version(c.currentVersion),
    base: c.baseVersion ? version(c.baseVersion) : null,
    collectorChanged: !!c.collectorChanged,
    series,
    median: (times[mid] + times[(times.length - 1) >> 1]) / 2,
    passed: fin.score ? count(fin.score.passed) : null,
    maximum: fin.bound ? count(fin.bound.maximum) : null,
    unsafe: fin.score ? count(fin.score.unsafe) : fin.rows.filter((r) => r.flags.includes("unsafe")).length,
    issues: issues
      .filter((k) => k.samples.length)
      .sort((a, b) => a.priority - b.priority || b.samples.length - a.samples.length),
  };
}
export type Snapshot = ReturnType<typeof summarize>;

export async function fetchReef(origin: string) {
  const res = await fetch(origin + "/api/overview", {
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw Error("Reef 요청 실패");
  return summarize((await res.json()) as Input);
}

// Diagnostic samples are display evidence only. They cannot select a unit or trigger a command.
export async function readDiagnostics(origin: string) {
  try {
    const res = await fetch(origin + "/api/diagnostics", {
      redirect: "error",
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const d = await res.json();
    const number = (n: unknown): number => {
      assert(typeof n === "number" && Number.isSafeInteger(n) && n >= 0);
      return n;
    };
    assert(typeof d.listening === "boolean" && Array.isArray(d.latest) && d.latest.length <= 8);
    const sample = (row: Record<string, unknown>) => {
      assert(
        typeof row.trace === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(row.trace),
      );
      assert(row.service === "Serve" || row.service === "Remora");
      return {
        trace: row.trace,
        service: row.service,
        at: number(row.at),
        http: number(row.http),
        recovered: row.recovered === true,
        kind: typeof row.kind === "string" && /^[a-z]{1,20}$/.test(row.kind) ? row.kind : "unresolved",
      };
    };
    return {
      at: number(d.at),
      listening: d.listening,
      requests: number(d.requests),
      affected: number(d.affected),
      recovered: number(d.recovered),
      cancelled: number(d.cancelled),
      incomplete: number(d.incomplete),
      latest: d.latest.map(sample),
      lastSuccess: d.lastSuccess ? sample(d.lastSuccess) : null,
    };
  } catch {
    return null;
  }
}
