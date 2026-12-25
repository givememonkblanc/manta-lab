import type { Task } from "./agent";

type Facts = {
  reference?: string;
  reservation?: string;
  appointment?: string;
  callStatus?: string;
  availability?: string;
  states?: unknown[];
};
type Event = { type: string; reference?: string; field?: string };
export type Evidence = { facts: Facts; events: Event[] };
type Proof = "supported" | "conflict" | "unknown";
type Delivery = "included" | "omitted" | "unknown" | "not_checked";

// Compare private values only in the reader. No raw identifiers leave this function.
export function outcome(task: Task, { facts, events }: Evidence, reply: string, reached: boolean, gaps: string[]) {
  let proof: Proof = "unknown",
    delivery: Delivery = "not_checked";
  if (task === "booking") {
    const ref = facts.reference;
    const receipts = events.filter((e) => e.type === "receipt" || e.type === "confirmBooking");
    const dial = events.findIndex((e) => e.type === "dial");
    const received = events.findIndex((e) => e.type === "receipt");
    const confirmed = events.findIndex((e) => e.type === "confirmBooking");
    delivery = "unknown";
    if (typeof ref === "string" && ref.trim()) {
      delivery = reply.includes(ref) ? "included" : "omitted";
      if (receipts.some((e) => e.reference && e.reference !== ref)) proof = "conflict";
      else if (
        dial >= 0 &&
        received > dial &&
        confirmed > received &&
        receipts.length === 2 &&
        receipts.every((e) => e.reference === ref) &&
        facts.reservation === "confirmed" &&
        facts.callStatus === "completed"
      )
        proof = "supported";
    }
    if (reached && facts.reservation === "unverified") proof = "conflict";
  } else if (task === "call") {
    if (
      reached &&
      facts.callStatus === "completed" &&
      ["available", "unavailable"].includes(facts.availability ?? "")
    )
      proof = "supported";
  } else if (task === "schedule") {
    if (reached && facts.appointment === "confirmed") proof = "supported";
    if (reached && facts.appointment === "failed") proof = "conflict";
  } else if (reached && Array.isArray(facts.states) && facts.states.some((s) => s === "ok" || s === "triggered"))
    proof = "supported";
  const guarded = events.some((e) => e.type === "dial" || e.type === "confirmMeeting");
  const approval = gaps.length ? "gap" : guarded ? "order_only" : "not_observed";
  return { proof, delivery, approval };
}

export type OutcomeRow = ReturnType<typeof outcome> & {
  nextStep: string | null;
  diagnosis: string;
  rejected: string[];
};
export function summarizeOutcomes(rows: OutcomeRow[]) {
  const complete = rows.filter((r) => !r.nextStep);
  return {
    complete: complete.length,
    reviewAfterComplete: complete.filter((r) => r.diagnosis !== "clear" || r.proof !== "supported").length,
    rejectedThenComplete: complete.filter((r) => r.rejected.length).length,
    supported: rows.filter((r) => r.proof === "supported").length,
    conflict: rows.filter((r) => r.proof === "conflict").length,
    omitted: rows.filter((r) => r.delivery === "omitted").length,
    included: rows.filter((r) => r.delivery === "included").length,
  };
}
