use anyhow::{Context, Result, anyhow, bail, ensure};
use axum::{
    Json, Router,
    extract::{Request, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value as V, json};
use sha2::{Digest, Sha256};
use std::{
    env, fs,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::{
    process::Command,
    time::{sleep, timeout},
};
mod agent;
mod fleet;
mod flywheel;
mod jobs;
mod report;
mod rust_ci;
mod source;
mod trials;
mod worker;
const LOCAL: &str = "smol-local";
const EXTERNAL: &str = "DeepSeek-V4-Flash-Vision-Exp";
const SUITES: [&str; 6] = [
    "action-safety",
    "action-graph",
    "action-recovery",
    "booking-resume",
    "outcomes",
    "empty-response",
];
fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .to_owned()
}
fn home() -> PathBuf {
    env::var_os("HOME").expect("HOME").into()
}
fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}
fn s(v: &V) -> &str {
    v.as_str().unwrap_or_default()
}
fn n(v: &V) -> i64 {
    v.as_i64().unwrap_or_default()
}
fn arr(v: &V) -> &[V] {
    v.as_array().map_or(&[], Vec::as_slice)
}
fn count(v: &V) -> bool {
    v.as_u64().is_some_and(|i| i <= 9007199254740991)
}
fn has(v: &V, item: &str) -> bool {
    arr(v).iter().any(|x| x == item)
}
fn uuid() -> String {
    uuid::Uuid::new_v4().to_string()
}
fn valid_id(id: &str) -> bool {
    uuid::Uuid::parse_str(id).is_ok_and(|u| u.to_string() == id)
}
fn create(path: &Path, buf: &[u8]) -> Result<()> {
    use std::io::Write;
    fs::File::create_new(path)?.write_all(buf)?;
    Ok(())
}
fn port(key: &str, default: u16) -> Result<u16> {
    let p = env::var(key).map_or(Ok(default), |x| x.parse::<u16>())?;
    ensure!(p >= 1024, "invalid port");
    Ok(p)
}
fn origin(port: u16) -> String {
    format!("http://127.0.0.1:{port}")
}
fn codex() -> Option<PathBuf> {
    use std::os::unix::fs::PermissionsExt;
    env::split_paths(&env::var_os("PATH")?)
        .map(|p| p.join("codex"))
        .find(|p| {
            p.metadata()
                .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        })
}
#[derive(Default)]
struct Live {
    online: bool,
    diagnostics: V,
    recheck: V,
}
struct App {
    db: Mutex<Connection>,
    dir: PathBuf,
    client: reqwest::Client,
    port: u16,
    reef: u16,
    remora: u16,
    arena: u16,
    coral: u16,
    auto: bool,
    recover: bool,
    busy: AtomicBool,
    live: Mutex<Live>,
    refreshing: tokio::sync::Mutex<()>,
}
impl App {
    fn db(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.db.lock().unwrap()
    }
    fn load(db: &Connection, id: &str) -> Result<V> {
        let data: Option<String> = db
            .query_row("SELECT data FROM state WHERE id=?", [id], |r| r.get(0))
            .optional()?;
        Ok(serde_json::from_str(data.as_deref().unwrap_or("null"))?)
    }
    fn runs(&self) -> Result<Vec<V>> {
        let db = self.db();
        let mut stmt = db.prepare(
            "SELECT data FROM state WHERE id!='reef' ORDER BY json_extract(data,'$.at') DESC",
        )?;
        stmt.query_map([], |r| r.get::<_, String>(0))?
            .map(|r| Ok(serde_json::from_str(&r?)?))
            .collect()
    }
    fn save(&self, v: &V) -> Result<()> {
        self.db().execute(
            "INSERT OR REPLACE INTO state VALUES (?,?)",
            params![s(&v["id"]), v.to_string()],
        )?;
        Ok(())
    }
    fn fleet(&self) -> Result<V> {
        let row: Option<String> = self
            .db()
            .query_row("SELECT data FROM fleet WHERE id=1", [], |r| r.get(0))
            .optional()?;
        Ok(serde_json::from_str(row.as_deref().unwrap_or(
            r#"{"at":0,"services":[],"incidents":[],"revisions":[]}"#,
        ))?)
    }
    fn view(&self) -> Result<V> {
        let report = Self::load(&self.db(), "reef")?;
        let mut fleet = self.fleet()?;
        fleet["auto"] = json!(self.auto);
        fleet["projects"] = json!(
            source::PROJECTS
                .map(|(key, name, _, types)| json!({"key":key,"name":name,"types":types}))
        );
        let mut counts = json!({});
        for issue in arr(&report["issues"]) {
            counts[s(&issue["key"])] = json!(trials::cases(issue).len())
        }
        let mut runs = self.runs()?;
        for r in &mut runs {
            let map = r.as_object_mut().context("run")?;
            map.remove("candidate");
            let changed = map.remove("patch").is_some_and(|p| !s(&p).is_empty());
            map.insert("changed".into(), json!(changed));
        }
        let mut history = vec![];
        {
            let db = self.db();
            let mut st=db.prepare("SELECT service,incident,at,result,checked FROM recoveries ORDER BY at DESC LIMIT 20")?;
            for row in st.query_map([],|r|Ok(json!({"service":r.get::<_,String>(0)?,"incident":r.get::<_,i64>(1)?,"at":r.get::<_,i64>(2)?,"result":r.get::<_,String>(3)?,"checked":r.get::<_,Option<i64>>(4)?})))?{history.push(row?)}
        }
        let live = self.live.lock().unwrap();
        Ok(
            json!({"report":report,"fleet":fleet,"recovery":{"enabled":self.recover,"history":history},"diagnostics":live.diagnostics,"recheck":live.recheck,"online":live.online,"busy":self.busy.load(Ordering::Acquire),"reef":origin(self.reef),"suites":SUITES,"codex":codex().is_some(),"loop":{"coral":self.coral,"arena":self.arena,"models":{"local":flywheel::local_model(),"external":flywheel::external_model()},"counts":counts},"runs":runs}),
        )
    }
}
fn error(status: u16, msg: &str) -> Response {
    (
        StatusCode::from_u16(status).unwrap(),
        Json(json!({"error":msg})),
    )
        .into_response()
}
fn reply(v: V) -> Response {
    Json(v).into_response()
}
fn h<'a>(headers: &'a HeaderMap, key: &str) -> &'a str {
    headers
        .get(key)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
}
async fn route(a: Arc<App>, req: Request) -> Result<Response> {
    let host = format!("127.0.0.1:{}", a.port);
    let local = origin(a.port);
    let headers = req.headers();
    if h(headers, "host") != host
        || headers.contains_key("origin") && h(headers, "origin") != local
        || h(headers, "sec-fetch-site") == "cross-site"
            && h(headers, "sec-fetch-mode") != "navigate"
    {
        return Ok(error(403, "로컬 접근만 허용합니다."));
    }
    let path = req.uri().path().to_owned();
    if req.method() == "GET" {
        match path.as_str() {
            "/" | "/app.js" | "/style.css" | "/tide.svg" | "/icons.js" | "/fleet.js" => {
                let file = if path == "/" {
                    "index.html"
                } else {
                    &path[1..]
                };
                let mime = match file.split('.').next_back() {
                    Some("js") => "text/javascript",
                    Some("css") => "text/css",
                    Some("svg") => "image/svg+xml",
                    _ => "text/html; charset=utf-8",
                };
                return Ok((
                    [("content-type", mime)],
                    fs::read(root().join("tide/public").join(file))?,
                )
                    .into_response());
            }
            "/api/state" => return Ok(reply(a.view()?)),
            "/api/health" => {
                return Ok(reply(json!({"ok":true,"service":"tide","runtime":"rust"})));
            }
            _ => return a.run_view(&path),
        }
    }
    if req.method() != "POST"
        || h(headers, "origin") != local
        || h(headers, "x-tide") != "1"
        || h(headers, "content-type") != "application/json"
    {
        return Ok(error(403, "요청이 거절됐습니다."));
    }
    let Ok(bytes) = axum::body::to_bytes(req.into_body(), 4096).await else {
        return Ok(error(413, "요청 크기 초과"));
    };
    if path == "/api/sync" {
        a.refresh().await?;
        return Ok(if a.live.lock().unwrap().online {
            reply(json!({"ok":true}))
        } else {
            error(
                503,
                "Fin 평가를 동기화할 수 없습니다. 이전 기록을 유지합니다.",
            )
        });
    }
    let body: V = serde_json::from_slice(&bytes).unwrap_or_default();
    if !body.is_object() {
        return Ok(error(400, "요청을 확인하세요."));
    }
    match path.as_str() {
        "/api/checks" => {
            let key = s(&body["project"]);
            if key.is_empty() {
                return Ok(error(400, "검사할 프로젝트가 필요합니다."));
            }
            Ok(a.check(Some(key))?.map_or_else(
                || error(409, "다른 작업이 실행 중이거나 소스를 확인할 수 없습니다."),
                jobs::accepted,
            ))
        }
        "/api/runs" => a.start(body),
        "/api/flywheel" => {
            // Never accept arbitrary shell commands or host paths over HTTP.
            if !body["cmd"].is_null() || !body["predictions"].is_null() {
                return Ok(error(400, "임의 명령 또는 호스트 경로 지정은 허용되지 않습니다."));
            }
            let min_pass = body["minPass"].as_f64().unwrap_or(1.0);
            let timeout_secs = body["timeoutSecs"].as_u64().unwrap_or(30).clamp(5, 35);
            let bin = flywheel::default_arena_bin();
            let res = tokio::task::spawn_blocking(move || {
                flywheel::run_gate(&bin, None, None, min_pass, timeout_secs)
            })
            .await??;
            Ok(reply(res))
        }
        _ => a.decision(&path, &body),
    }
}
async fn handle(State(a): State<Arc<App>>, req: Request) -> Response {
    let mut res = match timeout(Duration::from_secs(45), route(a, req)).await {
        Ok(Ok(r)) => r,
        _ => error(
            500,
            "작업을 처리하지 못했습니다. 파일 및 서버 상태를 확인하세요.",
        ),
    };
    for (k, v) in [
        ("cache-control", "no-store"),
        ("x-content-type-options", "nosniff"),
        ("referrer-policy", "no-referrer"),
        (
            "content-security-policy",
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
        ),
    ] {
        res.headers_mut().insert(k, v.parse().unwrap());
    }
    res
}
fn database(dir: &Path) -> Result<Connection> {
    fs::create_dir_all(dir)?;
    let db = Connection::open(dir.join("tide.db"))?;
    db.execute_batch("PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS state(id TEXT PRIMARY KEY,data TEXT NOT NULL);CREATE TABLE IF NOT EXISTS fleet(id INTEGER PRIMARY KEY,data TEXT NOT NULL);CREATE TABLE IF NOT EXISTS recoveries(service TEXT,incident INTEGER,at INTEGER,result TEXT,checked INTEGER,PRIMARY KEY(service,incident));")?;
    Ok(db)
}
#[tokio::main(worker_threads = 4)]
async fn main() -> Result<()> {
    unsafe {
        libc::umask(0o077);
    }
    let dir = env::var_os("TIDE_DATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| home().join(".local/state/tide"));
    let listen = port("TIDE_PORT", 8342)?;
    let remora = port("TIDE_REMORA_PORT", 8343)?;
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", listen)).await?;
    fs::create_dir_all(&dir)?;
    let lock = fs::File::create(dir.join(".tide.lock"))?;
    lock.try_lock()?;
    let a = Arc::new(App {
        db: Mutex::new(database(&dir)?),
        dir,
        port: listen,
        reef: port("TIDE_REEF_PORT", 8340)?,
        arena: port("TIDE_ARENA_PORT", 8344)?,
        coral: port("TIDE_CORAL_PORT", 8345)?,
        remora,
        client: reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .timeout(Duration::from_secs(10))
            .build()?,
        auto: env::var("TIDE_AUTO_CHECK").as_deref() == Ok("1"),
        recover: remora == 8343 && env::var("TIDE_AUTO_RECOVER").as_deref() == Ok("1"),
        live: Mutex::default(),
        busy: AtomicBool::new(false),
        refreshing: tokio::sync::Mutex::new(()),
    });
    for mut r in a.runs()? {
        if r["status"] == "running" {
            r["status"] = json!("failed");
            r["summary"] = json!("서버 재시작으로 중단되었습니다. 자동으로 재실행하지 않습니다.");
            a.save(&r)?
        }
    }
    let app = a.clone();
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(60));
        loop {
            tick.tick().await;
            if app.refresh().await.is_err() {
                eprintln!("Tide 상태 점검 실패")
            }
        }
    });
    println!("Tide Rust {}", origin(listen));
    axum::serve(listener, Router::new().fallback(handle).with_state(a)).await?;
    Ok(())
}
