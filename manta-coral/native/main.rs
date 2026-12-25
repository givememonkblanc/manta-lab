//! Manta Coral: versioned dataset catalog (native server, API-compatible with server.js).
mod store;

use axum::{
    Router,
    body::{Body, Bytes},
    extract::State,
    http::{HeaderMap, HeaderValue, Method, Request, StatusCode, header},
    response::Response,
};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};
use store::{DEFAULT_MSG, Error, Res, Store, check, compare, js_number, jsonl, parse_json};

pub struct App {
    store: Mutex<Store>,
    port: u16,
}
type Shared = Arc<App>;

const CSP: &str = "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const ASSETS: [(&str, &str, &[u8]); 5] = [
    ("/index.html", "text/html;charset=utf-8", include_bytes!("../public/index.html")),
    ("/style.css", "text/css;charset=utf-8", include_bytes!("../public/style.css")),
    ("/app.js", "text/javascript;charset=utf-8", include_bytes!("../public/app.js")),
    ("/manta.svg", "image/svg+xml", include_bytes!("../public/manta.svg")),
    ("/reef.svg", "image/svg+xml", include_bytes!("../public/reef.svg")),
];

fn respond(status: u16, content_type: &str, body: impl Into<Body>) -> Response {
    let mut r = Response::new(body.into());
    *r.status_mut() = StatusCode::from_u16(status).unwrap();
    let h = r.headers_mut();
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    h.insert("x-content-type-options", HeaderValue::from_static("nosniff"));
    h.insert(header::REFERRER_POLICY, HeaderValue::from_static("no-referrer"));
    h.insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static(CSP));
    h.insert(header::CONTENT_TYPE, HeaderValue::from_str(content_type).unwrap());
    r
}
fn json_reply(data: &Value, status: u16) -> Response {
    respond(status, "application/json;charset=utf-8", data.to_string())
}
fn query(q: Option<&str>) -> HashMap<String, String> {
    let mut m = HashMap::new();
    for pair in q.unwrap_or("").split('&').filter(|p| !p.is_empty()) {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        m.entry(decode(k)).or_insert_with(|| decode(v));
    }
    m
}
fn decode(s: &str) -> String {
    let b = s.replace('+', " ").into_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() && let Ok(n) = u8::from_str_radix(std::str::from_utf8(&b[i + 1..i + 3]).unwrap_or("zz"), 16) {
            out.push(n);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}
fn header_str<'a>(h: &'a HeaderMap, k: &str) -> Option<&'a str> {
    h.get(k).and_then(|v| v.to_str().ok())
}
fn safe_int(v: f64) -> Option<i64> {
    (v.fract() == 0.0 && v.abs() <= 9007199254740991.0).then_some(v as i64)
}

fn api(app: &App, method: &Method, path: &str, q: &HashMap<String, String>, headers: &HeaderMap, body: &Bytes) -> Res<Response> {
    let mut store = app.store.lock().unwrap();
    if method == Method::GET {
        match path {
            "/api/datasets" => return Ok(json_reply(&Value::Array(store.list()?.into_iter().map(Value::Object).collect()), 200)),
            "/api/arena" => {
                let items: Vec<Value> = store
                    .list()?
                    .into_iter()
                    .filter(|m| m.get("type").and_then(Value::as_str) == Some("arena"))
                    .map(|m| {
                        let mut o = serde_json::Map::new();
                        for k in ["id", "version", "title", "roles", "sha256"] {
                            if let Some(v) = m.get(k) {
                                o.insert(k.into(), v.clone());
                            }
                        }
                        Value::Object(o)
                    })
                    .collect();
                return Ok(json_reply(&Value::Array(items), 200));
            }
            "/api/version" | "/api/export" | "/api/arena/version" => {
                let id = q.get("id").filter(|s| !s.is_empty());
                let v = q.get("version").map_or(0.0, |s| js_number(s));
                let version = safe_int(v).filter(|v| *v > 0);
                check(id.is_some() && version.is_some(), "버전을 지정하세요.")?;
                let (id, version) = (id.unwrap(), version.unwrap());
                let (meta, rows) = store.get(id, version)?;
                if path == "/api/arena/version" {
                    check(
                        meta.get("type").and_then(Value::as_str) == Some("arena") && q.get("sha256").map(String::as_str) == meta.get("sha256").and_then(Value::as_str),
                        "Arena 버전 불일치",
                    )?;
                    return Ok(json_reply(&json!({"meta": meta, "rows": rows}), 200));
                }
                if path == "/api/export" {
                    check(meta.get("type").and_then(Value::as_str) != Some("manifest"), "원문이 없는 참조 자료입니다.")?;
                    let mode = q.get("mode").filter(|s| !s.is_empty()).map_or("inputs", String::as_str);
                    check(["inputs", "full"].contains(&mode), "내보내기 형식을 확인하세요.")?;
                    let lines: Vec<Value> = if mode == "inputs" {
                        rows.iter()
                            .map(|r| {
                                let mut o = serde_json::Map::new();
                                for k in ["id", "prompt", "context"] {
                                    if let Some(v) = r.get(k) {
                                        o.insert(k.into(), v.clone());
                                    }
                                }
                                Value::Object(o)
                            })
                            .collect()
                    } else {
                        rows
                    };
                    return Ok(respond(200, "application/x-ndjson", jsonl(&lines)));
                }
                let from = q.get("from").map_or((version - 1) as f64, |s| js_number(s));
                let diff = if from > 0.0 {
                    match safe_int(from) {
                        Some(f) => compare(&store.get(id, f)?.1, &rows),
                        None => return Err(Error::Invalid("데이터셋 버전을 찾을 수 없습니다.".into())),
                    }
                } else {
                    Value::Null
                };
                return Ok(json_reply(&json!({"meta": meta, "rows": rows, "diff": diff}), 200));
            }
            _ => {}
        }
    }
    if method == Method::POST && ["/api/check", "/api/publish"].contains(&path) {
        if header_str(headers, "content-type") != Some("application/json") {
            return Ok(json_reply(&json!({}), 415));
        }
        let parsed = std::str::from_utf8(body).ok().and_then(parse_json);
        check(matches!(parsed, Some(Value::Object(_) | Value::Array(_))), DEFAULT_MSG)?;
        let body = match parsed.unwrap() {
            Value::Array(_) => json!({}),
            v => v,
        };
        if path == "/api/check" {
            let plan = store.plan(&body)?;
            return Ok(json_reply(&json!({"meta": plan.meta, "diff": plan.diff}), 200));
        }
        return Ok(json_reply(&Value::Object(store.publish(&body)?), 201));
    }
    Ok(json_reply(&json!({}), 404))
}

async fn handle(State(app): State<Shared>, req: Request<Body>) -> Response {
    let (parts, body) = req.into_parts();
    let (host, origin) = (header_str(&parts.headers, "host"), header_str(&parts.headers, "origin"));
    let allowed = [format!("localhost:{}", app.port), format!("127.0.0.1:{}", app.port)];
    if !host.is_some_and(|h| allowed.iter().any(|a| a == h)) || origin.is_some_and(|o| !o.is_empty() && Some(o.to_string()) != host.map(|h| format!("http://{h}"))) {
        return json_reply(&json!({}), 403);
    }
    let raw = parts.uri.path();
    let path = if raw == "/" { "/index.html" } else { raw };
    if parts.method == Method::GET {
        if let Some((_, mime, bytes)) = ASSETS.iter().find(|(p, _, _)| *p == path) {
            return respond(200, mime, *bytes);
        }
    }
    if header_str(&parts.headers, "x-coral") != Some("1") {
        return json_reply(&json!({}), 403);
    }
    let Ok(bytes) = axum::body::to_bytes(body, 10_000_000).await else {
        return json_reply(&json!({}), 413);
    };
    let q = query(parts.uri.query());
    let (path, headers, method) = (path.to_string(), parts.headers, parts.method);
    let app2 = app.clone();
    let result = tokio::task::spawn_blocking(move || api(&app2, &method, &path, &q, &headers, &bytes)).await;
    match result {
        Ok(Ok(r)) => r,
        Ok(Err(Error::Invalid(m))) => json_reply(&json!({"error": m}), 400),
        _ => json_reply(&json!({"error": "요청을 처리하지 못했습니다."}), 500),
    }
}

pub fn router(store: Store, port: u16) -> Router {
    Router::new().fallback(handle).with_state(Arc::new(App { store: Mutex::new(store), port }))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    unsafe { libc::umask(0o077) };
    let dir = match std::env::var("CORAL_DATA").ok().filter(|s| !s.is_empty()) {
        Some(d) => std::path::PathBuf::from(d),
        None => std::path::PathBuf::from(std::env::var("HOME")?).join(".local/state/manta-coral"),
    };
    {
        use std::os::unix::fs::DirBuilderExt;
        std::fs::DirBuilder::new().recursive(true).mode(0o700).create(&dir)?;
    }
    let db = dir.join("catalog.sqlite");
    let store = Store::open(db.to_str().ok_or_else(|| anyhow::anyhow!("data path"))?).map_err(|e| match e {
        Error::Invalid(m) => anyhow::anyhow!(m),
        Error::Other(e) => e,
    })?;
    let want: u16 = std::env::var("CORAL_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(8345);
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", want)).await?;
    let port = listener.local_addr()?.port();
    println!("Manta Coral · http://127.0.0.1:{port}/");
    axum::serve(listener, router(store, port)).await?;
    Ok(())
}

#[cfg(test)]
mod tests;
