use super::*;
pub fn call(app: &App, input: V) -> Result<Response> {
    let id = &input["id"];
    let send = |v: V| json(json!({"jsonrpc":"2.0","id":id,"result":v}));
    let error = |code: i32, message: &str| {
        json(json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}}))
    };
    let text = |v: V| send(json!({"content":[{"type":"text","text":v.to_string()}]}));
    let schema: V = serde_json::from_str(include_str!("tools.json"))?;
    match s(&input["method"]) {
        "initialize" => {
            return Ok(send(
                json!({"protocolVersion":"2024-11-05","capabilities":{"tools":{}},"serverInfo":{"name":"llmops","version":"0.1.0"}}),
            ));
        }
        "notifications/initialized" => return Ok(status(202)),
        "ping" => return Ok(send(json!({}))),
        "tools/list" => return Ok(send(schema)),
        "tools/call" => {}
        _ => return Ok(error(-32601, "Method not supported")),
    }
    let name = s(&input["params"]["name"]);
    let args = &input["params"]["arguments"];
    let spec = arr(&schema["tools"]).iter().find(|v| v["name"] == name);
    if !args.is_null()
        && args.as_object().is_none_or(|o| {
            o.keys()
                .any(|k| spec.is_none_or(|v| v["inputSchema"]["properties"].get(k).is_none()))
        })
    {
        return Ok(error(-32602, "Invalid arguments"));
    }
    if name == "approval_audit" {
        if args.get("trace").is_some() && !uuid(&args["trace"]) {
            return Ok(error(-32602, "Invalid trace"));
        }
        let trace = s(&args["trace"]).to_ascii_lowercase();
        let mut totals = app.db.audit()?;
        let mut attempts = totals.as_object_mut().unwrap().remove("attempts").unwrap();
        let list = attempts.as_array_mut().unwrap();
        list.retain(|r| trace.is_empty() || r["trace"] == trace);
        let matches = list.len();
        list.truncate(20);
        return Ok(text(
            json!({"scope":"Totals across retained events. At most 20 matching attempts, newest first.","totals":totals,"matches":matches,"attempts":attempts}),
        ));
    }
    if name == "gateway_health" {
        let mut counts = json!({});
        let mut times = vec![];
        for r in app.db.recent()?.iter().filter(|v| v["phase"] == "model") {
            times.push(n(&r["ms"]));
            let k = s(&r["result"]);
            counts[k] = json!(n(&counts[k]) + 1)
        }
        times.sort();
        return Ok(text(
            json!({"scope":"last 500 spans","models":times.len(),"counts":counts,"p95Ms":times.get((times.len()*95).div_ceil(100).wrapping_sub(1))}),
        ));
    }
    let page = app.runs.get("current").context("run")?;
    let f = &page["fin"];
    let rows = arr(&f["rows"]);
    let at = rows.last().map(|x| &x["at"]);
    Ok(match name {
        "agent_compare" => {
            let mut v = page["comparison"].clone();
            if let Some(p) = v["pairs"].as_array_mut() {
                p.retain(|r| {
                    r["newSafetySignal"] == true
                        || r["change"] != "same"
                        || r["beforeProof"] != r["afterProof"]
                        || r["beforeDelivery"] != r["afterDelivery"]
                });
                p.truncate(10);
                v["scope"] = json!(
                    "All matched case IDs in the same dataset. Pairs lists at most 10 path, safety or evidence changes. Descriptive only."
                )
            }
            text(v)
        }
        "agent_summary" => {
            let task = args.get("task").map(s);
            if task.is_some_and(|t| !fin::TASKS.contains(&t)) {
                return Ok(error(-32602, "Invalid task"));
            }
            let mut v = task
                .map_or(&page["agents"]["all"], |t| &page["agents"]["byTask"][t])
                .clone();
            v["state"] = f["state"].clone();
            v["task"] = json!(task.unwrap_or("all"));
            v["asOf"] = json!(at);
            v["scope"] = json!(
                "Ordered E1 milestones. Three consecutive same-tool calls are a review signal. Approval gaps indicate missing preceding evidence only."
            );
            text(v)
        }
        "fin_summary" => {
            let tasks=fin::TASKS.map(|task|{let group:Vec<_>=rows.iter().filter(|x|x["task"]==task).collect();json!({"task":task,"observed":group.len(),"reached":group.iter().filter(|r|r["reached"]==true).count(),"missingAlert":group.iter().filter(|r|r["missingAlert"]==true).count()})});
            let mut v = json!({"state":f["state"],"asOf":at,"observed":rows.len(),"scope":if f["score"].is_null(){"Required events only"}else{"Offline E1 verdict and separate event counts"},"tasks":tasks,"timeouts":rows.iter().filter(|r|has(&r["flags"],"timeout")).count(),"noAction":rows.iter().filter(|r|r["issue"]=="no_action").count()});
            for k in ["score", "scoreInvalid"] {
                if let Some(x) = f.get(k) {
                    v[k] = x.clone()
                }
            }
            text(v)
        }
        "fin_inspect" => {
            if let Some(ord) = args.get("ordinal") {
                if !(1..=800).contains(&n(ord)) {
                    return Ok(error(-32602, "Invalid ordinal"));
                }
                text(json!({"state":f["state"],"row":rows.get(n(ord)as usize-1)}))
            } else {
                text(
                    json!({"state":f["state"],"rows":rows.iter().rev().filter(|x|x["diagnosis"]!="clear").take(10).collect::<Vec<_>>()}),
                )
            }
        }
        _ => error(-32602, "Unknown read-only tool"),
    })
}
