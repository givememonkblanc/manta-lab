import { test, expect } from "bun:test";
import { parseFin } from "../../src/fin/observations";
import { paths } from "../../src/fin/agent";
import { summarizeOutcomes } from "../../src/fin/outcomes";

test("booking regression examples 9, 70, 127 separate proof, delivery, and tool failures", () => {
  const ref = "hidden-reference";
  const rows = [9, 70, 127, 128].map((id, i) => ({
    id: "private" + id,
    elapsedMs: i,
    facts: { reference: ref, reservation: "confirmed", callStatus: "completed" },
    events: paths.booking.map((type) => ({
      type,
      reference: type === "receipt" && id === 128 ? "mismatch" : ref,
    })),
    diagnostic: {
      reply: id === 127 ? ref : "",
      tools: ["a2a_schedule", "a2a_schedule"],
      responses: [200],
      rejectedTools: [9, 127].includes(id) ? [{ name: "a2a_schedule" }] : [],
    },
  }));
  const line = (items: object[]) => items.map((r) => JSON.stringify(r) + "\n").join("");
  const parsed = parseFin(
    line(rows.map((_, i) => ({ done: i + 1, elapsedMs: i, at: new Date(), tasks: { booking: i + 1 } }))),
    line(rows),
  );
  expect(parsed.map((r) => [r.proof, r.delivery, r.rejected.length])).toEqual([
    ["supported", "omitted", 1],
    ["supported", "omitted", 0],
    ["supported", "included", 1],
    ["conflict", "omitted", 0],
  ]);
  expect(parsed[0].flags).toEqual(["receipt_missing", "rejected"]);
  expect(parsed[2].approval).toBe("order_only");
  expect(parsed[3].diagnosis).toBe("proof_conflict");
  expect(summarizeOutcomes(parsed)).toMatchObject({
    complete: 4,
    supported: 3,
    conflict: 1,
    included: 1,
    omitted: 3,
    rejectedThenComplete: 2,
  });
  expect(JSON.stringify(parsed)).not.toContain(ref);
});
test("a monitor error is not evidence of a successful check", () => {
  const progress = JSON.stringify({ at: new Date(), done: 1, elapsedMs: 5, tasks: { watch: 1 } }) + "\n";
  const row = (state: string) =>
    parseFin(
      progress,
      JSON.stringify({
        id: "a",
        elapsedMs: 5,
        events: [{ type: "watch" }],
        facts: { states: [state] },
        diagnostic: { tools: ["watcher_add"], responses: [200], reply: "" },
      }) + "\n",
    )[0];
  expect(row("error").proof).toBe("unknown");
  expect(row("ok").proof).toBe("supported");
});
