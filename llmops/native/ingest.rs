use super::*;
use std::sync::atomic::{AtomicBool, Ordering};
use tokio::io::{AsyncBufReadExt, BufReader};
pub static LISTENING: AtomicBool = AtomicBool::new(false);
fn allowed(x: &V, items: &str) -> bool {
    items.split_whitespace().any(|a| x == a)
}
fn counts(v: &V, keys: &str) -> bool {
    keys.split_whitespace().all(|k| count(&v[k]))
}
fn fields(v: &V, keys: &str) -> V {
    let mut result = json!({});
    for key in keys.split_whitespace() {
        if let Some(val) = v.get(key) {
            result[key] = val.clone()
        }
    }
    result
}
pub fn event(v: &V) -> Option<V> {
    let phase = s(&v["phase"]);
    if !uuid(&v["trace"])
        || !allowed(
            &v["phase"],
            "fin_plan fin_review fin_execute fin_lookup fin_watch fin_signal fin_stock fin_proposal fin_consent fin_dial fin_call fin_receipt fin_replan lookup tool approval dispatch verification watch delivery",
        )
        || !allowed(&v["result"], "ok rejected failed cancelled timeout missing")
        || !count(&v["ms"])
        || n(&v["ms"]) > 86400000
    {
        return None;
    }
    let mut row = json!({"trace":s(&v["trace"]).to_ascii_lowercase(),"at":now(),"phase":phase,"result":v["result"],"ms":v["ms"]});
    let Some(l) = v.get("link") else {
        return (phase != "delivery").then_some(row);
    };
    if !allowed(&v["phase"], "approval dispatch verification delivery")
        || !allowed(&l["action"], "dial booking meeting")
        || !counts(l, "policyVersion startedAt")
        || n(&l["policyVersion"]) < 1
        || n(&l["startedAt"]) + n(&v["ms"]) > 8640000000000000
    {
        return None;
    }
    let mut link = fields(l, "policyVersion startedAt action");
    for k in [
        "spanId",
        "parentSpanId",
        "actionId",
        "approvalId",
        "targetId",
        "evidenceId",
    ] {
        if k == "parentSpanId" && phase == "approval" {
            if l.get(k).is_some() {
                return None;
            }
            continue;
        }
        if k == "evidenceId" {
            let proof = matches!(phase, "verification" | "delivery");
            if l.get(k).is_none() && (!proof || v["result"] != "ok") {
                continue;
            }
            if !proof {
                return None;
            }
        }
        if !uuid(&l[k]) {
            return None;
        }
        link[k] = json!(s(&l[k]).to_ascii_lowercase())
    }
    if link["spanId"] == link["parentSpanId"] {
        return None;
    }
    row["link"] = link;
    Some(row)
}
fn decode(raw: &[u8], id: &str) -> Option<Vec<V>> {
    let data: V = serde_json::from_slice(raw).ok()?;
    let backend = &data["backend"];
    let v2 = data["version"] == 2;
    if data["trace"] != id
        || !allowed(backend, "native agy-acp codex-app ide-agy eval")
        || data.get("version").is_some() && data["version"] != 1 && !v2
    {
        return None;
    }
    let items = data["spans"].as_array()?;
    if items.is_empty() || items.len() > 10000 {
        return None;
    }
    let mut rows = vec![];
    for v in items {
        if !counts(v, "at ms")
            || n(&v["at"]) > 8640000000000000
            || !(allowed(&v["result"], "ok failed rejected cancelled missing timeout")
                || v2 && v["phase"] == "tool" && v["result"] == "blocked")
        {
            return None;
        }
        let mut row = fields(v, "at ms phase result");
        row["source"] = json!("manta");
        row["backend"] = backend.clone();
        row["trace"] = json!(id);
        let phase = s(&v["phase"]);
        if backend == "eval" {
            if phase != "kpi"
                || !allowed(
                    &v["metric"],
                    "coding recovery permission duplicate_free verification commit",
                )
                || !counts(v, "passed total")
                || n(&v["total"]) == 0
                || n(&v["passed"]) > n(&v["total"])
                || !hex(&v["build"], 64)
            {
                return None;
            }
            for k in ["metric", "passed", "total", "build"] {
                row[k] = v[k].clone()
            }
        } else {
            match phase {
                "turn" | "model" => {
                    if v.get("model").is_some() {
                        row["model"] = label(&v["model"])
                    }
                    for k in ["input", "output", "cached", "available", "calls"] {
                        if count(&v[k]) {
                            row[k] = v[k].clone()
                        }
                    }
                }
                "tool" | "verification" => row["tool"] = label(&v["tool"]),
                "recovery" => {}
                _ => return None,
            }
        }
        if v2 && backend == "native" {
            if phase == "model" && v.get("requestIds").is_some() {
                let ids = v["requestIds"].as_array()?;
                if ids.len() > 32 || !ids.iter().all(uuid) {
                    return None;
                }
                let mut unique = vec![];
                for id in ids {
                    let val = s(id).to_ascii_lowercase();
                    if !unique.contains(&val) {
                        unique.push(val)
                    }
                }
                row["requestIds"] = json!(unique);
            }
            if let Some(run) = v.get("runId") {
                if !uuid(run) {
                    return None;
                }
                row["runId"] = run.clone()
            }
            if phase == "turn" && v.get("outcome").is_some() {
                let u = &v["usage"];
                if row["runId"].is_null()
                    || !allowed(
                        &v["outcome"],
                        "turn_finished verified incomplete unknown_effect",
                    )
                    || !counts(u, "tokens model_attempts tool_calls")
                    || u.get("stopped").is_none()
                    || !(u["stopped"].is_null()
                        || allowed(&u["stopped"], "tokens model_attempts tool_calls deadline"))
                {
                    return None;
                }
                row["outcome"] = v["outcome"].clone();
                row["usage"] = fields(u, "tokens model_attempts tool_calls stopped")
            }
            if phase == "tool" && v.get("graph").is_some() {
                let g = &v["graph"];
                if !["runId", "operationId", "attemptId"]
                    .iter()
                    .all(|k| uuid(&g[*k]))
                    || !count(&g["planRev"])
                    || n(&g["planRev"]) < 1
                    || !count(&v["waitMs"])
                {
                    return None;
                }
                row["graph"] = fields(g, "runId operationId attemptId planRev");
                row["waitMs"] = v["waitMs"].clone()
            }
        }
        rows.push(row)
    }
    Some(rows)
}
pub fn drain(dir: &Path, db: &Store) -> Result<()> {
    for entry in fs::read_dir(dir)?
        .flatten()
        .filter(|x| {
            x.path().extension().is_some_and(|a| a == "json")
                && x.file_type().is_ok_and(|t| t.is_file())
        })
        .take(64)
    {
        let path = entry.path();
        let id = path.file_stem().unwrap().to_string_lossy();
        if !uuid(&json!(id)) {
            continue;
        }
        let Ok(file) = safe_open(&path) else { continue };
        let mut buf = vec![];
        file.take(4194305).read_to_end(&mut buf)?;
        if let Some(rows) = (buf.len() <= 4194304).then(|| decode(&buf, &id)).flatten() {
            db.batch(&id, &rows)?;
            fs::remove_file(&path)?;
        } else {
            fs::rename(&path, path.with_extension("json.invalid"))?;
        }
    }
    Ok(())
}
fn route(line: &str) -> Option<V> {
    if line.len() > 16384 {
        return None;
    }
    let msg: V = serde_json::from_str(line).ok()?;
    let service = match s(&msg["_SYSTEMD_USER_UNIT"]) {
        "remora.service" => "Remora",
        "manta-serve.service" => "Serve",
        _ => return None,
    };
    let r: V = serde_json::from_str(s(&msg["MESSAGE"])).ok()?;
    if !uuid(&r["trace"])
        || !uuid(&r["requestId"])
        || !counts(&r, "at attemptMs http attempt")
        || !(100..=599).contains(&n(&r["http"]))
        || n(&r["attempt"]) == 0
        || !valid_label(&r["model"], 160)
    {
        return None;
    }
    let result = if allowed(
        &r["outcome"],
        "ok empty invalid truncated cancelled upstream_error interrupted invalid_response unexpected_response_type engine_unavailable runtime_unavailable context_length_exceeded tokenizer_unavailable provider_cooldown allocation_unavailable generation_timeout queue_full queue_timeout queue_cancelled quality_invalid quality_incomplete quality_truncated quality_missing_tool quality_empty quality_json quality_schema quality_tool_policy quality_unknown_tool quality_arguments blocked_response verification_limit quality_arithmetic quality_fact quality_intent quality_semantic quality_uncertain review_pass review_fail review_unknown review_invalid review_unavailable review_context_missing review_limit",
    ) {
        s(&r["outcome"])
    } else {
        "unknown"
    };
    Some(
        json!({"trace":s(&r["trace"]).to_ascii_lowercase(),"requestId":s(&r["requestId"]).to_ascii_lowercase(),"service":service,"model":r["model"],"at":r["at"],"ms":r["attemptMs"],"attempt":r["attempt"],"http":r["http"],"result":result}),
    )
}
pub async fn follow(db: Arc<Store>) {
    loop {
        if let Ok(mut child) = tokio::process::Command::new("/usr/bin/journalctl")
            .args([
                "--user",
                "-u",
                "remora.service",
                "-u",
                "manta-serve.service",
                "--no-pager",
                "-n",
                "2000",
                "--follow",
                "-o",
                "json",
                "--output-fields=_SYSTEMD_USER_UNIT,MESSAGE",
            ])
            .kill_on_drop(true)
            .stdout(std::process::Stdio::piped())
            .spawn()
        {
            LISTENING.store(true, Ordering::Relaxed);
            let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if let Some(h) = route(&line)
                    && db.hop(&h).is_err()
                {
                    eprintln!("route insert failed")
                }
            }
            LISTENING.store(false, Ordering::Relaxed);
            let _ = child.kill().await;
        }
        tokio::time::sleep(Duration::from_secs(4)).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn outbox_requires_matching_identity_and_discards_content() {
        let id = uuid::Uuid::new_v4().to_string();
        let raw=serde_json::to_vec(&json!({"trace":id,"backend":"native","version":2,"spans":[{"phase":"model","at":3,"ms":5,"result":"ok","reply":"private","requestIds":[id,id]}]})).unwrap();
        assert!(decode(&raw, "other").is_none());
        let rows = decode(&raw, &id).unwrap();
        assert_eq!(rows[0]["requestIds"], json!([id]));
        assert!(rows[0].get("reply").is_none())
    }
    #[test]
    fn invalid_score_is_not_ingested() {
        let id = uuid::Uuid::new_v4().to_string();
        let raw=serde_json::to_vec(&json!({"trace":id,"backend":"eval","spans":[{"phase":"kpi","metric":"coding","build":"0".repeat(64),"passed":3,"total":2,"at":1,"ms":1,"result":"ok"}]})).unwrap();
        assert!(decode(&raw, &id).is_none())
    }
    #[test]
    fn journal_requires_known_unit() {
        let msg = json!({"trace":uuid::Uuid::new_v4().to_string(),"requestId":uuid::Uuid::new_v4().to_string(),"attempt":1,"at":2,"http":200,"attemptMs":12,"outcome":"ok","model":"local","token":"private"});
        let mut line = json!({"_SYSTEMD_USER_UNIT":"other.service","MESSAGE":msg.to_string()});
        assert!(route(&line.to_string()).is_none());
        line["_SYSTEMD_USER_UNIT"] = json!("remora.service");
        let row = route(&line.to_string()).unwrap();
        assert_eq!(row["service"], "Remora");
        assert!(row.get("token").is_none());
        let mut failed = msg;
        failed["outcome"] = json!("quality_arguments");
        line["MESSAGE"] = json!(failed.to_string());
        assert_eq!(route(&line.to_string()).unwrap()["result"], "quality_arguments");
    }
}
