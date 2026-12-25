import { test, expect } from "bun:test";
import { agentRun, agentReport, paths } from "../../src/fin/agent";
import { rpc } from "../../src/api/mcp";
import { parseFin } from "../../src/fin/observations";

test("first missing milestone uses order and tolerates optional questions", () => {
  expect(agentRun("booking", ["watch", "ask", "alert", "propose", "ownerApproved"], []).nextStep).toBe(
    "peerApproved",
  );
  expect(agentRun("booking", ["alert", "watch", "confirmBooking"], []).nextStep).toBe("alert");
  expect(agentRun("booking", ["ask", ...paths.booking], []).nextStep).toBeNull();
  expect(agentRun("watch", ["watch"], []).nextStep).toBeNull();
});
test("approval evidence must precede the action and cannot be reused", () => {
  expect(agentRun("call", ["dial", "dialApproved", "dial", "dial"], []).approvalGaps).toEqual(["dial", "dial"]);
  expect(
    agentRun("schedule", ["propose", "ownerApproved", "peerApproved", "propose", "confirmMeeting"], [])
      .approvalGaps,
  ).toEqual(["confirmMeeting"]);
  expect(agentRun("booking", paths.booking, []).approvalGaps).toEqual([]);
});
test("only consecutive, known tool names can produce a repeat signal", () => {
  const split = agentRun("call", [], ["lookup", "lookup", "other", "other", "other", "lookup"]);
  expect(split.longestRepeat).toBe(2);
  const tools = ["lookup", "phone_call", "phone_call", "phone_call"];
  const item = {
    id: 2,
    task: "call" as const,
    tools,
    rejected: ["phone_call", "phone_call"],
    ...agentRun("call", [], tools),
  };
  const report = agentReport([item]);
  expect(report).toMatchObject({
    repeatRuns: 1,
    rejectedRuns: 1,
    missingRuns: 1,
    approvalGapRuns: 0,
    firstMissing: [{ step: "dialApproved", runs: 1 }],
  });
  expect(report.tools[0]).toEqual({ name: "phone_call", calls: 3, rejected: 2 });
  expect(agentReport([]).observed).toBe(0);
});
test("AgentOps MCP scopes results by task and exposes only sanitized evidence", async () => {
  const progress =
    ["call", "booking"]
      .map((_, i) => JSON.stringify({ done: i + 1, elapsedMs: 1, at: new Date(), tasks: { call: 1, booking: i } }))
      .join("\n") + "\n";
  const observations =
    [["dial"], ["watch"]]
      .map((list, i) =>
        JSON.stringify({
          id: "secret" + i,
          elapsedMs: 1,
          facts: {},
          events: list.map((type) => ({ type })),
          diagnostic: { reply: "secret", tools: ["secret"], responses: [200] },
        }),
      )
      .join("\n") + "\n";
  const rows = parseFin(progress, observations);
  expect(rows[0]).toMatchObject({ reached: true, nextStep: "dialApproved", approvalGaps: ["dial"] });
  const call = (args: Record<string, unknown>) =>
    rpc(
      { id: 1, method: "tools/call", params: { name: "agent_summary", arguments: args } },
      () => ({ state: "connected", rows }),
      () => [],
    ).text();
  const result = await call({ task: "booking" });
  expect(result).not.toContain("secret");
  const report = JSON.parse(JSON.parse(result).result.content[0].text);
  expect(report).toMatchObject({
    observed: 1,
    firstMissing: [{ step: "alert", runs: 1 }],
    recentFlaggedOrdinals: [2],
  });
  expect(await call({ task: "bad" })).toContain("Invalid task");
  expect(await call({ path: "bad" })).toContain("Invalid arguments");
});
