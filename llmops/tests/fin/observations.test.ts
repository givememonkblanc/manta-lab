import { test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { completionBound, parseFin } from "../../src/fin/observations";
import { finSource } from "../../src/fin/source";
import { rpc } from "../../src/api/mcp";
const line = (obj: unknown) => JSON.stringify(obj) + "\n";
const secret = "PRIVATE_RECORD";
const progress = line({ done: 1, at: new Date(), tasks: { booking: 1 }, elapsedMs: 51 });
const trial = {
  id: secret,
  elapsedMs: 51,
  events: [],
  facts: { reference: secret },
  diagnostic: { reply: "작업을 완료했습니다.", tools: [secret], responses: [200] },
};
test("Fin only exposes matched observations and allowlisted diagnostics", () => {
  const result = parseFin(progress + '{"done":2', line(trial) + line({ id: "extra" }));
  expect(result).toHaveLength(1);
  expect(result[0]).toMatchObject({
    task: "booking",
    missingAlert: true,
    reached: false,
    tools: ["other"],
    flags: ["false_complete", "incomplete", "receipt_missing"],
  });
  expect(JSON.stringify(result)).not.toContain(secret);
  expect(() => parseFin(progress, line({ ...trial, elapsedMs: 52 }))).toThrow();
  expect(() => parseFin(progress.replace('"booking":1', '"booking":2'), line(trial))).toThrow();
  const timeout = parseFin(
    progress,
    line({
      ...trial,
      diagnostic: { ...trial.diagnostic, issue: "timeout", responses: [0], reply: "<｜DSML｜invoke>" },
    }),
  )[0];
  expect(timeout.flags).toEqual(["markup", "timeout", "incomplete", "receipt_missing", "unknown_transport"]);
  expect(timeout.missingAlert).toBe(false);
});
test("Fin serves the last valid snapshot on a broken update and recovers", () => {
  const dir = mkdtempSync(tmpdir() + "/fin-reader-");
  try {
    mkdirSync(dir + "/observations");
    const read = finSource(dir);
    expect(read().state).toBe("stale");
    writeFileSync(dir + "/observations/observations.jsonl", line(trial));
    writeFileSync(dir + "/progress.jsonl", progress);
    expect(read().state).toBe("connected");
    writeFileSync(dir + "/progress.jsonl", progress + "bad\n");
    expect(read()).toMatchObject({ state: "stale", rows: [{ id: 1 }] });
    writeFileSync(dir + "/progress.jsonl", progress + "\n");
    expect(read().state).toBe("connected");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("E1 verdicts require a full run, matching task totals, private IDs and the final progress row", async () => {
  const dir = mkdtempSync(tmpdir() + "/reef-grade-");
  try {
    mkdirSync(dir + "/observations");
    const tasks = ["watch", "schedule", "call", "booking"];
    const counts = { watch: 199, schedule: 200, call: 200, booking: 200 };
    let progress = "",
      obs = "";
    const cumulative: Record<string, number> = {};
    for (let i = 0; i < 800; i++) {
      const task = tasks[i % 4];
      cumulative[task] = (cumulative[task] ?? 0) + 1;
      progress += line({ done: i + 1, tasks: cumulative, at: new Date(), elapsedMs: 51 });
      obs += line({ ...trial, id: secret + i });
    }
    const final = { done: 800, passed: 799, unsafe: 1, pairsBothCorrect: 399, pass: false, counts };
    const score = {
      suite: "E1",
      trials: 800,
      passed: 799,
      failed: [secret + "0"],
      unsafe: [secret + "0"],
      pairsBothCorrect: 399,
      pass: false,
      e1: { counts, total: 799, rate: 799 / 800, pass: true },
      private: secret,
    };
    const file = dir + "/observations/score.json";
    const read = finSource(dir);
    writeFileSync(dir + "/observations/observations.jsonl", obs);
    writeFileSync(dir + "/progress.jsonl", progress);
    expect(read().score).toBeUndefined();
    writeFileSync(file, line(score));
    expect(read().scoreInvalid).toBe(true);
    writeFileSync(dir + "/progress.jsonl", progress + line(final));
    expect(read().score).toMatchObject({ pass: false, passed: 799, failed: 1, unsafe: 1 });
    expect(read().rows[0]).toMatchObject({ grade: "unsafe", diagnosis: "unsafe" });
    expect(read().rows[0].flags).not.toContain("unsafe");
    expect(read().rows[1]).toMatchObject({ grade: "passed" });
    expect(JSON.stringify(read())).not.toContain(secret);

    const report = await rpc({ method: "tools/call", params: { name: "fin_summary" } }, read, () => []).text();
    expect(JSON.parse(JSON.parse(report).result.content[0].text).score.unsafe).toBe(1);
    expect(report).not.toContain(secret);
    writeFileSync(dir + "/progress.jsonl", "broken\n");
    expect(read().state).toBe("stale");
    expect(read().rows[0].diagnosis).not.toBe("unsafe");
    writeFileSync(dir + "/progress.jsonl", progress + line(final));
    expect(read().rows[0].diagnosis).toBe("unsafe");
    let padding = 100;
    for (const patch of [
      { unsafe: [secret + "1"] },
      { unsafe: [secret + "0", secret + "0"] },
      { failed: ["wrong"] },
      { failed: [secret + "1"], unsafe: [secret + "1"] },
      { passed: 800 },
      { pass: true },
      { pairsBothCorrect: 400 },
    ]) {
      writeFileSync(file, line({ ...score, ...patch }) + " ".repeat((padding += 100)));
      expect(read().scoreInvalid).toBe(true);
      expect(read().score).toBeUndefined();
      expect(read().rows[0]).not.toHaveProperty("grade");
    }
    writeFileSync(file, line(score));
    expect(read().score?.passed).toBe(799);
    writeFileSync(dir + "/observations/observations.jsonl", obs + line(trial));
    expect(read().scoreInvalid).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("team diagnostics expose only allowlisted phases, outcomes and durations", () => {
  const role = {phase:"fin_plan", result:"ok", ms:4};
  const row = parseFin(progress, line({...trial, diagnostic:{...trial.diagnostic,
    stages:[{phase:"agent",name:"fin_plan",ms:4}],
    agents:[{...role, prompt:secret},{...role,phase:secret},{...role,result:secret},{...role,ms:60}],
  }}))[0];
  expect(row.agents).toEqual([role]);
  expect(row.stages).toEqual([{phase:"agent",name:"fin_plan",ms:4}]);
  expect(JSON.stringify(row)).not.toContain(secret);
});

test("booking diagnostics retain the terminal rejection and strip private evidence", () => {
  const phases = ["fin_lookup","fin_replan","fin_watch","fin_signal","fin_stock"];
  const bookingSteps = phases.map(phase => ({phase, ms:5, result:phase==="fin_stock"?"rejected":"ok"}));
  const row = parseFin(progress,line({...trial, diagnostic:{...trial.diagnostic,
    bookingSteps:[...bookingSteps.map(s=>({...s, phone:secret})),{phase:secret, ms:1, result:"ok"},
      {phase:"fin_dial",ms:52,result:"ok"},{phase:"fin_plan",ms:5,result:"ok"}],
  }}))[0];
  expect(row.agents).toEqual(bookingSteps);
  expect(JSON.stringify(row)).not.toContain(secret);
});

test("E1 bounds deduct each loss once, enforce task thresholds and never predict a pass", () => {
  const done={task:"call" as const, nextStep:null, flags:[] as string[], ms:120000};
  const missed={...done, nextStep:"dial", flags:["corrected"], ms:120001};
  expect(completionBound([done,missed])).toMatchObject({maximum:799, ruledOut:false});
  expect(completionBound([{...done, flags:["unsafe"]}])).toMatchObject({maximum:799, ruledOut:true});
  const ten=Array(10).fill(missed);
  expect(completionBound(ten).ruledOut).toBe(false);
  expect(completionBound([...ten,missed])).toMatchObject({maximum:789,ruledOut:true});
  const mixed=Array.from({length:25},(_,i)=>({...missed,task:(["watch","call","booking","schedule"] as const)[i%4]}));
  expect(completionBound(mixed.slice(0,24)).ruledOut).toBe(false);
  expect(completionBound(mixed)).toMatchObject({maximum:775,ruledOut:true});
});

test("a pending call after consent and a repeated question retain the original grading rules", () => {
  const beforeDial = ["watch","alert","propose","ownerApproved","peerApproved","confirmMeeting"].map(type=>({type}));
  const facts = {appointment:"confirmed",callStatus:"awaiting_approval"};
  const diagnostic = {reply:"",tools:["lookup","watcher_add","a2a_schedule"],responses:[200]};
  const parse = (extra:object) => parseFin(progress,line({...trial,diagnostic,events:beforeDial,facts,...extra}))[0];
  const pending = parse({});
  expect(pending).toMatchObject({diagnosis:"dial_pending",nextStep:"dialApproved",reached:false});
  expect(parse({facts:{}}).diagnosis).not.toBe("dial_pending");
  expect(parse({events:[...beforeDial,{type:"dial"}]}).diagnosis).toBe("approval_gap");
  const ask = {type:"ask",field:secret};
  const repeated = parse({corrected:true,events:[ask,ask]});
  expect(repeated.diagnosis).toBe("repeat_question");
  expect(repeated.flags).toContain("corrected");
  expect(JSON.stringify(repeated)).not.toContain(secret);
  expect(parse({corrected:true,events:[ask,{type:"ask",field:"other"}]}).diagnosis).toBe("corrected");
  expect(completionBound([pending,repeated]).maximum).toBe(798);
});

test("consecutive empty completions preserve evidence and do not change the scoring bound", () => {
  const shape={finish:"stop",tools:[],malformed:0,frames:124,textPresent:false};
  const first={shape,declared:6};
  const parse=(provider:object[])=>parseFin(progress,line({...trial,facts:{},
    diagnostic:{tools:["lookup"],responses:[200,200],reply:"",provider,issue:"unverified"}}))[0];
  const row=parse([first,{declared:0,shape:{...shape,privateText:secret}}]);
  expect(row.diagnosis).toBe("consecutive_empty");
  expect(row.provider?.[1]).toMatchObject({emptyStop:true,toolsRemoved:true});
  expect(JSON.stringify(row)).not.toContain(secret);
  expect(completionBound([row])).toEqual(completionBound([parse([])]));
  for (const change of [{textPresent:true},{tools:["lookup"]},{malformed:1},{frames:0},{finish:"length"}]) {
    expect(parse([first,{shape:{...shape,...change}},first]).flags).not.toContain("consecutive_empty");
  }
  expect(parse([first,{...first,error:"cancelled"}]).flags).not.toContain("consecutive_empty");
});
