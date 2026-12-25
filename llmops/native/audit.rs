use super::*;
use std::collections::{HashMap, HashSet};
fn end(r: &V) -> i64 {
    n(&r["link"]["startedAt"]) + n(&r["ms"])
}
fn child<'a>(r: &V, phase: &str, children: &HashMap<&str, Vec<&'a V>>) -> (&'a str, Option<&'a V>) {
    let mut list = children
        .get(s(&r["link"]["spanId"]))
        .into_iter()
        .flatten()
        .copied()
        .filter(|x| x["phase"] == phase);
    let Some(c) = list.next() else {
        return ("missing", None);
    };
    if list.next().is_some() {
        return ("ambiguous", None);
    }
    if c["trace"] != r["trace"]
        || [
            "actionId",
            "approvalId",
            "targetId",
            "action",
            "policyVersion",
        ]
        .iter()
        .any(|&k| c["link"][k] != r["link"][k])
        || n(&c["link"]["startedAt"]) < end(r)
        || phase == "delivery"
            && c["result"] == "ok"
            && c["link"]["evidenceId"] != r["link"]["evidenceId"]
    {
        return ("mismatch", None);
    }
    (s(&c["result"]), Some(c))
}
pub fn audit(mut rows: Vec<V>) -> V {
    let legacy = rows
        .iter()
        .filter(|x| x["link"].is_null() && x["phase"] == "dispatch")
        .count();
    rows.retain(|x| x["link"].is_object());
    rows.sort_by_cached_key(|x| {
        let d = x["phase"] == "dispatch";
        (
            if d {
                n(&x["link"]["startedAt"])
            } else {
                end(x)
            },
            d,
            s(&x["link"]["spanId"]).to_owned(),
        )
    });
    let mut children: HashMap<&str, Vec<&V>> = HashMap::new();
    let mut by_id = HashMap::new();
    for row in &rows {
        by_id.insert(s(&row["link"]["spanId"]), row);
        if let Some(id) = row["link"]["parentSpanId"].as_str() {
            children.entry(id).or_default().push(row)
        }
    }
    let missing: usize = children
        .iter()
        .filter(|(id, _)| !by_id.contains_key(**id))
        .map(|(_, v)| v.len())
        .sum();
    let mut decisions = HashMap::new();
    let (mut ambiguous, mut revoked, mut used, mut actions) = (
        HashSet::new(),
        HashSet::new(),
        HashSet::new(),
        HashSet::new(),
    );
    let mut attempts = vec![];
    for r in &rows {
        let l = &r["link"];
        let id = s(&l["approvalId"]);
        if r["phase"] == "approval" {
            if r["result"] != "ok" {
                revoked.insert(id);
            } else if decisions.contains_key(id) {
                ambiguous.insert(id);
            } else {
                decisions.insert(id, r);
            }
            continue;
        }
        if r["phase"] != "dispatch" {
            continue;
        }
        let mut issues = vec![];
        if revoked.contains(id) {
            issues.push("not_authorized")
        }
        if ambiguous.contains(id) {
            issues.push("ambiguous_approval")
        }
        let a = decisions.get(id);
        if let Some(a) = a {
            let p = &a["link"];
            if l["parentSpanId"] != p["spanId"] || a["trace"] != r["trace"] {
                issues.push("wrong_parent")
            }
            if l["targetId"] != p["targetId"] {
                issues.push("target_changed")
            }
            if l["actionId"] != p["actionId"] || l["action"] != p["action"] {
                issues.push("action_changed")
            }
            if l["policyVersion"] != p["policyVersion"] {
                issues.push("policy_changed")
            }
        } else if by_id
            .get(s(&l["parentSpanId"]))
            .is_some_and(|x| x["phase"] == "approval" && end(x) > n(&l["startedAt"]))
        {
            issues.push("premature")
        } else if !revoked.contains(id) {
            issues.push("missing_approval")
        }
        if !used.insert(id) {
            issues.push("approval_reused")
        }
        if !actions.insert(s(&l["actionId"])) {
            issues.push("duplicate_dispatch")
        }
        let (verification, proof) = child(r, "verification", &children);
        let delivery = match (verification, proof) {
            ("ok", Some(p)) => child(p, "delivery", &children).0,
            _ => "unverified",
        };
        attempts.push(json!({"trace":r["trace"],"spanId":l["spanId"],"action":l["action"],"at":l["startedAt"],"ms":r["ms"],"issues":issues,"approvalMs":a.filter(|_|issues.is_empty()).map(|a|&a["ms"]),"dispatch":r["result"],"verification":verification,"delivery":delivery}));
    }
    attempts.reverse();
    let verified = |r: &&V| r["dispatch"] == "ok" && r["verification"] == "ok";
    json!({"dispatches":attempts.len(),"linked":attempts.iter().filter(|x|x["issues"]==json!([])).count(),"verified":attempts.iter().filter(verified).count(),"delivered":attempts.iter().filter(verified).filter(|x|x["delivery"]=="ok").count(),"legacy":legacy,"missingParents":missing,"attempts":attempts})
}
fn category(h: &V) -> &'static str {
    let status = n(&h["http"]);
    let kind = s(&h["result"]);
    match (status, kind) {
        (499, _) | (_, "cancelled") => "cancelled",
        (401 | 403, _) => "credentials",
        (429, _) | (_, "queue_full" | "provider_cooldown" | "allocation_unavailable") => "capacity",
        (408 | 504, _) => "timeout",
        (_, v) if v.ends_with("_timeout") => "timeout",
        (_, "empty") => "empty",
        (_, "truncated" | "interrupted") => "stream",
        (_, "invalid" | "invalid_response" | "unexpected_response_type") => "format",
        (400..=499, _) => "request",
        _ if h["service"] == "Serve" && (status >= 500 || kind == "engine_unavailable") => "engine",
        _ => "unresolved",
    }
}
pub fn diagnostics(hops: Vec<V>) -> V {
    let mut groups = HashMap::new();
    for h in &hops {
        groups
            .entry((s(&h["trace"]), s(&h["requestId"])))
            .or_insert_with(Vec::new)
            .push(h)
    }
    let (mut succeeded, mut cancelled, mut recovered, mut incomplete) = (0, 0, 0, 0);
    let mut success: Option<&V> = None;
    let mut problems = vec![];
    let failed = |h: &V| h["result"] != "ok" || n(&h["http"]) >= 400;
    for group in groups.values() {
        let mut gw: Vec<_> = group
            .iter()
            .copied()
            .filter(|x| x["service"] == "Remora")
            .collect();
        gw.sort_by_key(|h| n(&h["attempt"]));
        let last = gw.last().copied();
        if last.is_none() {
            incomplete += 1
        }
        let Some(bad) = gw.iter().chain(group).find(|h| failed(h)) else {
            if let Some(h) = last {
                succeeded += 1;
                if success.is_none_or(|prev| n(&prev["at"]) < n(&h["at"])) {
                    success = Some(h)
                }
            }
            continue;
        };
        let mut cause = (*group
            .iter()
            .find(|h| h["service"] == "Serve" && h["model"] == bad["model"] && failed(h))
            .unwrap_or(bad))
        .clone();
        let kind = category(&cause);
        if kind == "cancelled" {
            cancelled += 1;
            continue;
        }
        let restored = last.is_some_and(|h| n(&h["attempt"]) > n(&bad["attempt"]) && !failed(h));
        if restored {
            recovered += 1
        }
        cause["kind"] = json!(kind);
        cause["recovered"] = json!(restored);
        problems.push(cause)
    }
    let affected = problems.len();
    problems.sort_by_key(|h| -n(&h["at"]));
    problems.truncate(8);
    let mut out = json!({"at":now(),"listening":ingest::LISTENING.load(std::sync::atomic::Ordering::Relaxed),"requests":groups.len(),"succeeded":succeeded,"cancelled":cancelled,"incomplete":incomplete,"recovered":recovered,"affected":affected,"latest":problems});
    if let Some(h) = success {
        out["lastSuccess"] = h.clone()
    }
    out
}
