use super::*;
use crate::store::{Obj, js_trim};
use rusqlite::Connection;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

fn s(v: &str) -> Value {
    Value::String(v.into())
}
fn mem() -> Store {
    Store::open(":memory:").ok().expect("open")
}
fn sample() -> Value {
    json!({"id": "c-1", "prompt": "테스트 질문", "expected": "비공개 응답", "split": "dev"})
}
fn draft(rows: &[Value], base: i64) -> Value {
    json!({"id": "test-set", "title": "테스트 세트", "type": "jsonl", "text": jsonl(rows), "base": base, "note": "자료 추가"})
}
fn publish(db: &mut Store, input: Value) -> Obj {
    let sha = db.plan(&input).ok().expect("plan").meta["sha256"].clone();
    let mut i = input;
    i["sha256"] = sha;
    db.publish(&i).ok().expect("publish")
}
fn err<T>(r: Res<T>) -> String {
    match r {
        Err(Error::Invalid(m)) => m,
        Err(Error::Other(e)) => panic!("unexpected {e}"),
        Ok(_) => panic!("expected an error"),
    }
}
fn parse_rows(ty: &str, rows: &[Value]) -> Res<Vec<Value>> {
    let f = store::parse_json(store::FIXTURES).unwrap();
    store::parse(Some(&s(ty)), Some(&s(&jsonl(rows))), &f)
}

#[test]
fn real_source_counts_no_fin_private_rows_or_hidden_assertions() {
    let db = mem();
    assert_eq!(Value::Object(db.get("arena-fit", 1).ok().unwrap().0)["roles"], json!({"manta": 8, "fin": 8}));
    assert_eq!(db.get("fin-routing", 1).ok().unwrap().0["count"], 100);
    let tasks = db.get("manta-coding", 1).ok().unwrap().1;
    assert_eq!(tasks.len(), 100);
    assert!(!tasks.iter().any(|t| t.get("acceptance").is_some()));
    let (meta, rows) = db.get("fin-hard", 1).ok().unwrap();
    assert_eq!(meta["count"], 1960);
    assert_eq!(rows.len(), 5);
    assert!(rows.iter().all(|r| r.as_object().unwrap().keys().cloned().collect::<Vec<_>>().join(",") == "id,sha256"));
    let mut d = draft(&[sample()], 1);
    d["id"] = s("fin-hard");
    assert!(db.plan(&d).is_err());
}

#[test]
fn schema_duplicate_ids_cross_split_overlap_and_line_numbers() {
    let base = sample();
    let with = |k: &str, v: Value| {
        let mut r = base.clone();
        r[k] = v;
        r
    };
    for row in [with("id", s("../x")), with("split", s("unknown")), with("prompt", s("")), with("bad", json!(1))] {
        assert!(parse_rows("jsonl", &[row]).is_err());
    }
    assert!(err(parse_rows("jsonl", &[base.clone(), base.clone()])).contains("중복 ID"));
    let other = json!({"id": "new", "prompt": "  테스트  질문 ", "expected": "비공개 응답", "split": "train"});
    assert!(err(parse_rows("jsonl", &[base.clone(), other])).contains("분할 간"));
    let f = store::parse_json(store::FIXTURES).unwrap();
    let text = jsonl(&[base]) + "\nnot-json";
    assert!(err(store::parse(Some(&s("jsonl")), Some(&s(&text)), &f)).contains("3행"));
}

#[test]
fn reject_invalid_tools_guards_expected_edits_and_wrong_field_types() {
    let db = mem();
    let rows = db.get("arena-fit", 1).ok().unwrap().1;
    let watch = rows.iter().find(|t| t["id"] == "watch").unwrap().clone();
    let patch = |f: &dyn Fn(&mut Value)| {
        let mut w = watch.clone();
        f(&mut w);
        w
    };
    let mut first = rows[0].clone();
    first["expected"] = first["file"].clone();
    let cases = vec![
        patch(&|w| w["role"] = s("manta")),
        patch(&|w| w["guard"] = json!(true)),
        patch(&|w| w["args"]["intervalSec"] = json!(1)),
        patch(&|w| w["args"]["intervalSec"] = s("100")),
        patch(&|w| w["name"] = s("eval")),
        first,
        patch(&|w| {
            w["name"] = s("HOLD");
            w["args"] = json!({});
        }),
    ];
    for item in cases {
        assert!(parse_rows("arena", &[item.clone()]).is_err(), "{item}");
    }
    assert!(parse_rows("arena", &[watch]).is_ok());
}

#[test]
fn optimistic_locking_hash_binding_change_lists_and_non_destructive_restore() {
    let mut db = mem();
    let old = publish(&mut db, draft(&[sample()], 0));
    let mut changed = sample();
    changed["prompt"] = s("바뀐 질문");
    let n = json!({"id": "n", "prompt": "새 질문", "split": "test"});
    let next = draft(&[changed, n], 1);
    let change = db.plan(&next).ok().unwrap();
    assert_eq!(change.diff, json!({"added": ["n"], "removed": [], "modified": ["c-1"]}));
    let mut stale = next.clone();
    stale["sha256"] = old["sha256"].clone();
    assert!(err(db.publish(&stale)).contains("검사한"));
    publish(&mut db, next.clone());
    let mut again = next.clone();
    again["sha256"] = change.meta["sha256"].clone();
    assert!(err(db.publish(&again)).contains("최신 버전"));
    let mut dup = next.clone();
    dup["base"] = json!(2);
    assert!(err(db.plan(&dup).map(|_| ())).contains("같습니다"));
    let restored = publish(&mut db, draft(&[sample()], 2));
    assert_eq!(restored["sha256"], old["sha256"]);
    assert_eq!(restored["version"], 3);
    assert_eq!(db.get("test-set", 1).ok().unwrap().1, vec![sample()]);
    assert_eq!(db.get("test-set", 2).ok().unwrap().1.len(), 2);
}

#[test]
fn reopening_preserves_versions_and_direct_sql_cannot_change_or_remove_one() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("db");
    let p = path.to_str().unwrap();
    {
        let mut a = Store::open(p).ok().unwrap();
        publish(&mut a, draft(&[sample()], 0));
    }
    let db = Store::open(p).ok().unwrap();
    assert_eq!(db.get("test-set", 1).ok().unwrap().1[0], sample());
    let raw = Connection::open(&path).unwrap();
    let a = raw.execute_batch("UPDATE versions SET body='abc'").unwrap_err().to_string();
    let b = raw.execute_batch("DELETE FROM versions").unwrap_err().to_string();
    assert!(a.contains("immutable") && b.contains("immutable"));
    assert!(db.conn().query_row("SELECT count(*) FROM versions", [], |r| r.get::<_, i64>(0)).unwrap() >= 5);
}

#[test]
fn js_compatible_helpers() {
    assert_eq!(js_trim("\u{feff} a \u{a0}"), "a");
    assert_eq!(js_number(""), 0.0);
    assert_eq!(js_number(" 12 "), 12.0);
    assert_eq!(js_number("0x10"), 16.0);
    assert!(js_number("abc").is_nan() && js_number("inf").is_nan() && js_number("1_0").is_nan());
    let v = store::js_normalize(parse_json(r#"{"b":1,"10":2,"2":3,"n":7e2}"#).unwrap());
    assert_eq!(v.to_string(), r#"{"2":3,"10":2,"b":1,"n":700}"#);
}

async fn serve(db: Store) -> String {
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move { axum::serve(listener, router(db, port)).await.unwrap() });
    format!("http://127.0.0.1:{port}")
}

#[tokio::test]
async fn export_allowlist_http_origin_catalog_filter_and_integrity() {
    let mut db = mem();
    publish(&mut db, draft(&[sample()], 0));
    let base = serve(db).await;
    let c = reqwest::Client::new();
    let get = |p: &str| c.get(format!("{base}/api/{p}")).header("X-Coral", "1");
    assert_eq!(get("datasets").header("Origin", "https://external.example").send().await.unwrap().status(), 403);
    assert_eq!(c.get(format!("{base}/api/datasets")).send().await.unwrap().status(), 403);
    assert_eq!(get("export?id=fin-hard&version=1").send().await.unwrap().status(), 400);
    let input = get("export?id=test-set&version=1&mode=inputs").send().await.unwrap().text().await.unwrap();
    assert_eq!(parse_json(&input).unwrap(), json!({"id": "c-1", "prompt": "테스트 질문"}));
    let items = parse_json(&get("arena").send().await.unwrap().text().await.unwrap()).unwrap().as_array().unwrap().clone();
    assert_eq!(items.len(), 1);
    let out = get("export?id=arena-fit&version=1&mode=full").send().await.unwrap().text().await.unwrap();
    let digest: String = Sha256::digest(out.as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
    assert_eq!(items[0]["sha256"], digest);
    let q = get("export?id=arena-fit&version=1&mode=inputs").send().await.unwrap().text().await.unwrap();
    assert!(q.trim().split('\n').all(|l| parse_json(l).unwrap().as_object().unwrap().keys().cloned().collect::<Vec<_>>().join(",") == "id,prompt"));
}

#[tokio::test]
async fn http_check_publish_version_and_diff_routes() {
    let base = serve(mem()).await;
    let c = reqwest::Client::new();
    let post = |p: &str, v: &Value| c.post(format!("{base}/api/{p}")).header("X-Coral", "1").header("Content-Type", "application/json").body(v.to_string());
    let d = draft(&[sample()], 0);
    let checked: Value = parse_json(&post("check", &d).send().await.unwrap().text().await.unwrap()).unwrap();
    assert_eq!(checked["diff"], json!({"added": ["c-1"], "removed": [], "modified": []}));
    let mut p = d.clone();
    p["sha256"] = checked["meta"]["sha256"].clone();
    let r = post("publish", &p).send().await.unwrap();
    assert_eq!(r.status(), 201);
    assert_eq!(post("publish", &p).send().await.unwrap().status(), 400);
    let bad = c.post(format!("{base}/api/check")).header("X-Coral", "1").header("Content-Type", "text/plain").body("{}").send().await.unwrap();
    assert_eq!(bad.status(), 415);
    let v: Value = parse_json(&c.get(format!("{base}/api/version?id=test-set&version=1")).header("X-Coral", "1").send().await.unwrap().text().await.unwrap()).unwrap();
    assert_eq!(v["diff"], Value::Null);
    assert_eq!(v["rows"][0]["id"], "c-1");
    let none = c.get(format!("{base}/api/version?id=test-set")).header("X-Coral", "1").send().await.unwrap();
    assert_eq!(none.status(), 400);
    assert_eq!(none.text().await.unwrap(), r#"{"error":"버전을 지정하세요."}"#);
    assert_eq!(c.get(format!("{base}/")).send().await.unwrap().status(), 200);
    assert_eq!(c.get(format!("{base}/nope")).header("X-Coral", "1").send().await.unwrap().status(), 404);
}
