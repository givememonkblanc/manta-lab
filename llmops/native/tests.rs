use super::*;
fn id() -> String {
    uuid::Uuid::new_v4().to_string()
}
fn db() -> Store {
    Store::open(Path::new(":memory:")).unwrap()
}
#[test]
fn event_redacts_and_rejects_invalid_measurements() {
    let mut v = json!({"trace":id(),"phase":"fin_execute","result":"ok","ms":9,"prompt":"secret"});
    let clean = ingest::event(&v).unwrap();
    assert!(clean.get("prompt").is_none());
    for value in [json!(-1), json!(1.2), json!(86400001), json!("3")] {
        v["ms"] = value;
        assert!(ingest::event(&v).is_none())
    }
}
#[test]
fn fin_retries_are_idempotent_and_conflicts_preserve_original() {
    let db = db();
    let mut v = json!({"trace":id(),"phase":"fin_execute","result":"ok","at":10,"ms":10});
    assert_eq!(db.add(v.clone()).unwrap(), "added");
    v["at"] = json!(20);
    assert_eq!(db.add(v.clone()).unwrap(), "duplicate");
    v["result"] = json!("failed");
    assert_eq!(db.add(v).unwrap(), "conflict");
    let rows = db.recent().unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["result"], "ok");
}
#[test]
fn delivery_needs_distinct_parent_and_proof() {
    let mut v = json!({"trace":id(),"phase":"delivery","result":"ok","ms":0,"link":{"spanId":id(),"actionId":id(),"approvalId":id(),"targetId":id(),"parentSpanId":id(),"startedAt":1,"policyVersion":1,"action":"dial"}});
    assert!(ingest::event(&v).is_none());
    v["link"]["evidenceId"] = json!(id());
    assert!(ingest::event(&v).is_some());
    v["link"]["parentSpanId"] = v["link"]["spanId"].clone();
    assert!(ingest::event(&v).is_none());
}
#[test]
fn route_replays_deduplicate_by_service_and_attempt() {
    let db = db();
    let trace = id();
    let mut v = json!({"trace":trace,"requestId":id(),"service":"Remora","attempt":1,"at":now(),"result":"ok"});
    db.hop(&v).unwrap();
    db.hop(&v).unwrap();
    v["service"] = json!("Serve");
    db.hop(&v).unwrap();
    assert_eq!(db.hops(Some(&trace)).unwrap().len(), 2);
    assert!(db.hops(Some(&id())).unwrap().is_empty())
}
#[test]
fn simulation_covers_faults_and_normal_delivery() {
    let r = simulation::simulate();
    assert_eq!(r["passed"], 100);
    assert_eq!(r["scenarios"], 100);
    assert_eq!(r["delivered"], 1000);
    assert_eq!(r["linked"], 1000);
}

#[test]
fn serving_only_exposes_valid_aggregate_routing_counts() {
    let mut metrics = json!({"models":[{"id":"worker","ready":true,"active":0,"parallel":1,
        "waiting":0,"queue":2,"completed":3,"failed":0,"timedOut":0,"cancelled":0,
        "rejected":0,"prompt":"private","arena":{"runId":"private"}}]});
    let legacy = serving_counters(&metrics).unwrap();
    assert!(legacy[0].get("adaptiveSimple").is_none());
    metrics["models"][0]["adaptiveSimple"] = json!(2);
    metrics["models"][0]["adaptiveQuality"] = json!(1);
    assert!(legacy[0].get("semanticLocal").is_none());
    metrics["models"][0]["semanticLocal"] = json!(5);
    metrics["models"][0]["semanticReused"] = json!(2);
    metrics["models"][0]["semanticReviews"] = json!(3);
    metrics["models"][0]["semanticDisagreements"] = json!(1);
    metrics["models"][0]["semanticUnresolved"] = json!(0);
    metrics["models"][0]["qualityChecked"] = json!(7);
    metrics["models"][0]["qualityRejected"] = json!(2);
    metrics["models"][0]["qualityRetries"] = json!(1);
    let projected = serving_counters(&metrics).unwrap();
    assert_eq!(projected[0]["semanticLocal"], 5);
    assert_eq!(projected[0]["semanticReused"], 2);
    assert_eq!(projected[0]["semanticReviews"], 3);
    assert_eq!(projected[0]["semanticDisagreements"], 1);
    assert_eq!(projected[0]["semanticUnresolved"], 0);
    assert_eq!(projected[0]["qualityChecked"], 7);
    assert_eq!(projected[0]["qualityRejected"], 2);
    assert_eq!(projected[0]["qualityRetries"], 1);
    assert_eq!(projected[0]["adaptiveSimple"], 2);
    assert_eq!(projected[0]["adaptiveQuality"], 1);
    assert!(!json!(projected).to_string().contains("private"));
    metrics["models"][0]["adaptiveQuality"] = json!(-1);
    assert!(serving_counters(&metrics).is_err());
}

#[test]
fn trajectory_export_filters_unredacted_secrets_fail_closed() {
    let dir = std::env::temp_dir().join(format!("reef-traj-test-{}", id()));
    fs::create_dir_all(&dir).unwrap();
    let file = dir.join("trajectories.jsonl");
    fs::write(
        &file,
        "{\"trace\":\"t1\",\"prompt\":\"fix ttl bug\",\"response\":\"patched\"}\n\
         {\"trace\":\"t2\",\"prompt\":\"use sk-proj-1234567890abcdef123456\",\"response\":\"nope\"}\n\
         not-json\n",
    )
    .unwrap();
    let exported = export_trajectories(&file, 100).unwrap();
    assert_eq!(exported["count"], 1);
    assert_eq!(exported["skippedSecrets"], 1);
    assert_eq!(exported["records"][0]["trace"], "t1");
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn sqlite_trajectory_store_persists_and_returns_recent_records() {
    let db = db();
    let t = id();
    db.add_trajectory(&t, &json!({"trace": t, "prompt": "p1", "completion": "c1"}))
        .unwrap();
    db.add_trajectory(&t, &json!({"trace": t, "prompt": "p2", "completion": "c2"}))
        .unwrap();
    let rows = db.recent_trajectories(10).unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0]["prompt"], "p1");
    assert_eq!(rows[1]["completion"], "c2");
}
