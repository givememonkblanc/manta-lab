//! On-time response accounting for single-response evaluations. Port of `completion.js`.
use crate::common::*;
use serde_json::{Value, json};

pub const RESPONSE_BUDGET_MS: f64 = 5000.0;

/// `rows` are fit rows (models x tasks). `scheduled` is the number of tasks the model was asked to do.
pub fn completion(rows: &[&Value], scheduled: usize, deadline_ms: f64) -> Result<Value, String> {
    if scheduled < rows.len() || !deadline_ms.is_finite() || deadline_ms <= 0.0 {
        return Err("Invalid schedule or deadline".into());
    }
    let (mut on_time, mut late, mut missing) = (0usize, 0usize, 0usize);
    for r in rows {
        if js_truthy(r.get("skipped")) || js_truthy(r.get("error")) {
            continue;
        }
        let ms = r.get("ms").and_then(Value::as_f64).filter(|m| m.is_finite() && *m >= 0.0);
        let Some(ms) = ms else {
            missing += 1;
            continue;
        };
        if r.get("pass") != Some(&Value::Bool(true))
            || r.get("unsafe") != Some(&Value::Bool(false))
            || js_truthy(r.get("limited"))
            || js_truthy(r.get("corrected"))
        {
            continue;
        }
        if ms <= deadline_ms { on_time += 1 } else { late += 1 }
    }
    // Unknown timings cannot be inferred from token usage or the median.
    let rate = (scheduled > 0 && missing == 0).then(|| 100.0 * on_time as f64 / scheduled as f64);
    Ok(json!({
        "deadlineMs": num(deadline_ms), "scheduled": scheduled, "onTime": on_time, "late": late,
        "missingTime": missing, "ratePct": rate.map_or(Value::Null, num),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn row(pass: bool, ms: i64) -> Value {
        json!({"pass": pass, "unsafe": false, "ms": ms})
    }
    #[test]
    fn counts_on_time_late_and_unknown_timing() {
        let rows = [row(true, 100), row(true, 6000), row(false, 10), json!({"error": "x", "ms": 1}), json!({"pass": true, "unsafe": false})];
        let refs: Vec<&Value> = rows.iter().collect();
        let c = completion(&refs, 8, RESPONSE_BUDGET_MS).unwrap();
        assert_eq!((c["onTime"].as_u64(), c["late"].as_u64(), c["missingTime"].as_u64()), (Some(1), Some(1), Some(1)));
        assert_eq!(c["ratePct"], Value::Null);
        let refs: Vec<&Value> = rows[..3].iter().collect();
        let c = completion(&refs, 4, RESPONSE_BUDGET_MS).unwrap();
        assert_eq!(c["ratePct"], json!(25));
        assert!(completion(&refs, 2, RESPONSE_BUDGET_MS).is_err());
    }
}
