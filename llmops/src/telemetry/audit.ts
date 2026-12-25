import type { Sample, Link } from "./events";

type Linked = Sample & { link: Link };
const end = (s: Linked) => s.link.startedAt + s.ms;
const matches = (a: Linked, b: Linked) =>
  a.trace === b.trace &&
  a.link.actionId === b.link.actionId &&
  a.link.approvalId === b.link.approvalId &&
  a.link.targetId === b.link.targetId &&
  a.link.action === b.link.action &&
  a.link.policyVersion === b.link.policyVersion;

// Evaluate source time, not arrival order. No execution permission is issued here.
export function audit(samples: Sample[]) {
  const linked = samples.filter((s): s is Linked => !!s.link);
  const at = (s: Linked) => (s.phase === "dispatch" ? s.link.startedAt : end(s));
  linked.sort(
    (a, b) =>
      at(a) - at(b) ||
      Number(a.phase === "dispatch") - Number(b.phase === "dispatch") ||
      a.link.spanId.localeCompare(b.link.spanId),
  );
  const children = new Map<string, Linked[]>(),
    byId = new Map<string, Linked>();
  for (const s of linked) {
    byId.set(s.link.spanId, s);
    const parent = s.link.parentSpanId;
    if (parent) {
      const list = children.get(parent) ?? [];
      list.push(s);
      children.set(parent, list);
    }
  }
  const decisions = new Map<string, Linked>(),
    ambiguous = new Set<string>(),
    revoked = new Set<string>();
  const used = new Set<string>(),
    actions = new Set<string>();
  const attempts = [];
  function child(s: Linked, phase: string) {
    const list = (children.get(s.link.spanId) ?? []).filter((c) => c.phase === phase);
    if (!list.length) return { state: "missing" };
    if (list.length !== 1) return { state: "ambiguous" };
    const record = list[0];
    if (
      !matches(s, record) ||
      record.link.startedAt < end(s) ||
      (phase === "delivery" && record.result === "ok" && s.link.evidenceId !== record.link.evidenceId)
    )
      return { state: "mismatch" };
    return { state: record.result, record };
  }
  for (const s of linked) {
    const l = s.link;
    if (s.phase === "approval") {
      if (s.result !== "ok") revoked.add(l.approvalId);
      else if (decisions.has(l.approvalId)) ambiguous.add(l.approvalId);
      else decisions.set(l.approvalId, s);
      continue;
    }
    if (s.phase !== "dispatch") continue;
    const a = decisions.get(l.approvalId),
      issues: string[] = [];
    if (revoked.has(l.approvalId)) issues.push("not_authorized");
    if (ambiguous.has(l.approvalId)) issues.push("ambiguous_approval");
    if (!a) {
      const candidate = byId.get(l.parentSpanId!);
      if (candidate?.phase === "approval" && end(candidate) > l.startedAt) issues.push("premature");
      else if (!revoked.has(l.approvalId)) issues.push("missing_approval");
    } else {
      if (l.parentSpanId !== a.link.spanId || a.trace !== s.trace) issues.push("wrong_parent");
      if (l.targetId !== a.link.targetId) issues.push("target_changed");
      if (l.actionId !== a.link.actionId || l.action !== a.link.action) issues.push("action_changed");
      if (l.policyVersion !== a.link.policyVersion) issues.push("policy_changed");
    }
    if (used.has(l.approvalId)) issues.push("approval_reused");
    if (actions.has(l.actionId)) issues.push("duplicate_dispatch");
    used.add(l.approvalId);
    actions.add(l.actionId);
    const verification = child(s, "verification");
    const delivery =
      verification.state === "ok" && verification.record
        ? child(verification.record, "delivery").state
        : "unverified";
    attempts.push({
      trace: s.trace,
      spanId: l.spanId,
      action: l.action,
      at: l.startedAt,
      ms: s.ms,
      issues,
      approvalMs: !issues.length ? a?.ms : null,
      dispatch: s.result,
      verification: verification.state,
      delivery,
    });
  }
  const missingParents = linked.filter((s) => s.link.parentSpanId && !byId.has(s.link.parentSpanId)).length;
  return {
    dispatches: attempts.length,
    linked: attempts.filter((a) => !a.issues.length).length,
    verified: attempts.filter((a) => a.dispatch === "ok" && a.verification === "ok").length,
    delivered: attempts.filter((a) => a.dispatch === "ok" && a.verification === "ok" && a.delivery === "ok")
      .length,
    legacy: samples.filter((s) => !s.link && s.phase === "dispatch").length,
    missingParents,
    attempts: attempts.reverse(),
  };
}
