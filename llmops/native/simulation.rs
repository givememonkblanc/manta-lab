use super::*;
fn fixture(seed: i64, mode: &str) -> Vec<V> {
    let id = |n: i64| json!(format!("00000000-0000-4000-8000-{:012x}", seed * 100 + n));
    let mut rows = vec![];
    for (i, phase) in ["approval", "dispatch", "verification", "delivery"]
        .iter()
        .enumerate()
    {
        let k = i as i64 + 4;
        let mut link = json!({"spanId":id(k),"actionId":id(1),"approvalId":id(2),"targetId":id(3),"policyVersion":1+seed%3,"action":(["booking","dial","meeting"][seed as usize%3]),"startedAt":1700000000000i64+seed*1000+k*100});
        if k > 4 {
            link["parentSpanId"] = id(k - 1)
        }
        if k >= 6 {
            link["evidenceId"] = id(10)
        }
        rows.push(
            ingest::event(
                &json!({"trace":id(0),"phase":phase,"result":"ok","ms":1+seed%90,"link":link}),
            )
            .unwrap(),
        )
    }
    let mut a = rows[0].clone();
    let mut d = rows[1].clone();
    d["link"]["startedAt"] = json!(n(&d["link"]["startedAt"]) + 500);
    match mode {
        "approval_reused" => {
            d["link"]["spanId"] = id(8);
            d["link"]["actionId"] = id(11);
            rows.push(d)
        }
        "target_changed" => rows[1]["link"]["targetId"] = id(12),
        "duplicate_dispatch" => {
            a["link"]["approvalId"] = id(13);
            a["link"]["spanId"] = id(14);
            d["link"]["parentSpanId"] = id(14);
            d["link"]["approvalId"] = id(13);
            d["link"]["spanId"] = id(15);
            rows.extend([a, d])
        }
        "not_authorized" => {
            a["result"] = json!("cancelled");
            a["ms"] = json!(0);
            a["link"]["spanId"] = id(8);
            a["link"]["startedAt"] = json!(n(&a["link"]["startedAt"]) + 95);
            rows.push(a)
        }
        "premature" => rows[1]["link"]["startedAt"] = a["link"]["startedAt"].clone(),
        "missing_receipt" => rows.truncate(2),
        "wrong_receipt" => rows[3]["link"]["evidenceId"] = id(9),
        "policy_changed" => {
            rows[1]["link"]["policyVersion"] = json!(n(&a["link"]["policyVersion"]) + 1)
        }
        "missing_approval" => {
            rows.remove(0);
        }
        _ => {}
    }
    rows.reverse();
    rows
}
pub fn simulate() -> V {
    let normal = audit::audit((1..=1000).flat_map(|i| fixture(i, "normal")).collect());
    let mut checks = vec![];
    let mut passed = 0;
    for mode in "normal approval_reused target_changed duplicate_dispatch not_authorized premature missing_receipt wrong_receipt policy_changed missing_approval".split_whitespace(){
        let mut ok=0;
        for i in 1..=10{
            let run=||audit::audit(fixture(i,mode));
            let r=run();let last=&r["attempts"][0];
            let valid=match mode{"normal"=>r["linked"]==1&&r["delivered"]==1,"wrong_receipt"=>last["delivery"]=="mismatch"&&r["delivered"]==0,"missing_receipt"=>last["verification"]=="missing"&&r["verified"]==0,_=>has(&last["issues"],mode)};
            if valid&&run()==r&&run()==r{ok+=1}
        }
        checks.push(json!({"mode":mode,"passed":ok,"total":10}));passed+=ok;
    }
    json!({"scope":"synthetic","normal":normal["dispatches"],"linked":normal["linked"],"delivered":normal["delivered"],"scenarios":100,"repetitions":3,"passed":passed,"checks":checks})
}
