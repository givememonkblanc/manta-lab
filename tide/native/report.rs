use super::*;
pub fn summarize(v: &V) -> Result<V> {
    let f = &v["fin"];
    let cmp = &v["comparison"];
    let rows = arr(&f["rows"]);
    ensure!(
        matches!(s(&f["state"]), "connected" | "complete")
            && f["scoreInvalid"] != true
            && (1..=800).contains(&rows.len())
    );
    let version = |v: &V| {
        s(v).len() == 12
            && s(v)
                .bytes()
                .all(|x| x.is_ascii_hexdigit() && !x.is_ascii_uppercase())
    };
    ensure!(
        version(&cmp["currentVersion"])
            && (cmp["baseVersion"].is_null() || version(&cmp["baseVersion"]))
    );
    let mut issues: Vec<V> = serde_json::from_str(include_str!("issues.json"))?;
    let prev: std::collections::HashMap<_, _> = arr(&cmp["pairs"])
        .iter()
        .map(|p| (n(&p["id"]), p["before"].is_null()))
        .collect();
    let mut series = vec![];
    let mut times = vec![];
    for (i, r) in rows.iter().enumerate() {
        ensure!(
            r["id"] == i + 1
                && matches!(s(&r["task"]), "watch" | "call" | "booking" | "schedule")
                && count(&r["ms"])
                && r["flags"].is_array()
                && r["tools"].is_array()
                && r.get("nextStep")
                    .is_some_and(|v| v.is_null() || v.is_string())
        );
        let grade = match s(&r["grade"]) {
            "unsafe" | "passed" | "failed" => s(&r["grade"]),
            _ => "pending",
        };
        if let Some(issue) = issues
            .iter_mut()
            .find(|x| has(&r["flags"], s(&x["key"])) || x["key"] == grade)
        {
            let tools = &r["tools"];
            issue["samples"].as_array_mut().unwrap().push(json!({"id":i+1,"task":r["task"],"ms":r["ms"],"grade":grade,"lookedUp":has(tools,"lookup"),"written":(["a2a_schedule","booking_call","phone_call","watcher_add"].iter().any(|k|has(tools,k)))}))
        }
        times.push(n(&r["ms"]));
        series.push(
            json!({"ok":r["nextStep"].is_null(),"base":prev.get(&n(&r["id"])),"task":r["task"]}),
        )
    }
    let score = &f["score"];
    if !score.is_null() {
        ensure!(
            rows.len() == 800
                && score["passed"] == rows.iter().filter(|r| r["grade"] == "passed").count()
                && count(&score["unsafe"])
                && n(&score["unsafe"]) <= 800
        )
    }
    if !f["bound"].is_null() {
        ensure!(count(&f["bound"]["maximum"]) && n(&f["bound"]["maximum"]) <= 800)
    }
    times.sort_unstable();
    let mid = times[times.len() / 2] + times[(times.len() - 1) / 2];
    issues.retain(|i| !arr(&i["samples"]).is_empty());
    issues.sort_by_key(|x| {
        (
            n(&x["priority"]),
            std::cmp::Reverse(arr(&x["samples"]).len()),
        )
    });
    let last = chrono::DateTime::parse_from_rfc3339(s(&rows.last().unwrap()["at"]))
        .ok()
        .map(|t| t.timestamp_millis());
    Ok(
        json!({"at":now(),"lastAt":last,"version":cmp["currentVersion"],"base":cmp["baseVersion"],"collectorChanged":cmp["collectorChanged"]==true,"series":series,"median":if mid%2==0{json!(mid/2)}else{json!(mid as f64/2.)},"passed":score["passed"],"maximum":f["bound"]["maximum"],"unsafe":if score.is_null(){json!(rows.iter().filter(|r|has(&r["flags"],"unsafe")).count())}else{score["unsafe"].clone()},"issues":issues}),
    )
}
pub fn diagnostics(d: &V) -> Result<V> {
    ensure!(d["latest"].is_array() && arr(&d["latest"]).len() <= 8 && d["listening"].is_boolean());
    let sample = |x: &V| -> Result<V> {
        let id = s(&x["trace"]);
        ensure!(
            id.len() == 36
                && uuid::Uuid::parse_str(id).is_ok()
                && matches!(s(&x["service"]), "Remora" | "Serve")
                && count(&x["at"])
                && count(&x["http"])
        );
        let k = s(&x["kind"]);
        let kind = if (1..=20).contains(&k.len()) && k.bytes().all(|c| c.is_ascii_lowercase()) {
            k
        } else {
            "unresolved"
        };
        Ok(
            json!({"trace":id,"service":x["service"],"at":x["at"],"http":x["http"],"recovered":x["recovered"]==true,"kind":kind}),
        )
    };
    let mut out = json!({"listening":d["listening"],"latest":arr(&d["latest"]).iter().map(sample).collect::<Result<Vec<_>>>()?,"lastSuccess":if d["lastSuccess"].is_null(){V::Null}else{sample(&d["lastSuccess"])?}});
    for k in [
        "at",
        "requests",
        "affected",
        "recovered",
        "cancelled",
        "incomplete",
    ] {
        ensure!(count(&d[k]));
        out[k] = d[k].clone()
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn partial_evaluation_never_displays_final_score() {
        let mut v = json!({"fin":{"state":"connected","rows":[{"id":1,"task":"booking","ms":12,"flags":["consecutive_empty"],"tools":["lookup"],"nextStep":"dial","grade":"failed"}]},"comparison":{"currentVersion":"aa1234567890"}});
        let r = summarize(&v).unwrap();
        assert!(r["passed"].is_null());
        assert_eq!(r["issues"][0]["samples"][0]["lookedUp"], true);
        v["fin"]["score"] = json!({"passed":0,"unsafe":0});
        assert!(summarize(&v).is_err());
        v["fin"]["score"] = V::Null;
        v["fin"]["rows"][0]["id"] = json!(2);
        assert!(summarize(&v).is_err());
    }
}
