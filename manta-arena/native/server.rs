//! Local HTTP server. Port of `server.js`: same routes, validation and security headers.
use crate::arena::Arena;
use crate::common::*;
use crate::coral::{self, GetFn};
use crate::fit::Fit;
use axum::body::{Body, to_bytes};
use axum::extract::{Request, State};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use axum::response::Response;
use serde_json::{Map, Value, json};
use std::net::SocketAddr;
use std::sync::Arc;
use tokio_util::sync::CancellationToken;

const ASSETS: [(&str, &[u8], &str); 8] = [
    ("/index.html", include_bytes!("../public/index.html"), "text/html;charset=utf-8"),
    ("/app.js", include_bytes!("../public/app.js"), "text/javascript;charset=utf-8"),
    ("/style.css", include_bytes!("../public/style.css"), "text/css;charset=utf-8"),
    ("/manta.svg", include_bytes!("../public/manta.svg"), "image/svg+xml"),
    ("/duel.svg", include_bytes!("../public/duel.svg"), "image/svg+xml"),
    ("/blind.html", include_bytes!("../public/blind.html"), "text/html;charset=utf-8"),
    ("/fit.css", include_bytes!("../public/fit.css"), "text/css;charset=utf-8"),
    ("/fit.js", include_bytes!("../public/fit.js"), "text/javascript;charset=utf-8"),
];
const EVIDENCE: &str = include_str!("../evidence.json");
const MAX_BODY: usize = 384000;

pub struct App {
    pub arena: Arc<Arena>,
    pub fit: Arc<Fit>,
    pub coral: GetFn,
}
struct State_ {
    app: Arc<App>,
    port: u16,
    evidence: Value,
}

fn respond(status: StatusCode, content_type: &str, body: Vec<u8>) -> Response {
    let mut res = Response::new(Body::from(body));
    *res.status_mut() = status;
    let h = res.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_str(content_type).unwrap());
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    h.insert("x-content-type-options", HeaderValue::from_static("nosniff"));
    h.insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static("default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"));
    h.insert(header::REFERRER_POLICY, HeaderValue::from_static("no-referrer"));
    res
}
fn json_res(status: u16, v: Value) -> Response {
    respond(StatusCode::from_u16(status).unwrap(), "application/json;charset=utf-8", v.to_string().into_bytes())
}
fn fail(f: Fail) -> Response {
    match f {
        Fail::Input(m) => json_res(400, json!({"error": m})),
        Fail::Internal(m) => {
            eprintln!("arena: {m}");
            json_res(500, json!({"error": "요청을 처리하지 못했습니다."}))
        }
    }
}
fn header_str<'a>(h: &'a HeaderMap, k: &str) -> Option<&'a str> {
    h.get(k).and_then(|v| v.to_str().ok())
}

async fn handle(State(st): State<Arc<State_>>, req: Request) -> Response {
    let (parts, body) = req.into_parts();
    let host = header_str(&parts.headers, "host");
    let origin = header_str(&parts.headers, "origin");
    let allowed = host.is_some_and(|h| h == format!("localhost:{}", st.port) || h == format!("127.0.0.1:{}", st.port));
    if !allowed || origin.is_some_and(|o| !o.is_empty() && Some(o.to_owned()) != host.map(|h| format!("http://{h}"))) {
        return json_res(403, json!({}));
    }
    let path = if parts.uri.path() == "/" { "/index.html" } else { parts.uri.path() };
    let query = |name: &str| url::form_urlencoded::parse(parts.uri.query().unwrap_or("").as_bytes()).find(|(k, _)| k == name).map(|(_, v)| v.into_owned());
    let app = &st.app;
    if parts.method == Method::GET {
        if let Some((_, bytes, ct)) = ASSETS.iter().find(|(p, _, _)| *p == path) {
            return respond(StatusCode::OK, ct, bytes.to_vec());
        }
        let result: Res<Option<Value>> = async {
            Ok(match path {
                "/api/fit/datasets" => Some(coral::catalog(&app.coral).await?),
                "/api/fit" => {
                    let run = app.fit.get(query("id").as_deref()).unwrap_or(Value::Null);
                    let mut info = app.fit.info();
                    info["run"] = run;
                    info["evidence"] = st.evidence.clone();
                    Some(info)
                }
                "/api/state" => Some(app.arena.state()),
                "/api/detail" => Some(app.arena.detail(&query("id").unwrap_or_default())?),
                "/api/redteam" => Some(crate::eval_agent::redteam_catalog_json()),
                "/api/agent-eval/tasks" => Some(crate::eval_agent::coding_tasks_catalog_json()),
                _ => None,
            })
        }.await;
        match result {
            Ok(Some(v)) => return json_res(200, v),
            Ok(None) => {}
            Err(e) => return fail(e),
        }
    }
    if parts.method == Method::POST {
        if header_str(&parts.headers, "content-type") != Some("application/json") || header_str(&parts.headers, "x-arena") != Some("1") {
            return json_res(403, json!({}));
        }
        let Ok(bytes) = to_bytes(body, MAX_BODY).await else { return json_res(413, json!({})) };
        let body = match serde_json::from_slice::<Value>(&bytes) {
            Ok(Value::Object(m)) => Value::Object(m),
            Ok(Value::Array(_)) => Value::Object(Map::new()),
            _ => return fail(Fail::Input(DEFAULT_MSG.into())),
        };
        // Dropping this handler (client disconnect) cancels in-flight provider calls.
        let cancel = CancellationToken::new();
        let _guard = cancel.clone().drop_guard();
        let result: Res<Response> = async {
            Ok(match path {
                "/api/fit/start" => {
                    let dataset = match body.get("dataset") {
                        None | Some(Value::Null) => None,
                        Some(reference) => Some(coral::resolve_dataset(reference, &app.coral).await?),
                    };
                    let (id, _done) = app.fit.start(&body, dataset)?;
                    json_res(202, json!({"id": id}))
                }
                "/api/fit/stop" => { app.fit.cancel(body.get("id"))?; json_res(200, json!({})) }
                "/api/battle" => json_res(200, app.arena.battle(&body, cancel.clone()).await?),
                "/api/vote" => json_res(200, app.arena.vote(&body)?),
                "/api/discard" => { app.arena.discard(body.get("id"))?; json_res(200, json!({})) }
                "/api/export" => respond(StatusCode::OK, "application/x-ndjson", app.arena.export().into_bytes()),
                _ => json_res(404, json!({})),
            })
        }.await;
        return result.unwrap_or_else(fail);
    }
    json_res(404, json!({}))
}

/// Bind `127.0.0.1:port` (0 picks a free port) and serve in the background.
pub async fn start(app: Arc<App>, port: u16) -> std::io::Result<(SocketAddr, tokio::task::JoinHandle<()>)> {
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await?;
    let addr = listener.local_addr()?;
    let state = Arc::new(State_ { app, port: addr.port(), evidence: serde_json::from_str(EVIDENCE).expect("evidence.json") });
    let router = axum::Router::new().fallback(handle).with_state(state);
    Ok((addr, tokio::spawn(async move { let _ = axum::serve(listener, router).await; })))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::arena::tests::{echo, roster};
    use crate::providers::Roster;
    use crate::suite::{self, Action, Reply};

    async fn boot() -> (SocketAddr, tokio::task::JoinHandle<()>) {
        let r: Arc<Roster> = roster();
        let arena = Arc::new(Arena::open(":memory:", r.clone(), echo()).unwrap());
        let invoke: crate::fit::InvokeFn = Arc::new(|_, prompt, _, _| Box::pin(async move {
            let t = suite::suite().iter().find(|c| format!("{}{}", suite::INSTRUCTION, c["prompt"].as_str().unwrap()) == prompt).unwrap();
            let name = t["name"].as_str().unwrap();
            let args = if t.get("file").is_some() { json!({"path": "module.py", "old_text": t["file"], "new_text": t["expected"]}) } else { t["args"].clone() };
            Ok(if name == "HOLD" { Reply { text: "HOLD".into(), ..Default::default() } } else { Reply { actions: vec![Action { name: Some(name.into()), args: Some(args) }], ..Default::default() } })
        }));
        let fit = Fit::open(":memory:", r, invoke).unwrap();
        let coral: GetFn = Arc::new(|_| Box::pin(async { Err("offline".to_owned()) }));
        start(Arc::new(App { arena, fit, coral }), 0).await.unwrap()
    }
    struct Client(reqwest::Client, String);
    impl Client {
        fn new(addr: SocketAddr) -> Self {
            Client(reqwest::Client::new(), format!("http://{addr}"))
        }
        async fn post(&self, path: &str, body: Value, extra: &[(&str, &str)]) -> (u16, Value) {
            let mut headers = reqwest::header::HeaderMap::new();
            headers.insert("Content-Type", "application/json".parse().unwrap());
            headers.insert("X-Arena", "1".parse().unwrap());
            for (k, v) in extra {
                headers.insert(reqwest::header::HeaderName::from_bytes(k.as_bytes()).unwrap(), v.parse().unwrap());
            }
            let res = self.0.post(format!("{}/api/{path}", self.1)).headers(headers).body(body.to_string()).send().await.unwrap();
            (res.status().as_u16(), res.json().await.unwrap_or(Value::Null))
        }
        async fn get(&self, path: &str) -> (u16, Value) {
            let res = self.0.get(format!("{}{path}", self.1)).send().await.unwrap();
            (res.status().as_u16(), res.json().await.unwrap_or(Value::Null))
        }
    }

    #[tokio::test]
    async fn server_rejects_cross_origin_writes_unknown_routes_secret_files_and_double_votes() {
        let (addr, _h) = boot().await;
        let c = Client::new(addr);
        let body = json!({"prompt": "same prompt", "pool": ["m1", "m2"]});
        assert_eq!(c.post("battle", body.clone(), &[("Origin", "https://bad.example")]).await.0, 403);
        assert_eq!(c.post("battle", body.clone(), &[("X-Arena", "0")]).await.0, 403);
        assert_eq!(c.get("/.env").await.0, 404);
        let (status, battle) = c.post("battle", body.clone(), &[]).await;
        assert_eq!(status, 200);
        let id = battle["id"].clone();
        let (r1, r2) = tokio::join!(c.post("vote", json!({"id": id, "vote": "a"}), &[]), c.post("vote", json!({"id": id, "vote": "b"}), &[]));
        let mut statuses = [r1.0, r2.0];
        statuses.sort();
        assert_eq!(statuses, [200, 400]);
    }

    #[tokio::test]
    async fn host_header_must_be_loopback_with_the_serving_port() {
        let (addr, _h) = boot().await;
        let res = reqwest::Client::new().get(format!("http://{addr}/api/state")).header("Host", "evil.example").send().await.unwrap();
        assert_eq!(res.status(), 403);
        assert_eq!(res.json::<Value>().await.unwrap(), json!({}));
        let ok = reqwest::Client::new().get(format!("http://{addr}/api/state")).header("Host", format!("localhost:{}", addr.port())).send().await.unwrap();
        assert_eq!(ok.status(), 200);
    }

    #[tokio::test]
    async fn assets_headers_errors_and_export_follow_the_legacy_server() {
        let (addr, _h) = boot().await;
        let c = Client::new(addr);
        let res = reqwest::get(format!("http://{addr}/")).await.unwrap();
        assert_eq!(res.status(), 200);
        assert_eq!(res.headers()["cache-control"], "no-store");
        assert_eq!(res.headers()["x-content-type-options"], "nosniff");
        assert!(res.headers()["content-security-policy"].to_str().unwrap().contains("frame-ancestors 'none'"));
        assert!(res.text().await.unwrap().contains("<html"));
        assert_eq!(c.post("battle", json!({"prompt": ""}), &[]).await, (400, json!({"error": "입력 길이와 빈 항목을 확인하세요."})));
        assert_eq!(c.post("nowhere", json!({}), &[]).await, (404, json!({})));
        assert_eq!(c.get("/api/detail?id=nope").await, (400, json!({"error": "완료한 대결만 조회할 수 있습니다."})));
        let res = c.0.post(format!("{}/api/export", c.1)).header("Content-Type", "application/json").header("X-Arena", "1").body("{}").send().await.unwrap();
        assert_eq!(res.headers()["content-type"], "application/x-ndjson");
        assert_eq!(res.text().await.unwrap(), "");
        let bad = c.0.post(format!("{}/api/battle", c.1)).header("Content-Type", "application/json").header("X-Arena", "1").body("not json").send().await.unwrap();
        assert_eq!(bad.status(), 400);
        let big = c.0.post(format!("{}/api/battle", c.1)).header("Content-Type", "application/json").header("X-Arena", "1").body(vec![b' '; 400_000]).send().await.unwrap();
        assert_eq!(big.status(), 413);
        assert_eq!(c.get("/api/fit/datasets").await, (400, json!({"error": "Coral에서 선택한 버전을 가져올 수 없습니다. 연결과 버전을 확인하세요."})));
    }

    #[tokio::test]
    async fn http_start_detail_and_product_evidence_remain_separate_from_human_votes() {
        let (addr, _h) = boot().await;
        let c = Client::new(addr);
        let (status, started) = c.post("fit/start", json!({"models": ["m1"], "roles": ["manta", "fin"]}), &[]).await;
        assert_eq!(status, 202);
        let id = started["id"].as_str().unwrap().to_owned();
        let mut data = Value::Null;
        for _ in 0..100 {
            data = c.get(&format!("/api/fit?id={id}")).await.1;
            if data["run"]["status"] != "running" { break }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
        assert_eq!(data["run"]["rows"].as_array().unwrap().len(), 16);
        let totals: Vec<_> = data["evidence"].as_array().unwrap().iter().map(|r| r["total"].clone()).collect();
        assert_eq!(totals, [json!(100), json!(800)]);
        assert_eq!(data["run"]["summary"]["manta"][0]["total"], 8);
        assert_eq!(c.get("/api/state").await.1["count"], 0);
        assert!(!data.to_string().contains("private"));
        assert_eq!(c.post("fit/stop", json!({"id": id}), &[]).await.0, 400);
    }
}
