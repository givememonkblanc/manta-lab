//! Blind head-to-head battles and Elo standings. Port of `arena.js`.
use crate::common::*;
use crate::providers::{Completion, Model, Roster};
use rand::Rng;
use rusqlite::{Connection, params};
use serde_json::{Value, json};
use std::sync::Arc;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tokio_util::sync::CancellationToken;

pub type AnswerFn = Arc<dyn Fn(Model, String, CancellationToken) -> BoxFut<Result<Completion, String>> + Send + Sync>;

fn content(value: Option<&Value>, max: usize) -> Res<String> {
    match value.and_then(Value::as_str) {
        Some(s) if !js_trim(s).is_empty() && js_len(s) <= max => Ok(js_trim(s).to_owned()),
        _ => input("입력 길이와 빈 항목을 확인하세요."),
    }
}

/// Elo ratings over the API-sourced, voted rows (`rows` are unpacked battles).
pub fn standings(rows: &[Value]) -> Vec<Value> {
    struct Stat { id: String, rating: f64, wins: u32, losses: u32, ties: u32, rejects: u32 }
    let mut stats: Vec<Stat> = Vec::new();
    fn entry<'a>(stats: &'a mut Vec<Stat>, id: &str) -> usize {
        if let Some(i) = stats.iter().position(|s| s.id == id) {
            return i;
        }
        stats.push(Stat { id: id.to_owned(), rating: 1000.0, wins: 0, losses: 0, ties: 0, rejects: 0 });
        stats.len() - 1
    }
    for r in rows {
        let vote = r.get("vote").and_then(Value::as_str);
        if r.get("source").and_then(Value::as_str) != Some("api") || vote.is_none_or(str::is_empty) {
            continue;
        }
        let id_of = |k: &str| r.pointer(&format!("/{k}/id")).and_then(Value::as_str).unwrap_or_default().to_owned();
        let (x, y) = (entry(&mut stats, &id_of("a")), entry(&mut stats, &id_of("b")));
        let vote = vote.unwrap();
        if vote == "bad" {
            stats[x].rejects += 1;
            stats[y].rejects += 1;
            continue;
        }
        let score = match vote { "a" => 1.0, "b" => 0.0, _ => 0.5 };
        let delta = 32.0 * (score - 1.0 / (1.0 + 10f64.powf((stats[y].rating - stats[x].rating) / 400.0)));
        stats[x].rating += delta;
        stats[y].rating -= delta;
        if score == 1.0 { stats[x].wins += 1 } else if score == 0.0 { stats[x].losses += 1 } else { stats[x].ties += 1 }
        if score == 0.0 { stats[y].wins += 1 } else if score == 1.0 { stats[y].losses += 1 } else { stats[y].ties += 1 }
    }
    stats.sort_by(|a, b| b.rating.partial_cmp(&a.rating).unwrap_or(std::cmp::Ordering::Equal));
    stats.into_iter().map(|s| json!({"id": s.id, "rating": js_round(s.rating) as i64, "wins": s.wins, "losses": s.losses, "ties": s.ties, "rejects": s.rejects})).collect()
}

fn unpack(row: &rusqlite::Row) -> rusqlite::Result<Value> {
    let parse = |i: usize| -> rusqlite::Result<Value> {
        let text: String = row.get(i)?;
        serde_json::from_str(&text).map_err(|e| rusqlite::Error::FromSqlConversionFailure(i, rusqlite::types::Type::Text, Box::new(e)))
    };
    Ok(obj(vec![
        ("id", json!(row.get::<_, String>(0)?)),
        ("prompt", json!(row.get::<_, String>(1)?)),
        ("category", json!(row.get::<_, String>(2)?)),
        ("source", json!(row.get::<_, String>(3)?)),
        ("a", parse(4)?),
        ("b", parse(5)?),
        ("created", json!(row.get::<_, i64>(6)?)),
        ("vote", row.get::<_, Option<String>>(7)?.map_or(Value::Null, Value::String)),
        ("voted", row.get::<_, Option<i64>>(8)?.map_or(Value::Null, Value::from)),
    ]))
}
const COLUMNS: &str = "id,prompt,category,source,a,b,created,vote,voted";

fn blind(round: &Value) -> Value {
    let hide = |side: &Value| json!({"text": side["text"], "limited": side["limited"]});
    obj(vec![
        ("id", round["id"].clone()), ("prompt", round["prompt"].clone()), ("source", round["source"].clone()),
        ("category", round["category"].clone()), ("a", hide(&round["a"])), ("b", hide(&round["b"])),
    ])
}

pub struct Arena {
    conn: Mutex<Connection>,
    roster: Arc<Roster>,
    answer: AnswerFn,
    running: AtomicBool,
}
struct Running<'a>(&'a AtomicBool);
impl Drop for Running<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

impl Arena {
    pub fn open(path: &str, roster: Arc<Roster>, answer: AnswerFn) -> Res<Self> {
        let conn = Connection::open(path).map_err(internal)?;
        conn.execute_batch(
            "PRAGMA journal_mode=WAL;
             CREATE TABLE IF NOT EXISTS battles (
               id TEXT PRIMARY KEY, prompt TEXT, category TEXT, source TEXT,
               a TEXT,b TEXT,created INTEGER,vote TEXT CHECK(vote IN ('a','b','tie','bad')), voted INTEGER
             );
             CREATE UNIQUE INDEX IF NOT EXISTS single_open ON battles((1)) WHERE vote IS NULL;",
        ).map_err(internal)?;
        Ok(Arena { conn: Mutex::new(conn), roster, answer, running: AtomicBool::new(false) })
    }
    fn db(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|e| e.into_inner())
    }
    fn pending(conn: &Connection) -> Option<Value> {
        conn.query_row(&format!("SELECT {COLUMNS} FROM battles WHERE vote IS NULL"), [], unpack).ok()
    }
    fn voted(conn: &Connection) -> Vec<Value> {
        let Ok(mut stmt) = conn.prepare(&format!("SELECT {COLUMNS} FROM battles WHERE vote IS NOT NULL ORDER BY rowid")) else { return vec![] };
        stmt.query_map([], unpack).map(|rows| rows.filter_map(Result::ok).collect()).unwrap_or_default()
    }

    pub fn state(&self) -> Value {
        let conn = self.db();
        let rows = Self::voted(&conn);
        let history: Vec<Value> = rows.iter().rev().take(100).map(|r| obj(vec![
            ("id", r["id"].clone()),
            ("prompt", json!(js_prefix(r["prompt"].as_str().unwrap_or_default(), 135))),
            ("source", r["source"].clone()), ("category", r["category"].clone()),
            ("vote", r["vote"].clone()), ("voted", r["voted"].clone()),
            ("a", r["a"]["id"].clone()), ("b", r["b"]["id"].clone()),
        ])).collect();
        obj(vec![
            ("models", Value::Array(self.roster.models.iter().map(|m| json!({"id": m.id, "provider": m.provider, "model": m.model, "external": m.external})).collect())),
            ("setup", Value::Array(self.roster.setup.clone())),
            ("pending", Self::pending(&conn).map_or(Value::Null, |p| blind(&p))),
            ("running", json!(self.running.load(Ordering::SeqCst))),
            ("count", json!(rows.len())),
            ("ranking", Value::Array(standings(&rows))),
            ("history", Value::Array(history)),
        ])
    }
    pub fn export(&self) -> String {
        Self::voted(&self.db()).iter().map(|r| format!("{r}\n")).collect()
    }
    pub fn detail(&self, id: &str) -> Res<Value> {
        let row = self.db().query_row(&format!("SELECT {COLUMNS} FROM battles WHERE id=?1 AND vote IS NOT NULL"), [id], unpack).ok();
        row.ok_or_else(|| Fail::Input("완료한 대결만 조회할 수 있습니다.".into()))
    }
    pub fn vote(&self, body: &Value) -> Res<Value> {
        let vote = body.get("vote").and_then(Value::as_str);
        let id = body.get("id").and_then(Value::as_str);
        check(vote.is_some_and(|v| ["a", "b", "tie", "bad"].contains(&v)) && id.is_some())?;
        let conn = self.db();
        let row = conn.query_row(
            &format!("UPDATE battles SET vote=?1,voted=?2 WHERE id=?3 AND vote IS NULL RETURNING {COLUMNS}"),
            params![vote.unwrap(), now_ms(), id.unwrap()], unpack,
        ).ok();
        row.ok_or_else(|| Fail::Input("이미 투표했거나 종료된 대결입니다.".into()))
    }
    pub fn discard(&self, id: Option<&Value>) -> Res<()> {
        let n = match id.and_then(Value::as_str) {
            Some(id) => self.db().execute("DELETE FROM battles WHERE id=?1 AND vote IS NULL", [id]).map_err(internal)?,
            None => 0,
        };
        check_msg(n == 1, "대결 상태가 바뀌었습니다.")
    }

    pub async fn battle(&self, body: &Value, cancel: CancellationToken) -> Res<Value> {
        let (prompt, category, source) = {
            let conn = self.db();
            check_msg(!self.running.load(Ordering::SeqCst) && Self::pending(&conn).is_none(), "진행 중인 대결을 먼저 마쳐 주세요.")?;
            let prompt = content(body.get("prompt"), 4000)?;
            let category_in = body.get("category").filter(|v| js_truthy(Some(v)));
            let category = match category_in { Some(v) => content(Some(v), 24)?, None => "자유".to_owned() };
            let source = if body.get("source").and_then(Value::as_str) == Some("manual") { "manual" } else { "api" };
            self.running.store(true, Ordering::SeqCst);
            (prompt, category, source)
        };
        let _running = Running(&self.running);
        let mut pair: Vec<Value> = if source == "manual" {
            let answers = body.get("answers").and_then(Value::as_array);
            check(answers.is_some_and(|a| a.len() == 2))?;
            let pair = answers.unwrap().iter().map(|o| Ok(json!({"id": content(o.get("id"), 160)?, "text": content(o.get("text"), 30000)?, "ms": null, "limited": false}))).collect::<Res<Vec<_>>>()?;
            check_msg(pair[0]["id"] != pair[1]["id"], "두 모델의 이름을 구분해 주세요.")?;
            pair
        } else {
            let pool_ids = body.get("pool").and_then(Value::as_array);
            let unique = pool_ids.is_some_and(|p| p.len() >= 2 && p.iter().enumerate().all(|(i, v)| !p[..i].contains(v)));
            check_msg(unique, "서로 다른 모델을 두 개 이상 선택하세요.")?;
            let mut pool: Vec<Model> = Vec::new();
            for id in pool_ids.unwrap() {
                if let Some(m) = self.roster.find(id) { pool.push(m.clone()) }
            }
            check_msg(pool.len() == pool_ids.unwrap().len(), "알 수 없는 모델이 포함되어 있습니다.")?;
            check_msg(!pool.iter().any(|m| m.external) || body.get("allowExternal") == Some(&Value::Bool(true)), "추가 공급자 전송에 동의해 주세요.")?;
            let (first, second) = {
                let mut rng = rand::rng();
                let first = pool.remove(rng.random_range(0..pool.len()));
                (first, pool[rng.random_range(0..pool.len())].clone())
            };
            // Both providers answer in parallel; the first failure cancels its peer.
            let token = cancel.child_token();
            let spawn = |m: Model| {
                let f = self.answer.clone();
                let (p, t) = (prompt.clone(), token.clone());
                tokio::spawn(async move { f(m, p, t).await })
            };
            let (h1, h2) = (spawn(first), spawn(second));
            let both = async {
                let flat = |h: tokio::task::JoinHandle<Result<Completion, String>>| async move { h.await.map_err(|e| e.to_string())? };
                tokio::try_join!(flat(h1), flat(h2))
            };
            let outcome = tokio::time::timeout(Duration::from_secs(105), both).await;
            let (a, b) = match outcome {
                Ok(Ok(pair)) => pair,
                other => {
                    token.cancel();
                    let message = match other { Ok(Err(e)) => e, _ => "The operation timed out.".into() };
                    let reason = if regex::Regex::new(r"^HTTP [0-9]{3}$").unwrap().is_match(&message) { format!(" ({message})") } else { String::new() };
                    return Err(Fail::Input(format!("두 답변을 모두 받지 못했습니다{reason}. 모델 연결과 사용 한도를 확인해 주세요. 결과는 저장하지 않았습니다.")));
                }
            };
            vec![a.to_value(), b.to_value()]
        };
        if cancel.is_cancelled() {
            return Err(Fail::Internal("aborted".into()));
        }
        if rand::rng().random_range(0..2) == 1 {
            pair.reverse();
        }
        let id = uuid::Uuid::new_v4().to_string();
        let conn = self.db();
        conn.execute(
            "INSERT INTO battles(id,prompt,category,source,a,b,created) VALUES(?1,?2,?3,?4,?5,?6,?7)",
            params![id, prompt, category, source, pair[0].to_string(), pair[1].to_string(), now_ms()],
        ).map_err(internal)?;
        Ok(Self::pending(&conn).map_or(Value::Null, |p| blind(&p)))
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub fn roster() -> Arc<Roster> {
        let model = |id: &str, external| Model { id: id.into(), provider: "Test".into(), model: id.into(), url: String::new(), key: Some("private".into()), external };
        Arc::new(Roster { models: vec![model("m1", false), model("m2", false), model("m3", true)], setup: vec![] })
    }
    pub fn echo() -> AnswerFn {
        Arc::new(|m, prompt, _| Box::pin(async move { Ok(Completion { id: m.id, text: prompt, ms: 300, limited: false }) }))
    }
    fn make(answer: AnswerFn) -> Arena {
        Arena::open(":memory:", roster(), answer).unwrap()
    }
    fn body() -> Value {
        json!({"prompt": "same prompt", "pool": ["m1", "m2"]})
    }
    fn input_err<T: std::fmt::Debug>(r: Res<T>) {
        assert!(matches!(r, Err(Fail::Input(_))), "{r:?}");
    }

    #[tokio::test]
    async fn no_identity_order_latency_or_secret_before_vote_including_export_and_history() {
        let a = make(echo());
        let r = a.battle(&body(), CancellationToken::new()).await.unwrap();
        assert_eq!(r["a"], json!({"text": "same prompt", "limited": false}));
        assert_eq!(r["b"], r["a"]);
        assert_eq!(a.state()["pending"], r);
        assert_eq!(a.state()["history"], json!([]));
        assert!(!a.state().to_string().contains("private"));
        assert_eq!(a.export(), "");
        let id = r["id"].as_str().unwrap();
        input_err(a.detail(id));
        input_err(a.battle(&body(), CancellationToken::new()).await);
        input_err(a.vote(&json!({"id": id, "vote": "maybe"})));
        let result = a.vote(&json!({"id": id, "vote": "a"})).unwrap();
        assert_ne!(result["a"]["id"], result["b"]["id"]);
        assert_eq!(result["a"]["ms"], 300);
        assert_eq!(a.state()["ranking"][0]["id"], result["a"]["id"]);
        let ratings: Vec<_> = a.state()["ranking"].as_array().unwrap().iter().map(|r| r["rating"].clone()).collect();
        assert_eq!(ratings, [json!(1016), json!(984)]);
        input_err(a.vote(&json!({"id": id, "vote": "b"})));
        assert_eq!(serde_json::from_str::<Value>(a.export().trim()).unwrap(), a.detail(id).unwrap());
    }

    #[tokio::test]
    async fn a_failed_provider_cancels_its_peer_and_never_creates_a_ballot() {
        let cancelled = Arc::new(AtomicBool::new(false));
        let flag = cancelled.clone();
        let a = make(Arc::new(move |m, _, token| {
            let flag = flag.clone();
            Box::pin(async move {
                if m.id == "m1" {
                    return Err("sensitive".to_owned());
                }
                token.cancelled().await;
                flag.store(true, Ordering::SeqCst);
                Err("aborted".to_owned())
            })
        }));
        // Either order of selection ends with m1 failing; run until the failing model is picked.
        for _ in 0..40 {
            let r = a.battle(&body(), CancellationToken::new()).await;
            let Err(Fail::Input(msg)) = r else { panic!("{r:?}") };
            assert!(msg.contains("저장하지"));
            assert!(!msg.contains("sensitive"));
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert!(cancelled.load(Ordering::SeqCst));
        assert_eq!(a.state()["pending"], Value::Null);
        assert_eq!(a.state()["running"], false);
    }

    #[tokio::test]
    async fn pool_restrictions_consent_cancellation_parallel_calls() {
        let count = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let c = count.clone();
        let a = Arc::new(make(Arc::new(move |m, p, _| {
            let c = c.clone();
            Box::pin(async move {
                c.fetch_add(1, Ordering::SeqCst);
                tokio::time::sleep(Duration::from_millis(30)).await;
                Ok(Completion { id: m.id, text: p, ms: 1, limited: false })
            })
        })));
        for pool in [json!(["m1"]), json!(["m1", "m1"]), json!(["m1", "no"]), json!(["m1", "m3"])] {
            input_err(a.battle(&json!({"prompt": "same prompt", "pool": pool}), CancellationToken::new()).await);
        }
        assert_eq!(count.load(Ordering::SeqCst), 0);
        let first = {
            let a = a.clone();
            tokio::spawn(async move { a.battle(&json!({"prompt": "same prompt", "pool": ["m1", "m3"], "allowExternal": true}), CancellationToken::new()).await })
        };
        tokio::time::sleep(Duration::from_millis(10)).await;
        input_err(a.battle(&body(), CancellationToken::new()).await);
        let r = first.await.unwrap().unwrap();
        assert_eq!(count.load(Ordering::SeqCst), 2);
        a.discard(Some(&r["id"])).unwrap();
        assert_eq!(a.state()["pending"], Value::Null);
        assert_eq!(a.export(), "");
    }

    #[tokio::test]
    async fn pending_and_completed_votes_survive_reopening_the_same_database() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.sqlite");
        let open = || Arena::open(path.to_str().unwrap(), roster(), echo()).unwrap();
        let first = open();
        let r = first.battle(&body(), CancellationToken::new()).await.unwrap();
        drop(first);
        let second = open();
        assert_eq!(second.state()["pending"], r);
        second.vote(&json!({"id": r["id"], "vote": "tie"})).unwrap();
        drop(second);
        let ties: Vec<_> = open().state()["ranking"].as_array().unwrap().iter().map(|x| x["ties"].clone()).collect();
        assert_eq!(ties, [json!(1), json!(1)]);
    }

    #[tokio::test]
    async fn imported_replies_never_influence_api_scores() {
        let a = make(echo());
        let r = a.battle(&json!({"prompt": "x", "source": "manual", "answers": [{"id": "m1", "text": "a"}, {"id": "m2", "text": "b"}]}), CancellationToken::new()).await.unwrap();
        a.vote(&json!({"id": r["id"], "vote": "a"})).unwrap();
        assert_eq!(a.state()["history"][0]["source"], "manual");
        assert_eq!(a.state()["ranking"], json!([]));
    }

    #[test]
    fn both_rejected_changes_counts_only() {
        let row = |vote: &str| json!({"source": "api", "a": {"id": "a"}, "b": {"id": "b"}, "vote": vote});
        let s = standings(&[row("b"), row("bad")]);
        let got: Vec<_> = s.iter().map(|x| (x["id"].as_str().unwrap().to_owned(), x["rating"].as_i64().unwrap(), x["rejects"].as_i64().unwrap())).collect();
        assert_eq!(got, [("b".to_owned(), 1016, 1), ("a".to_owned(), 984, 1)]);
    }

    #[tokio::test]
    async fn invalid_input_uses_the_legacy_messages() {
        let a = make(echo());
        let msg = |r: Res<Value>| match r { Err(Fail::Input(m)) => m, other => panic!("{other:?}") };
        assert_eq!(msg(a.battle(&json!({"prompt": "  "}), CancellationToken::new()).await), "입력 길이와 빈 항목을 확인하세요.");
        assert_eq!(msg(a.battle(&json!({"prompt": "x", "pool": ["m1", "m1"]}), CancellationToken::new()).await), "서로 다른 모델을 두 개 이상 선택하세요.");
        assert_eq!(msg(a.battle(&json!({"prompt": "x", "pool": ["m1", "zz"]}), CancellationToken::new()).await), "알 수 없는 모델이 포함되어 있습니다.");
        assert_eq!(msg(a.battle(&json!({"prompt": "x", "pool": ["m1", "m3"]}), CancellationToken::new()).await), "추가 공급자 전송에 동의해 주세요.");
        assert_eq!(msg(a.battle(&json!({"prompt": "x", "source": "manual", "answers": [{"id": "s", "text": "a"}, {"id": "s", "text": "b"}]}), CancellationToken::new()).await), "두 모델의 이름을 구분해 주세요.");
        assert_eq!(msg(a.discard(Some(&json!("nope"))).map(|_| Value::Null)), "대결 상태가 바뀌었습니다.");
        assert_eq!(a.state()["running"], false);
    }
}
