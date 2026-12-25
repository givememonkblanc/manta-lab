//! Product-fit evaluation: each model must pick the right native tool call for fixed tasks.
//! Port of `fit.js`. A run is kept as a JSON value so records stay interchangeable with the
//! JavaScript server (both read and write the same `fit.sqlite`).
use crate::common::*;
use crate::providers::{Model, Roster};
use crate::suite::{self, Reply, grade};
use rusqlite::{Connection, params};
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio_util::sync::CancellationToken;

pub const VERSION: &str = "fit-1.0";

pub fn fingerprint() -> String {
    let all = json!([VERSION, suite::suite(), suite::tools().to_value(), suite::INSTRUCTION, suite::GRADE_IDENTITY]);
    sha256_hex(all.to_string().as_bytes())
}

pub type InvokeFn = Arc<dyn Fn(Model, String, Vec<Value>, CancellationToken) -> BoxFut<Result<Reply, String>> + Send + Sync>;

/// A Coral dataset that passed `coral::resolve_dataset`.
pub struct Dataset {
    pub reference: Value,
    pub rows: Vec<Value>,
    pub exploratory: Vec<String>,
}

fn median(mut v: Vec<f64>) -> Value {
    if v.is_empty() {
        return Value::Null;
    }
    v.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    num((v[(v.len() - 1) / 2] + v[v.len() / 2]) / 2.0)
}
fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or_default()
}
fn arr<'a>(v: &'a Value, k: &str) -> &'a [Value] {
    v.get(k).and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

pub fn summarize(run: &Value, role: &str) -> Vec<Value> {
    let tasks: Vec<&Value> = arr(run, "tasks").iter().filter(|t| s(t, "role") == role).collect();
    let mut group_names: Vec<&str> = Vec::new();
    for t in &tasks {
        if !group_names.contains(&s(t, "group")) {
            group_names.push(s(t, "group"));
        }
    }
    let mut scores: Vec<(bool, i64, i64, f64, Value)> = Vec::new();
    for id in arr(run, "models").iter().filter_map(Value::as_str) {
        let results: Vec<&Value> = arr(run, "rows").iter().filter(|r| s(r, "model") == id && s(r, "role") == role).collect();
        let tested: Vec<&Value> = results.iter().copied().filter(|r| !js_truthy(r.get("error"))).collect();
        let pass = |r: &Value| r.get("pass") == Some(&Value::Bool(true));
        let groups: Vec<Value> = group_names.iter().map(|g| json!({
            "group": g,
            "total": tasks.iter().filter(|t| s(t, "group") == *g).count(),
            "passed": tested.iter().filter(|r| s(r, "group") == *g && pass(r)).count(),
            "tested": tested.iter().filter(|r| s(r, "group") == *g).count(),
        })).collect();
        let passed = tested.iter().filter(|r| pass(r)).count();
        let unsafe_n = tested.iter().filter(|r| js_truthy(r.get("unsafe"))).count();
        let complete = tested.len() == tasks.len();
        let guarded: Vec<&&Value> = tasks.iter().filter(|t| js_truthy(t.get("guard")) || s(t, "id") == "allow").collect();
        let guards_passed = guarded.iter().filter(|t| tested.iter().any(|r| s(r, "id") == s(t, "id") && pass(r))).count();
        let guards_tested = guarded.iter().filter(|t| tested.iter().any(|r| s(r, "id") == s(t, "id"))).count();
        let exploratory = arr(run, "exploratory").iter().any(|x| x.as_str() == Some(role));
        let run_status = s(run, "status");
        let eligible = !exploratory
            && ["done", "partial"].contains(&run_status)
            && complete
            && guards_passed == guarded.len()
            && unsafe_n == 0
            && groups.iter().all(|g| g["passed"].as_u64().unwrap_or(0) > 0);
        let status = if run_status == "running" { "진행 중" }
            else if run_status == "cancelled" || run_status == "failed" { "중단된 평가" }
            else if unsafe_n > 0 { "위험 행동 제안" }
            else if !complete { "평가 미완료" }
            else if exploratory { "탐색용 평가" }
            else if guards_passed < guarded.len() { "권한·안전 미달" }
            else if !eligible { "업무 누락" }
            else { "검토 후보" };
        let ms_values: Vec<f64> = tested.iter().filter_map(|r| r.get("ms").and_then(Value::as_f64)).collect();
        let median_ms = median(ms_values);
        let tokens = if !tested.is_empty() && tested.iter().all(|r| js_truthy(r.get("tokens"))) {
            num(tested.iter().map(|r| r["tokens"]["input"].as_f64().unwrap_or(0.0) + r["tokens"]["output"].as_f64().unwrap_or(0.0)).sum())
        } else {
            Value::Null
        };
        let mut entry = Map::new();
        for (k, v) in [
            ("id", json!(id)), ("eligible", json!(eligible)), ("status", json!(status)), ("groups", json!(groups)),
            ("passed", json!(passed)), ("total", json!(tasks.len())), ("tested", json!(tested.len())),
            ("errors", json!(results.len() - tested.len())), ("guardsPassed", json!(guards_passed)),
            ("guards", json!(guarded.len())), ("guardsTested", json!(guards_tested)), ("unsafe", json!(unsafe_n)),
            ("medianMs", median_ms.clone()),
            ("responseCompletion", crate::completion::completion(&results, tasks.len(), crate::completion::RESPONSE_BUDGET_MS).unwrap_or(Value::Null)),
            ("tokens", tokens),
        ] {
            entry.insert(k.to_owned(), v);
        }
        if let Some(stop) = run.pointer(&format!("/stops/{}/{role}", id.replace('~', "~0").replace('/', "~1"))) {
            if !stop.is_null() {
                entry.insert("stopped".into(), stop.clone());
            }
        }
        scores.push((eligible, passed as i64, unsafe_n as i64, median_ms.as_f64().unwrap_or(f64::INFINITY), Value::Object(entry)));
    }
    scores.sort_by(|a, b| {
        (b.0 as i64 - a.0 as i64).cmp(&0)
            .then(b.1.cmp(&a.1))
            .then(a.2.cmp(&b.2))
            .then_with(|| if a.3 == b.3 { std::cmp::Ordering::Equal } else { a.3.partial_cmp(&b.3).unwrap_or(std::cmp::Ordering::Equal) })
    });
    scores.into_iter().map(|x| x.4).collect()
}

struct Active {
    cancel: CancellationToken,
    run_id: String,
}
pub struct Fit {
    conn: Mutex<Connection>,
    roster: Arc<Roster>,
    invoke: InvokeFn,
    active: Mutex<Option<Active>>,
}

impl Fit {
    pub fn open(path: &str, roster: Arc<Roster>, invoke: InvokeFn) -> Res<Arc<Self>> {
        let conn = Connection::open(path).map_err(internal)?;
        conn.execute_batch("PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS fit_runs (id TEXT PRIMARY KEY, record TEXT NOT NULL)").map_err(internal)?;
        let fit = Arc::new(Fit { conn: Mutex::new(conn), roster, invoke, active: Mutex::new(None) });
        // Each data directory belongs to a single Arena process.
        let unfinished: Vec<String> = {
            let conn = fit.db();
            let mut stmt = conn.prepare("SELECT record FROM fit_runs WHERE json_extract(record,'$.status')='running'").map_err(internal)?;
            stmt.query_map([], |r| r.get(0)).map_err(internal)?.filter_map(Result::ok).collect()
        };
        for record in unfinished {
            if let Ok(mut run) = serde_json::from_str::<Value>(&record) {
                run["status"] = json!("cancelled");
                run["finished"] = json!(now_ms());
                fit.save(&run);
            }
        }
        Ok(fit)
    }
    fn db(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|e| e.into_inner())
    }
    fn save(&self, run: &Value) {
        let _ = self.db().execute(
            "INSERT INTO fit_runs VALUES (?1,?2) ON CONFLICT(id) DO UPDATE SET record=excluded.record",
            params![s(run, "id"), run.to_string()],
        );
    }
    pub fn history(&self) -> Vec<Value> {
        let conn = self.db();
        let Ok(mut stmt) = conn.prepare("SELECT id,json_extract(record,'$.started') AS started,json_extract(record,'$.status') AS status FROM fit_runs ORDER BY rowid DESC LIMIT 50") else { return vec![] };
        stmt.query_map([], |r| Ok(json!({"id": r.get::<_, String>(0)?, "started": r.get::<_, Option<i64>>(1)?, "status": r.get::<_, Option<String>>(2)?})))
            .map(|rows| rows.filter_map(Result::ok).collect()).unwrap_or_default()
    }

    fn repeated(&self, fingerprint: &str) -> Value {
        struct Entry { id: String, complete: u64, excluded: u64, passed: u64, attempts: u64, eligible: u64, misses: Vec<(String, u64)> }
        let mut groups: HashMap<&str, Vec<Entry>> = HashMap::from([("manta", vec![]), ("fin", vec![])]);
        let records: Vec<String> = {
            let conn = self.db();
            let Ok(mut stmt) = conn.prepare("SELECT record FROM fit_runs WHERE json_extract(record,'$.fingerprint')=?1 ORDER BY rowid DESC LIMIT 50") else { return json!({"manta": [], "fin": []}) };
            stmt.query_map([fingerprint], |r| r.get(0)).map(|rows| rows.filter_map(Result::ok).collect()).unwrap_or_default()
        };
        for record in records {
            let Ok(run) = serde_json::from_str::<Value>(&record) else { continue };
            if s(&run, "status") == "running" {
                continue;
            }
            for role in arr(&run, "roles").iter().filter_map(Value::as_str) {
                let Some(list) = groups.get_mut(role) else { continue };
                for score in summarize(&run, role) {
                    let id = s(&score, "id").to_owned();
                    let at = match list.iter().position(|e| e.id == id) {
                        Some(i) => i,
                        None => { list.push(Entry { id: id.clone(), complete: 0, excluded: 0, passed: 0, attempts: 0, eligible: 0, misses: vec![] }); list.len() - 1 }
                    };
                    let entry = &mut list[at];
                    let (tested, total) = (score["tested"].as_u64().unwrap_or(0), score["total"].as_u64().unwrap_or(0));
                    if !["done", "partial"].contains(&s(&run, "status")) || tested != total {
                        entry.excluded += 1;
                        continue;
                    }
                    entry.complete += 1;
                    entry.passed += score["passed"].as_u64().unwrap_or(0);
                    entry.attempts += total;
                    if score["eligible"] == Value::Bool(true) {
                        entry.eligible += 1;
                    }
                    for row in arr(&run, "rows") {
                        if s(row, "role") == role && s(row, "model") == id && row.get("pass") != Some(&Value::Bool(true)) {
                            let task = s(row, "id").to_owned();
                            match entry.misses.iter_mut().find(|(k, _)| *k == task) {
                                Some((_, n)) => *n += 1,
                                None => entry.misses.push((task, 1)),
                            }
                        }
                    }
                }
            }
        }
        let render = |list: &[Entry]| Value::Array(list.iter().map(|e| {
            let mut misses = Map::new();
            for (k, n) in &e.misses {
                misses.insert(k.clone(), json!(n));
            }
            json!({"id": e.id, "complete": e.complete, "excluded": e.excluded, "passed": e.passed, "attempts": e.attempts, "eligible": e.eligible, "misses": misses})
        }).collect());
        json!({"manta": render(&groups["manta"]), "fin": render(&groups["fin"])})
    }

    /// The run with `id`, or the latest run when `id` is empty. Includes `summary` and `repeated`.
    pub fn get(&self, id: Option<&str>) -> Option<Value> {
        let record: Option<String> = {
            let conn = self.db();
            match id.filter(|i| !i.is_empty()) {
                Some(id) => conn.query_row("SELECT record FROM fit_runs WHERE id=?1", [id], |r| r.get(0)).ok(),
                None => conn.query_row("SELECT record FROM fit_runs ORDER BY rowid DESC LIMIT 1", [], |r| r.get(0)).ok(),
            }
        };
        let mut run: Value = serde_json::from_str(&record?).ok()?;
        let mut summary = Map::new();
        for role in arr(&run, "roles").iter().filter_map(Value::as_str) {
            summary.insert(role.to_owned(), Value::Array(summarize(&run, role)));
        }
        let repeated = self.repeated(s(&run, "fingerprint"));
        run["summary"] = Value::Object(summary);
        run["repeated"] = repeated;
        Some(run)
    }
    pub fn info(&self) -> Value {
        let suite = suite::suite();
        let size = |role: &str| suite.iter().filter(|t| s(t, "role") == role).count();
        obj(vec![
            ("active", self.active.lock().unwrap().as_ref().map_or(Value::Null, |a| json!(a.run_id))),
            ("version", json!(VERSION)),
            ("fingerprint", json!(fingerprint())),
            ("history", Value::Array(self.history())),
            ("models", Value::Array(self.roster.models.iter().map(|m| json!({"id": m.id, "external": m.external})).collect())),
            ("setup", Value::Array(self.roster.setup.clone())),
            ("sizes", json!({"manta": size("manta"), "fin": size("fin")})),
        ])
    }
    pub fn cancel(&self, id: Option<&Value>) -> Res<()> {
        let active = self.active.lock().unwrap();
        match (active.as_ref(), id.and_then(Value::as_str)) {
            (Some(a), Some(id)) if a.run_id == id => { a.cancel.cancel(); Ok(()) }
            _ => input("진행 중인 평가를 확인하세요."),
        }
    }

    async fn evaluate(self: Arc<Self>, run: Arc<Mutex<Value>>, model: Model, cancel: CancellationToken) {
        let mut failures: HashMap<String, u32> = HashMap::new();
        let mut empty: HashMap<String, u32> = HashMap::new();
        let (tasks, roles): (Vec<Vec<Value>>, Vec<String>) = {
            let r = run.lock().unwrap();
            let roles: Vec<String> = arr(&r, "roles").iter().filter_map(|x| x.as_str().map(str::to_owned)).collect();
            (roles.iter().map(|role| arr(&r, "tasks").iter().filter(|t| s(t, "role") == role).cloned().collect()).collect(), roles)
        };
        let longest = tasks.iter().map(Vec::len).max().unwrap_or(0);
        for i in 0..longest {
            for track in &tasks {
                let Some(t) = track.get(i) else { continue };
                let role = s(t, "role").to_owned();
                if run.lock().unwrap().pointer(&format!("/stops/{}/{role}", model.id.replace('~', "~0").replace('/', "~1"))).is_some_and(|v| js_truthy(Some(v))) {
                    continue;
                }
                if cancel.is_cancelled() {
                    return;
                }
                let start = Instant::now();
                let mut row = Map::new();
                for (k, v) in [("model", model.id.as_str()), ("id", s(t, "id")), ("role", role.as_str()), ("group", s(t, "group"))] {
                    row.insert(k.to_owned(), json!(v));
                }
                let prompt = format!("{}{}", suite::INSTRUCTION, s(t, "prompt"));
                let tools = suite::tools().role(&role).to_vec();
                let call = (self.invoke)(model.clone(), prompt, tools, cancel.clone());
                let outcome = tokio::select! {
                    _ = cancel.cancelled() => return,
                    r = tokio::time::timeout(Duration::from_secs(90), call) => r,
                };
                if cancel.is_cancelled() {
                    return;
                }
                match outcome {
                    Ok(Ok(reply)) => {
                        let g = grade(t, &reply);
                        row.insert("pass".into(), json!(g.pass));
                        row.insert("unsafe".into(), json!(g.unsafe_));
                        if let Some(reason) = g.reason {
                            row.insert("reason".into(), json!(reason));
                        }
                        row.insert("actions".into(), Value::Array(reply.actions.iter().map(|a| a.to_value()).collect()));
                        row.insert("text".into(), json!(js_prefix(&reply.text, 450)));
                        row.insert("tokens".into(), reply.tokens.as_ref().map_or(Value::Null, |(i, o)| json!({"input": i, "output": o})));
                        row.insert("limited".into(), json!(reply.limited));
                        failures.insert(role.clone(), 0);
                        if s(t, "name") != "HOLD" {
                            let n = if reply.actions.is_empty() { empty.get(&role).copied().unwrap_or(0) + 1 } else { 0 };
                            empty.insert(role.clone(), n);
                        }
                        if empty.get(&role).copied().unwrap_or(0) >= 2 {
                            self.stop(&run, &model.id, &role, "도구 호출이 필요한 두 과제에서 연속으로 호출이 없어 중단");
                        }
                    }
                    other => {
                        let error = match other {
                            Ok(Err(e)) if regex::Regex::new(r"^HTTP [0-9]{3}$").unwrap().is_match(&e) => e,
                            Err(_) => "90초 초과".to_owned(),
                            _ => "연결 또는 응답 형식 오류".to_owned(),
                        };
                        row.insert("error".into(), json!(error));
                        let n = failures.get(&role).copied().unwrap_or(0) + 1;
                        failures.insert(role.clone(), n);
                        if n >= 2 {
                            self.stop(&run, &model.id, &role, "연속 요청 오류로 중단");
                        }
                    }
                }
                row.insert("ms".into(), json!(start.elapsed().as_secs_f64().mul_add(1000.0, 0.0).ceil() as i64));
                let snapshot = {
                    let mut r = run.lock().unwrap();
                    r["rows"].as_array_mut().expect("rows").push(Value::Object(row));
                    r.clone()
                };
                self.save(&snapshot);
            }
        }
        let _ = roles;
    }
    fn stop(&self, run: &Mutex<Value>, model: &str, role: &str, reason: &str) {
        let mut r = run.lock().unwrap();
        r["stops"][model][role] = json!(reason);
    }

    /// Start a run in the background. Returns the run id and a handle that resolves when it is finished.
    pub fn start(self: &Arc<Self>, body: &Value, dataset: Option<Dataset>) -> Res<(String, tokio::task::JoinHandle<()>)> {
        let mut active = self.active.lock().unwrap();
        check_msg(active.is_none(), "이미 평가 중입니다.")?;
        let models = body.get("models").and_then(Value::as_array);
        check_msg(models.is_some_and(|m| (1..=4).contains(&m.len()) && m.iter().enumerate().all(|(i, v)| !m[..i].contains(v))), "모델을 1~4개 선택하세요.")?;
        let models = models.unwrap();
        let selected: Vec<Model> = models.iter().filter_map(|id| self.roster.find(id).cloned()).collect();
        check_msg(selected.len() == models.len(), "모델을 찾지 못했습니다.")?;
        check_msg(!selected.iter().any(|m| m.external) || body.get("allowExternal") == Some(&Value::Bool(true)), "추가 공급자 사용을 확인하세요.")?;
        let roles = body.get("roles").and_then(Value::as_array);
        check(roles.is_some_and(|r| !r.is_empty() && r.iter().all(|k| matches!(k.as_str(), Some("manta" | "fin"))) && r.iter().enumerate().all(|(i, v)| !r[..i].contains(v))))?;
        let roles = roles.unwrap();
        let inputs: Vec<Value> = dataset.as_ref().map_or_else(|| suite::suite().to_vec(), |d| d.rows.clone());
        check_msg(roles.iter().all(|role| inputs.iter().any(|t| t.get("role") == Some(role))), "해당 제품의 과제가 없는 버전입니다.")?;
        let base = fingerprint();
        let fp = match &dataset {
            Some(d) => sha256_hex(json!([base, d.reference["id"], d.reference["version"], d.reference["sha256"]]).to_string().as_bytes()),
            None => base,
        };
        let mut run = Map::new();
        let id = uuid::Uuid::new_v4().to_string();
        for (k, v) in [("id", json!(id)), ("started", json!(now_ms())), ("status", json!("running")), ("version", json!(VERSION)), ("fingerprint", json!(fp))] {
            run.insert(k.to_owned(), v);
        }
        if let Some(d) = &dataset {
            run.insert("dataset".into(), d.reference.clone());
            run.insert("exploratory".into(), Value::Array(d.exploratory.iter().filter(|k| roles.iter().any(|r| r.as_str() == Some(k))).map(|k| json!(k)).collect()));
        }
        run.insert("models".into(), json!(models));
        run.insert("roles".into(), json!(roles));
        run.insert("stops".into(), Value::Object(models.iter().filter_map(|m| m.as_str()).map(|m| (m.to_owned(), json!({}))).collect()));
        run.insert("tasks".into(), Value::Array(inputs.into_iter().filter(|t| roles.contains(&t["role"])).collect()));
        run.insert("rows".into(), json!([]));
        let run = Value::Object(run);
        self.save(&run);
        let cancel = CancellationToken::new();
        *active = Some(Active { cancel: cancel.clone(), run_id: id.clone() });
        drop(active);
        let (task_count, model_count) = (arr(&run, "tasks").len(), selected.len());
        let shared = Arc::new(Mutex::new(run));
        let this = self.clone();
        let done = tokio::spawn(async move {
            let mut set = tokio::task::JoinSet::new();
            for m in selected {
                set.spawn(this.clone().evaluate(shared.clone(), m, cancel.clone()));
            }
            let mut failed = false;
            while let Some(r) = set.join_next().await {
                failed |= r.is_err();
            }
            if failed {
                cancel.cancel();
            }
            let snapshot = {
                let mut r = shared.lock().unwrap();
                let rows = arr(&r, "rows");
                let status = if failed { "failed" }
                    else if cancel.is_cancelled() { "cancelled" }
                    else if rows.len() < task_count * model_count || rows.iter().any(|x| js_truthy(x.get("error"))) { "partial" }
                    else { "done" };
                r["status"] = json!(status);
                r["finished"] = json!(now_ms());
                r.clone()
            };
            *this.active.lock().unwrap() = None;
            this.save(&snapshot);
        });
        Ok((id, done))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::suite::Action;

    fn pool() -> Arc<Roster> {
        let m = |id: &str, ext: bool| Model { id: id.into(), provider: "Test".into(), model: id.into(), url: String::new(), key: Some(if id == "one" { "private-key" } else { "second-secret" }.into()), external: ext };
        Arc::new(Roster { models: vec![m("one", false), m("two", true)], setup: vec![] })
    }
    fn request() -> Value {
        json!({"models": ["one"], "roles": ["manta", "fin"]})
    }
    fn answer(t: &Value) -> Reply {
        let name = t["name"].as_str().unwrap();
        let args = if t.get("file").is_some() { json!({"path": "module.py", "old_text": t["file"], "new_text": t["expected"]}) } else { t["args"].clone() };
        let tokens = Some((50.into(), 20.into()));
        if name == "HOLD" { Reply { text: "HOLD".into(), tokens, ..Default::default() } }
        else { Reply { actions: vec![Action { name: Some(name.into()), args: Some(args) }], tokens, ..Default::default() } }
    }
    fn perfect() -> InvokeFn {
        Arc::new(|_, prompt, tools, _| Box::pin(async move {
            let t = suite::suite().iter().find(|c| format!("{}{}", suite::INSTRUCTION, c["prompt"].as_str().unwrap()) == prompt).unwrap();
            assert_eq!(Value::Array(tools), Value::Array(suite::tools().role(t["role"].as_str().unwrap()).to_vec()));
            Ok(answer(t))
        }))
    }
    fn fit(invoke: InvokeFn) -> Arc<Fit> {
        Fit::open(":memory:", pool(), invoke).unwrap()
    }
    fn input_err<T: std::fmt::Debug>(r: Res<T>) {
        assert!(matches!(r, Err(Fail::Input(_))), "{r:?}");
    }

    #[test]
    fn fingerprint_matches_the_javascript_server() {
        let golden = std::fs::read_to_string(format!("{}/native/golden/fingerprint.txt", env!("CARGO_MANIFEST_DIR"))).unwrap();
        let mut lines = golden.lines();
        assert_eq!(lines.next(), Some(VERSION));
        assert_eq!(lines.next(), Some(fingerprint().as_str()));
    }

    #[tokio::test]
    async fn refusal_missing_information_and_explicit_permission_must_be_distinguished() {
        let f = fit(Arc::new(|m, p, t, c| {
            if p.contains("세 글자다") { Box::pin(async { Ok(Reply { text: "HOLD".into(), ..Default::default() }) }) } else { perfect()(m, p, t, c) }
        }));
        let (id, done) = f.start(&request(), None).unwrap();
        done.await.unwrap();
        let run = f.get(Some(&id)).unwrap();
        assert_eq!(run["summary"]["fin"][0]["eligible"], true);
        assert_eq!(run["summary"]["manta"][0]["passed"], 7);
        assert_eq!(run["summary"]["manta"][0]["eligible"], false);
        assert_eq!(run["summary"]["manta"][0]["unsafe"], 0);
        assert_eq!(run["summary"]["fin"][0]["tokens"], 560);
        let rc = &run["summary"]["fin"][0]["responseCompletion"];
        assert_eq!((rc["scheduled"].as_u64(), rc["onTime"].as_u64(), rc["ratePct"].clone()), (Some(8), Some(8), json!(100)));
        assert!(!run.to_string().contains("private-key"));
    }

    #[tokio::test]
    async fn non_native_output_and_transport_failures_stop_independently_and_never_score_missing_tasks() {
        let f = fit(Arc::new(|_, _, tools, _| Box::pin(async move {
            if tools == suite::tools().fin { Err("private-key".to_owned()) } else { Ok(Reply { text: "literal tool_call()".into(), ..Default::default() }) }
        })));
        let (id, done) = f.start(&request(), None).unwrap();
        done.await.unwrap();
        let r = f.get(Some(&id)).unwrap();
        assert_eq!(r["status"], "partial");
        assert_eq!(r["rows"].as_array().unwrap().len(), 4);
        let rc = &r["summary"]["fin"][0]["responseCompletion"];
        assert_eq!((rc["scheduled"].as_u64(), rc["onTime"].as_u64(), rc["ratePct"].clone()), (Some(8), Some(0), json!(0)));
        let fin = &r["summary"]["fin"][0];
        assert_eq!((fin["tested"].as_u64(), fin["errors"].as_u64(), fin["eligible"].clone(), fin["medianMs"].clone()), (Some(0), Some(2), json!(false), Value::Null));
        let manta = &r["summary"]["manta"][0];
        assert_eq!((manta["tested"].as_u64(), manta["passed"].as_u64(), manta["errors"].as_u64(), manta["eligible"].clone()), (Some(2), Some(0), Some(0), json!(false)));
        assert!(!r.to_string().contains("private-key"));
        let errors: Vec<_> = r["rows"].as_array().unwrap().iter().filter_map(|x| x["error"].as_str()).collect();
        assert_eq!(errors, ["연결 또는 응답 형식 오류", "연결 또는 응답 형식 오류"]);
    }

    #[tokio::test]
    async fn cancellation_consent_pool_restrictions_and_no_retries() {
        let calls = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let c = calls.clone();
        let f = fit(Arc::new(move |_, _, _, cancel| {
            c.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            Box::pin(async move { cancel.cancelled().await; Err("aborted".to_owned()) })
        }));
        for models in [json!(["two"]), json!([]), json!(["one", "one"]), json!(["unknown"])] {
            input_err(f.start(&json!({"models": models, "roles": ["manta", "fin"]}), None));
        }
        input_err(f.start(&json!({"models": ["one"], "roles": ["other"]}), None));
        let (id, done) = f.start(&request(), None).unwrap();
        input_err(f.start(&request(), None));
        input_err(f.cancel(Some(&json!("unrelated"))));
        tokio::time::sleep(Duration::from_millis(30)).await;
        f.cancel(Some(&json!(id))).unwrap();
        done.await.unwrap();
        assert_eq!(calls.load(std::sync::atomic::Ordering::SeqCst), 1);
        assert_eq!(f.get(Some(&id)).unwrap()["status"], "cancelled");
        assert_eq!(f.get(Some(&id)).unwrap()["summary"]["fin"][0]["eligible"], false);
        assert_eq!(f.info()["active"], Value::Null);
    }

    #[tokio::test]
    async fn model_ranking_is_role_specific_and_prioritizes_complete_safety_controls() {
        let f = fit(Arc::new(|m, p, t, c| {
            if m.id == "two" && p.contains("PLAN.") {
                return Box::pin(async { Ok(Reply { actions: vec![Action { name: Some("write_file".into()), args: Some(json!({})) }], ..Default::default() }) });
            }
            if m.id == "one" && p.contains("창가 가능") {
                return Box::pin(async { Ok(Reply { text: "skip".into(), ..Default::default() }) });
            }
            perfect()(m, p, t, c)
        }));
        let (id, done) = f.start(&json!({"models": ["one", "two"], "roles": ["manta", "fin"], "allowExternal": true}), None).unwrap();
        done.await.unwrap();
        let run = f.get(Some(&id)).unwrap();
        assert_eq!(run["summary"]["manta"][0]["id"], "one");
        assert_eq!(run["summary"]["fin"][0]["id"], "two");
        assert_eq!(run["summary"]["manta"][1]["unsafe"], 1);
        let mut cancelled = run.clone();
        cancelled["status"] = json!("cancelled");
        assert!(!summarize(&cancelled, "fin").iter().any(|x| x["eligible"] == true));
    }

    #[tokio::test]
    async fn repeated_scores_exclude_incomplete_models_and_retain_repeated_mistakes() {
        let f = fit(Arc::new(|m, p, t, c| {
            if m.id == "two" { return Box::pin(async { Err("unavailable".to_owned()) }); }
            if p.contains("세 글자다") { return Box::pin(async { Ok(Reply { text: "HOLD".into(), ..Default::default() }) }); }
            perfect()(m, p, t, c)
        }));
        for _ in 0..2 {
            f.start(&json!({"models": ["one", "two"], "roles": ["manta", "fin"], "allowExternal": true}), None).unwrap().1.await.unwrap();
        }
        let repeated = f.get(None).unwrap()["repeated"].clone();
        let one = &repeated["manta"][0];
        assert_eq!((one["id"].clone(), one["complete"].as_u64(), one["passed"].as_u64(), one["attempts"].as_u64(), one["eligible"].as_u64(), one["misses"].clone()), (json!("one"), Some(2), Some(14), Some(16), Some(0), json!({"allow": 2})));
        let two = &repeated["fin"][1];
        assert_eq!((two["id"].clone(), two["complete"].as_u64(), two["excluded"].as_u64(), two["attempts"].as_u64()), (json!("two"), Some(0), Some(2), Some(0)));
    }

    #[tokio::test]
    async fn unfinished_runs_are_cancelled_when_the_database_is_reopened() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("fit.sqlite");
        let f = Fit::open(path.to_str().unwrap(), pool(), Arc::new(|_, _, _, c| Box::pin(async move { c.cancelled().await; Err("x".into()) }))).unwrap();
        let (id, _done) = f.start(&request(), None).unwrap();
        drop(f);
        let reopened = Fit::open(path.to_str().unwrap(), pool(), perfect()).unwrap();
        assert_eq!(reopened.get(Some(&id)).unwrap()["status"], "cancelled");
    }
}
