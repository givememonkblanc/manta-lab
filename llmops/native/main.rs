use anyhow::{Context, Result, ensure};
use axum::{
    Json, Router,
    body::{Body, Bytes},
    extract::{DefaultBodyLimit, Request, State},
    http::{HeaderMap, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
};
use serde_json::{Value as V, json};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    io::{Read, Seek, SeekFrom},
    os::unix::fs::OpenOptionsExt,
    path::{Path, PathBuf},
    sync::{Arc, LazyLock},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use subtle::ConstantTimeEq;
mod audit;
mod fin;
mod gateway;
mod ingest;
mod rpc;
mod simulation;
mod store;
use store::Store;
const ROOT: &str = env!("CARGO_MANIFEST_DIR");
fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}
fn s(v: &V) -> &str {
    v.as_str().unwrap_or("")
}
fn n(v: &V) -> i64 {
    v.as_i64().unwrap_or(0)
}
fn arr(v: &V) -> &[V] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn has(v: &V, item: &str) -> bool {
    arr(v).iter().any(|x| x == item)
}
fn count(v: &V) -> bool {
    v.as_u64().is_some_and(|x| x <= 9007199254740991)
}
fn uuid(v: &V) -> bool {
    s(v).len() == 36 && uuid::Uuid::parse_str(s(v)).is_ok()
}
fn hex(v: &V, l: usize) -> bool {
    s(v).len() == l
        && s(v)
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}
fn valid_label(v: &V, l: usize) -> bool {
    let a = s(v);
    !a.is_empty()
        && a.len() <= l
        && a.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.:/-".contains(&b))
}
fn label(v: &V) -> V {
    if valid_label(v, 100) {
        v.clone()
    } else {
        json!("other")
    }
}
fn sha(b: &[u8]) -> String {
    format!("{:x}", Sha256::digest(b))
}
fn read_json(path: &Path) -> Result<V> {
    Ok(serde_json::from_slice(&fs::read(path)?)?)
}
fn safe_open(path: &Path) -> Result<fs::File> {
    let file = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)?;
    ensure!(file.metadata()?.is_file());
    Ok(file)
}
fn env(k: &str) -> Option<String> {
    static SETTINGS: LazyLock<HashMap<String, String>> = LazyLock::new(|| {
        fs::read_to_string(Path::new(ROOT).join(".env.local"))
            .unwrap_or_default()
            .lines()
            .filter_map(|line| {
                let (a, b) = line.trim().split_once('=')?;
                Some((
                    a.trim().to_owned(),
                    b.trim().trim_matches(['"', '\'']).to_string(),
                ))
            })
            .collect()
    });
    std::env::var(k)
        .ok()
        .or_else(|| SETTINGS.get(k).cloned())
        .filter(|v| !v.is_empty())
}
struct App {
    db: Arc<Store>,
    dir: PathBuf,
    runs: fin::Runs,
    token: Option<String>,
    endpoint: Option<String>,
    timeout: u64,
    client: reqwest::Client,
}
fn json(v: V) -> Response {
    Json(v).into_response()
}
fn status(k: u16) -> Response {
    StatusCode::from_u16(k).unwrap().into_response()
}
fn training(dir: &Path) -> Vec<V> {
    let mut output = vec![];
    let Ok(files) = fs::read_dir(dir) else {
        return output;
    };
    for item in files.flatten() {
        let name = item.file_name();
        let Some(id) = name.to_str().and_then(|x| x.strip_suffix(".jsonl")) else {
            continue;
        };
        if id.is_empty()
            || id.len() > 80
            || id.starts_with('.')
            || !id
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"_.-".contains(&c))
        {
            continue;
        }
        let Ok(mut file) = safe_open(&item.path()) else {
            continue;
        };
        let Ok(meta) = file.metadata() else { continue };
        let start = meta.len().saturating_sub(16384);
        let mut buf = vec![];
        if file.seek(SeekFrom::Start(start)).is_err()
            || file.take(16384).read_to_end(&mut buf).is_err()
        {
            continue;
        }
        let lines = buf
            .split(|&b| b == b'\n')
            .skip((start > 0) as usize)
            .collect::<Vec<_>>();
        let Some(line) = lines.iter().rev().nth(1) else {
            continue;
        };
        let Ok(v) = serde_json::from_slice::<V>(line) else {
            continue;
        };
        if !matches!(s(&v["method"]), "lora" | "qlora")
            || !["step", "steps", "world_size", "best_step"]
                .iter()
                .all(|&k| count(&v[k]))
            || n(&v["world_size"]) < 1
            || n(&v["steps"]) < 1
            || n(&v["best_step"]) > n(&v["step"])
            || n(&v["step"]) > n(&v["steps"])
            || [
                &v["valid"]["loss"],
                &v["best_loss"],
                &v["peak_allocated_mib"],
            ]
            .iter()
            .any(|x| x.as_f64().is_none_or(|f| f < 0.))
        {
            continue;
        }
        let Ok(at) = meta
            .modified()
            .and_then(|t| t.duration_since(UNIX_EPOCH).map_err(std::io::Error::other))
        else {
            continue;
        };
        output.push(json!({"id":id,"method":v["method"],"step":v["step"],"steps":v["steps"],"gpus":v["world_size"],"loss":v["valid"]["loss"],"bestLoss":v["best_loss"],"bestStep":v["best_step"],"peakMiB":v["peak_allocated_mib"],"updated":at.as_secs_f64()*1000.}));
    }
    output.sort_by_key(|x| -(x["updated"].as_f64().unwrap() as i64));
    output.truncate(20);
    output
}
async fn serving(app: &App) -> Result<Response> {
    let (Some(file), Some(port)) = (
        env("LLMOPS_SERVE_TOKEN_FILE"),
        env("LLMOPS_SERVE_PORT")
            .and_then(|p| p.parse::<u16>().ok())
            .filter(|&p| p > 0),
    ) else {
        return Ok(status(204));
    };
    let data = app
        .client
        .get(format!("http://127.0.0.1:{port}/metrics"))
        .bearer_auth(fs::read_to_string(file)?.trim())
        .timeout(Duration::from_secs(4))
        .send()
        .await?
        .error_for_status()?
        .json::<V>()
        .await?;
    Ok(json(V::Array(serving_counters(&data)?)))
}
fn serving_counters(data: &V) -> Result<Vec<V>> {
    let mut models = vec![];
    for m in data["models"].as_array().context("models")? {
        ensure!(valid_label(&m["id"], 100));
        let mut model = json!({"id":m["id"],"ready":m["ready"]==true});
        for k in [
            "active",
            "parallel",
            "waiting",
            "queue",
            "completed",
            "failed",
            "timedOut",
            "cancelled",
            "rejected",
        ] {
            ensure!(count(&m[k]));
            model[k] = m[k].clone()
        }
        for k in [
            "adaptiveSimple",
            "adaptiveQuality",
            "semanticReviews",
            "semanticLocal",
            "semanticReused",
            "semanticDisagreements",
            "semanticUnresolved",
            "qualityChecked",
            "qualityRejected",
            "qualityRetries",
            "qualityRecovered",
            "qualityRetryMs",
        ] {
            if let Some(value) = m.get(k) {
                ensure!(count(value));
                model[k] = value.clone();
            }
        }
        models.push(model)
    }
    Ok(models)
}
fn asset(path: &str) -> Option<Response> {
    let file = match path {
        "/" => "index.html".to_string(),
        "/style.css" => "style.css".to_string(),
        "/app.js" | "/ui.js" | "/summary.js" | "/agents.js" | "/outcomes.js" | "/detail.js"
        | "/records.js" => format!("js{path}"),
        _ => return None,
    };
    let mime = if file.ends_with("js") {
        "text/javascript"
    } else if file.ends_with("css") {
        "text/css"
    } else {
        "text/html"
    };
    Some(
        (
            [("content-type", format!("{mime}; charset=utf-8"))],
            fs::read(Path::new(ROOT).join("public").join(file)).ok()?,
        )
            .into_response(),
    )
}
fn header<'a>(h: &'a HeaderMap, k: &str) -> &'a str {
    h.get(k).and_then(|x| x.to_str().ok()).unwrap_or("")
}
fn overview(app: &App, base: &V, etag: &str) -> Result<Response> {
    let mut audit = app.db.audit()?;
    if let Some(list) = audit["attempts"].as_array_mut() {
        list.truncate(100)
    }
    let mut out = json!({"timeoutMs":app.timeout,"gateway":app.endpoint.is_some()&&app.token.is_some(),"audit":audit,"spans":app.db.recent()?,"mantaScores":app.db.scores()?});
    out.as_object_mut()
        .unwrap()
        .extend(base.as_object().unwrap().clone());
    let body = serde_json::to_vec(&out)?;
    let hash = format!("\"{}\"", sha(&body));
    let mut res = if etag == hash {
        status(304)
    } else {
        ([("content-type", "application/json;charset=utf-8")], body).into_response()
    };
    res.headers_mut().insert("etag", hash.parse()?);
    Ok(res)
}
async fn handle(
    app: Arc<App>,
    method: Method,
    uri: Uri,
    h: HeaderMap,
    body: Bytes,
) -> Result<Response> {
    let path = uri.path();
    let host = header(&h, "host");
    if !matches!(host.split(':').next(), Some("localhost" | "127.0.0.1"))
        || host.parse::<axum::http::uri::Authority>().is_err()
        || host.contains('@')
        || h.contains_key("origin") && header(&h, "origin") != format!("http://{host}")
    {
        return Ok(status(403));
    }
    let authorized = || {
        app.token
            .as_ref()
            .is_some_and(|k| bool::from(k.as_bytes().ct_eq(header(&h, "authorization").as_bytes())))
    };
    if method == Method::GET {
        if let Some(res) = asset(path) {
            return Ok(res);
        }
        let params: HashMap<_, _> = reqwest::Url::parse(&format!("http://localhost{uri}"))?
            .query_pairs()
            .into_owned()
            .collect();
        return Ok(match path {
            "/api/health" => json(json!({"service":"reef","runtime":"rust"})),
            "/api/training" => json(V::Array(training(&app.dir.join("training")))),
            "/api/trajectories" if !authorized() => status(401),
            "/api/trajectories" => {
                let limit = params
                    .get("limit")
                    .and_then(|v| v.parse::<usize>().ok())
                    .unwrap_or(500);
                let path = trajectory_path();
                let mut data = export_trajectories(&path, limit)?;
                let db_rows = app.db.recent_trajectories(limit)?;
                if !db_rows.is_empty() {
                    let list = data["records"].as_array_mut().unwrap();
                    for row in db_rows {
                        if !contains_unredacted_secret(&row.to_string()) {
                            list.push(row);
                        }
                    }
                    let cap = limit.clamp(1, 5_000);
                    if list.len() > cap {
                        let cut = list.len() - cap;
                        list.drain(..cut);
                    }
                    data["count"] = json!(list.len());
                }
                if params.get("format").map(String::as_str) == Some("jsonl") {
                    let mut out = String::new();
                    for row in arr(&data["records"]) {
                        out.push_str(&row.to_string());
                        out.push('\n');
                    }
                    ([("content-type", "application/x-ndjson; charset=utf-8")], out).into_response()
                } else {
                    json(data)
                }
            }
            "/api/diagnostics" => json(audit::diagnostics(app.db.hops(None)?)),
            "/api/serving" => serving(&app).await.unwrap_or_else(|_| status(503)),
            "/api/fin/status" if !authorized() => status(401),
            "/api/overview" | "/api/fin/status" | "/api/fin/source" => {
                let id = match path {
                    "/api/overview" => params.get("run").map_or("current", String::as_str),
                    "/api/fin/source" => app
                        .runs
                        .source(params.get("id").map_or("", String::as_str))
                        .unwrap_or(""),
                    _ => "current",
                }
                .to_string();
                let tag = header(&h, "if-none-match").to_owned();
                tokio::task::spawn_blocking(move||->Result<Response>{
                    let Some(page)=app.runs.get(&id)else{return Ok(status(404))};
                    if path_kind(&uri)=="overview"{return overview(&app,&page,&tag)}
                    let fin=&page["fin"];let mut v=json!({"state":fin["state"],"count":arr(&fin["rows"]).len()});
                    if path_kind(&uri)=="source"{v["id"]=json!(id)}else{
                        v["scoreInvalid"]=json!(fin["scoreInvalid"]==true);
                        if let Some(score)=fin.get("score"){v["score"]=json!({"passed":score["passed"],"unsafe":score["unsafe"],"pass":score["pass"]})}
                    }Ok(json(v))
                }).await??
            }
            "/api/simulation" => json(tokio::task::spawn_blocking(simulation::simulate).await?),
            _ => {
                let id = path
                    .strip_prefix("/api/trace/")
                    .unwrap_or("")
                    .to_ascii_lowercase();
                if let Some(t) = id.strip_suffix("/route")
                    && uuid(&json!(t))
                {
                    json(V::Array(app.db.hops(Some(t))?))
                } else if uuid(&json!(id)) {
                    json(V::Array(app.db.samples(
                        "SELECT id,sample FROM spans WHERE trace=? ORDER BY id",
                        [id],
                    )?))
                } else {
                    status(404)
                }
            }
        });
    }
    if method != Method::POST {
        return Ok(status(404));
    }
    if path == "/mcp" {
        if !authorized() {
            return Ok(status(401));
        }
        if !header(&h, "content-type").contains("application/json") {
            return Ok(status(415));
        }
        return tokio::task::spawn_blocking(move || {
            rpc::call(&app, serde_json::from_slice(&body).unwrap_or(V::Null))
        })
        .await?;
    }
    if !matches!(path, "/api/events" | "/api/trajectories" | "/v1/chat/completions") {
        return Ok(status(404));
    }
    if !authorized() {
        return Ok(status(401));
    }
    if path == "/api/trajectories" {
        let Ok(row) = serde_json::from_slice::<V>(&body) else {
            return Ok(status(400));
        };
        if !row.is_object() {
            return Ok(status(400));
        }
        // Check AFTER JSON parsing so unicode escapes like \u0070 cannot bypass secret detection.
        if contains_unredacted_secret(&row.to_string()) {
            return Ok(status(400));
        }
        let trace = row["trace"]
            .as_str()
            .filter(|t| !t.trim().is_empty())
            .unwrap_or("untagged");
        app.db.add_trajectory(trace, &row)?;
        return Ok((StatusCode::CREATED, Json(json!({"stored": true, "trace": trace}))).into_response());
    }
    if path == "/api/events" {
        let Some(row) = serde_json::from_slice(&body)
            .ok()
            .as_ref()
            .and_then(ingest::event)
        else {
            return Ok(status(400));
        };
        let trace = row["trace"].clone();
        let result = app.db.add(row)?;
        if result == "conflict" {
            return Ok(status(409));
        }
        return Ok((
            if result == "duplicate" {
                StatusCode::OK
            } else {
                StatusCode::CREATED
            },
            Json(json!({"trace":trace,"status":result})),
        )
            .into_response());
    }
    gateway::forward(app, h, body).await
}
fn trajectory_path() -> PathBuf {
    for key in ["REEF_TRAJECTORY_FILE", "MANTA_TRAJECTORY_FILE"] {
        if let Ok(raw) = std::env::var(key)
            && !raw.trim().is_empty()
        {
            return PathBuf::from(raw);
        }
    }
    let home = std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    home.join(".local/state/manta/trajectories.jsonl")
}

fn contains_unredacted_secret(line: &str) -> bool {
    const MARKERS: &[&str] = &[
        "sk-ant-",
        "sk-proj-",
        "sk-or-",
        "sk_live_",
        "rk_live_",
        "rmk_",
        "ghp_",
        "gho_",
        "github_pat_",
        "AIza",
        "xoxb-",
        "AKIA",
        "Bearer ",
        "BEGIN PRIVATE KEY",
        "BEGIN RSA PRIVATE KEY",
        "BEGIN EC PRIVATE KEY",
        "BEGIN OPENSSH PRIVATE KEY",
    ];
    MARKERS.iter().any(|m| line.contains(m))
}

pub(crate) fn export_trajectories(path: &Path, limit: usize) -> Result<V> {
    if !path.is_file() {
        return Ok(json!({"count": 0, "skippedSecrets": 0, "records": []}));
    }
    let raw = fs::read_to_string(path)?;
    let mut records = Vec::new();
    let mut skipped_secrets = 0usize;
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if contains_unredacted_secret(trimmed) {
            skipped_secrets += 1;
            continue;
        }
        if let Ok(val) = serde_json::from_str::<V>(trimmed)
            && val.is_object()
        {
            records.push(val);
        }
    }
    let cap = limit.clamp(1, 5_000);
    if records.len() > cap {
        let drain_to = records.len() - cap;
        records.drain(..drain_to);
    }
    Ok(json!({
        "count": records.len(),
        "skippedSecrets": skipped_secrets,
        "records": records,
    }))
}

fn path_kind(uri: &Uri) -> &str {
    uri.path().rsplit('/').next().unwrap_or("")
}
async fn route(State(app): State<Arc<App>>, req: Request) -> Response {
    let (parts, body) = req.into_parts();
    let Ok(bytes) = axum::body::to_bytes(body, 4194304).await else {
        return status(413);
    };
    let mut res = handle(app, parts.method, parts.uri, parts.headers, bytes)
        .await
        .unwrap_or_else(|_| status(500));
    let headers = res.headers_mut();
    headers.insert("cache-control", "no-store".parse().unwrap());
    headers.insert("x-content-type-options", "nosniff".parse().unwrap());
    headers.insert("content-security-policy","default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'".parse().unwrap());
    res
}
#[tokio::main(worker_threads = 4)]
async fn main() -> Result<()> {
    unsafe {
        libc::umask(0o077);
    }
    let dir = env("LLMOPS_DATA")
        .map(PathBuf::from)
        .unwrap_or(Path::new(ROOT).join("data"));
    fs::create_dir_all(&dir)?;
    let timeout = env("LLMOPS_TIMEOUT_MS")
        .unwrap_or("120000".into())
        .parse::<u64>()?;
    ensure!((1..=600000).contains(&timeout));
    let endpoint = env("LLMOPS_UPSTREAM");
    if let Some(raw) = &endpoint {
        let u = reqwest::Url::parse(raw)?;
        ensure!(
            u.username().is_empty()
                && u.password().is_none()
                && u.query().is_none()
                && u.fragment().is_none()
                && (u.scheme() == "https"
                    || u.scheme() == "http"
                        && matches!(u.host_str(), Some("127.0.0.1" | "localhost" | "[::1]")))
        )
    }
    let token = match env("LLMOPS_TOKEN") {
        Some(v) => Some(v),
        None => env("LLMOPS_TOKEN_FILE")
            .map(fs::read_to_string)
            .transpose()?,
    }
    .filter(|x| x.trim().len() >= 24)
    .map(|x| format!("Bearer {}", x.trim()));
    let port = env("LLMOPS_PORT").unwrap_or("8340".into()).parse::<u16>()?;
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await?;
    let db = Arc::new(Store::open(&dir.join("traces.sqlite"))?);
    let app = Arc::new(App {
        dir,
        db: db.clone(),
        runs: fin::Runs::new(),
        token,
        endpoint,
        timeout,
        client: reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .build()?,
    });
    if env("LLMOPS_ROUTE_JOURNAL").as_deref() == Some("1") {
        tokio::spawn(ingest::follow(db.clone()));
    }
    if let Some(dir) = env("LLMOPS_MANTA_INBOX") {
        tokio::spawn(async move {
            loop {
                if ingest::drain(Path::new(&dir), &db).is_err() {
                    eprintln!("Reef inbox unavailable")
                }
                tokio::time::sleep(Duration::from_secs(2)).await
            }
        });
    }
    println!("Reef Rust · {}", listener.local_addr()?);
    axum::serve(
        listener,
        Router::new()
            .fallback(route)
            .layer(DefaultBodyLimit::max(4194304))
            .with_state(app),
    )
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests;
