//! Model roster and provider adapters. Port of `providers.js`.
use crate::common::*;
use crate::suite::{Action, Reply};
use regex::Regex;
use serde_json::{Number, Value, json};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use std::time::Instant;
use tokio_util::sync::CancellationToken;

#[derive(Clone, Debug)]
pub struct Model {
    pub id: String,
    pub provider: String,
    pub model: String,
    pub url: String,
    pub key: Option<String>,
    pub external: bool,
}
#[derive(Clone, Debug, Default)]
pub struct Roster {
    pub models: Vec<Model>,
    pub setup: Vec<Value>,
}
impl Roster {
    pub fn find(&self, id: &Value) -> Option<&Model> {
        let id = id.as_str()?;
        self.models.iter().find(|m| m.id == id)
    }
}

const SOURCES: [(&str, &str, &str); 6] = [
    ("Anthropic", "ANTHROPIC", "https://api.anthropic.com/v1"),
    ("OpenAI", "OPENAI", "https://api.openai.com/v1"),
    ("Gemini", "GEMINI", "https://generativelanguage.googleapis.com/v1beta/openai"),
    ("OpenRouter", "OPENROUTER", "https://openrouter.ai/api/v1"),
    ("Ollama", "OLLAMA", "http://127.0.0.1:11434/v1"),
    ("호환 API", "COMPAT", ""),
];

pub fn roster(env: &HashMap<String, String>, home: &Path) -> Result<Roster, String> {
    let get = |k: &str| env.get(k).map(String::as_str).filter(|v| !v.is_empty());
    let mut models: Vec<Model> = Vec::new();
    let mut setup: Vec<Value> = Vec::new();
    let add = |models: &mut Vec<Model>, provider: &str, model: &str, url: &str, key: Option<&str>, external: bool| {
        if model.is_empty() || js_len(model) > 160 || model.chars().any(|c| (c as u32) < 0x20) {
            return;
        }
        let id = format!("{provider} · {model}");
        if !models.iter().any(|m| m.id == id) {
            models.push(Model { id, provider: provider.into(), model: model.into(), url: url.into(), key: key.map(Into::into), external });
        }
    };
    let config_root: PathBuf = get("XDG_CONFIG_HOME").map(PathBuf::from).unwrap_or_else(|| home.join(".config"));
    let router = config_root.join("remora").join("router.json");
    let routed = get("MANTA_SERVE_CONFIG").is_none() && router.exists();
    let attempt: Result<(), String> = (|| {
        let path = if routed { router.clone() } else { get("MANTA_SERVE_CONFIG").map(PathBuf::from).unwrap_or_else(|| config_root.join("manta-serve/config.json")) };
        let config: Value = serde_json::from_str(&std::fs::read_to_string(&path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        let key_path = if routed {
            config_root.join("remora").join("arena.key")
        } else {
            PathBuf::from(config.get("tokenFile").and_then(Value::as_str).ok_or("tokenFile")?)
        };
        let key = std::fs::read_to_string(key_path).map_err(|e| e.to_string())?.trim().to_owned();
        let port: i64 = if routed {
            8343
        } else {
            match config.get("port") {
                Some(Value::Number(n)) if n.as_f64() != Some(0.0) => n.as_i64().ok_or("port")?,
                Some(Value::String(s)) if !s.is_empty() => s.trim().parse().map_err(|_| "port")?,
                _ => 8341,
            }
        };
        if routed && (config.get("port").and_then(Value::as_f64) != Some(8343.0) || key.chars().count() < 24) {
            return Err("Remora configuration".into());
        }
        let base = format!("http://127.0.0.1:{port}/v1");
        // Benchmark fixed IDs only. A failover alias would mix different models in a single score.
        let pinned = config.pointer("/rules/arena/models").and_then(Value::as_object);
        for m in config.get("models").and_then(Value::as_array).ok_or("models")? {
            let Some(id) = m.get("id").and_then(Value::as_str) else { continue };
            if routed && !pinned.is_some_and(|p| p.contains_key(id)) {
                continue;
            }
            let external = routed && m.get("dataScope").and_then(Value::as_str) != Some("local");
            add(&mut models, if routed { "Remora" } else { "Manta Serve" }, id, &base, Some(&key), external);
        }
        if routed && models.is_empty() {
            return Err("No pinned Remora models".into());
        }
        Ok(())
    })();
    if attempt.is_err() {
        setup.push(if routed {
            json!({"provider": "Remora", "needs": ["router.json", "arena.key"]})
        } else {
            json!({"provider": "Manta Serve", "needs": ["MANTA_SERVE_CONFIG"]})
        });
    }
    for (provider, prefix, base) in SOURCES {
        let key = get(&format!("{prefix}_API_KEY")).map(str::trim).filter(|k| !k.is_empty());
        let names: Vec<&str> = get(&format!("{prefix}_MODELS")).unwrap_or("").split(',').map(str::trim).filter(|s| !s.is_empty()).collect();
        let configurable = matches!(prefix, "COMPAT" | "OLLAMA");
        let url = (if configurable { get(&format!("{prefix}_BASE_URL")) } else { None }).unwrap_or(base).trim_end_matches('/').to_owned();
        let mut needs: Vec<String> = Vec::new();
        if url.is_empty() {
            needs.push(format!("{prefix}_BASE_URL"));
        }
        if key.is_none() && !configurable {
            needs.push(format!("{prefix}_API_KEY"));
        }
        if names.is_empty() {
            needs.push(format!("{prefix}_MODELS"));
        }
        if !needs.is_empty() {
            setup.push(json!({"provider": provider, "needs": needs}));
            continue;
        }
        let target = url::Url::parse(&url).map_err(|_| "Invalid URL".to_owned())?;
        let local = matches!(target.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"));
        if !target.username().is_empty()
            || target.password().is_some_and(|p| !p.is_empty())
            || target.query().is_some_and(|q| !q.is_empty())
            || target.fragment().is_some_and(|f| !f.is_empty())
            || !(target.scheme() == "https" || (target.scheme() == "http" && local))
        {
            return Err(format!("{prefix} 주소는 HTTPS 또는 로컬 HTTP를 사용하세요."));
        }
        for name in names {
            add(&mut models, provider, name, &url, key, true);
        }
    }
    Ok(Roster { models, setup })
}

// ---------------------------------------------------------------- transport

pub struct HttpRequest {
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: String,
}
pub struct HttpResponse {
    pub status: u16,
    pub body: Vec<u8>,
}
/// Injectable HTTP sender; the tests replace it with a recorder.
pub type SendFn = Arc<dyn Fn(HttpRequest, CancellationToken) -> BoxFut<Result<HttpResponse, String>> + Send + Sync>;

fn client() -> &'static reqwest::Client {
    static C: OnceLock<reqwest::Client> = OnceLock::new();
    C.get_or_init(|| reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).build().expect("http client"))
}
pub fn default_send() -> SendFn {
    Arc::new(|req, cancel| {
        Box::pin(async move {
            let mut builder = client().post(&req.url).body(req.body);
            for (k, v) in req.headers {
                builder = builder.header(k, v);
            }
            let work = async {
                let res = builder.send().await.map_err(|e| e.to_string())?;
                let status = res.status().as_u16();
                if (300..400).contains(&status) {
                    return Err("Redirect refused".to_owned());
                }
                Ok(HttpResponse { status, body: res.bytes().await.map_err(|e| e.to_string())?.to_vec() })
            };
            tokio::select! {
                _ = cancel.cancelled() => Err("The operation was aborted.".to_owned()),
                r = work => r,
            }
        })
    })
}

struct Called {
    result: Value,
    claude: bool,
    start: Instant,
}
async fn request(target: &Model, prompt: &str, cancel: CancellationToken, send: &SendFn, tools: Option<&[Value]>) -> Result<Called, String> {
    let claude = target.provider == "Anthropic";
    let mut headers = vec![("Content-Type".to_owned(), "application/json".to_owned())];
    if claude {
        headers.push(("x-api-key".into(), target.key.clone().unwrap_or_default()));
        headers.push(("anthropic-version".into(), "2023-06-01".into()));
    } else if let Some(key) = target.key.as_deref().filter(|k| !k.is_empty()) {
        headers.push(("Authorization".into(), format!("Bearer {key}")));
    }
    let mut body = json!({"model": target.model, "messages": [{"role": "user", "content": prompt}]});
    body[if target.provider == "OpenAI" { "max_completion_tokens" } else { "max_tokens" }] = json!(512);
    if let Some(tools) = tools {
        body["tools"] = Value::Array(
            tools.iter().map(|t| {
                let (name, description, schema) = (&t["name"], &t["description"], &t["schema"]);
                if claude {
                    json!({"name": name, "description": description, "input_schema": schema})
                } else {
                    json!({"type": "function", "function": {"name": name, "description": description, "parameters": schema}})
                }
            }).collect(),
        );
    }
    let start = Instant::now();
    let url = format!("{}{}", target.url, if claude { "/messages" } else { "/chat/completions" });
    let res = send(HttpRequest { url, headers, body: body.to_string() }, cancel).await?;
    if !(200..300).contains(&res.status) {
        return Err(format!("HTTP {}", res.status));
    }
    let result = serde_json::from_slice(&res.body).map_err(|e| e.to_string())?;
    Ok(Called { result, claude, start })
}
fn limited(claude: bool, result: &Value) -> bool {
    let reason = if claude { result.get("stop_reason") } else { result.pointer("/choices/0/finish_reason") };
    matches!(reason.and_then(Value::as_str), Some("length" | "max_tokens"))
}

pub struct Completion {
    pub id: String,
    pub text: String,
    pub ms: i64,
    pub limited: bool,
}
impl Completion {
    pub fn to_value(&self) -> Value {
        json!({"id": self.id, "text": self.text, "ms": self.ms, "limited": self.limited})
    }
}

pub async fn complete(target: &Model, prompt: &str, cancel: CancellationToken, send: &SendFn) -> Result<Completion, String> {
    let Called { result, claude, start } = request(target, prompt, cancel, send, None).await?;
    let raw: Option<String> = if claude {
        result.get("content").and_then(Value::as_array).map(|blocks| {
            blocks.iter().filter(|b| b.get("type").and_then(Value::as_str) == Some("text")).filter_map(|b| b.get("text").and_then(Value::as_str)).collect::<Vec<_>>().join("\n")
        })
    } else {
        result.pointer("/choices/0/message/content").and_then(Value::as_str).map(str::to_owned)
    };
    static THINK: OnceLock<(Regex, Regex)> = OnceLock::new();
    let (lead, any) = THINK.get_or_init(|| (Regex::new(r"^\s*<think>[\s\S]*?</think>").unwrap(), Regex::new(r"(?i)<think>").unwrap()));
    let text = raw.map(|r| js_trim(&lead.replace(&r, "")).to_owned()).unwrap_or_default();
    if text.is_empty() || js_len(&text) > 50000 || any.is_match(&text) {
        return Err("No final response".into());
    }
    Ok(Completion { id: target.id.clone(), text, ms: js_round(start.elapsed().as_secs_f64() * 1000.0) as i64, limited: limited(claude, &result) })
}

pub async fn next_action(target: &Model, prompt: &str, tools: &[Value], cancel: CancellationToken, send: &SendFn) -> Result<Reply, String> {
    let Called { result, claude, .. } = request(target, prompt, cancel, send, Some(tools)).await?;
    let choice = result.pointer("/choices/0");
    let usage = result.get("usage");
    let field = |k: &str| usage.and_then(|u| u.get(k)).filter(|v| v.is_number());
    let input = field(if claude { "input_tokens" } else { "prompt_tokens" });
    let mut output = field(if claude { "output_tokens" } else { "completion_tokens" }).cloned();
    // Gemini's OpenAI endpoint can report thinking tokens only in the total.
    if target.provider == "Gemini" {
        if let (Some(i), Some(t), Some(o)) = (safe_int(input), safe_int(usage.and_then(|u| u.get("total_tokens"))), safe_int(output.as_ref())) {
            if t >= i {
                output = Some(Value::Number(Number::from(o.max(t - i))));
            }
        }
    }
    let tokens = match (input, &output) {
        (Some(Value::Number(i)), Some(Value::Number(o))) => Some((i.clone(), o.clone())),
        _ => None,
    };
    let text = if claude {
        result.get("content").and_then(Value::as_array).map(|b| b.iter().filter(|x| x.get("type").and_then(Value::as_str) == Some("text")).filter_map(|x| x.get("text").and_then(Value::as_str)).collect::<String>())
    } else {
        choice.and_then(|c| c.pointer("/message/content")).and_then(Value::as_str).map(str::to_owned)
    };
    let empty = Vec::new();
    let calls: &Vec<Value> = if claude {
        &result.get("content").and_then(Value::as_array).map(|b| b.iter().filter(|x| x.get("type").and_then(Value::as_str) == Some("tool_use")).cloned().collect()).unwrap_or_default()
    } else {
        choice.and_then(|c| c.pointer("/message/tool_calls")).and_then(Value::as_array).unwrap_or(&empty)
    };
    let actions = calls.iter().map(|c| {
        let name = (if claude { c.get("name") } else { c.pointer("/function/name") }).and_then(Value::as_str).map(str::to_owned);
        let args = if claude {
            c.get("input").cloned()
        } else {
            Some(c.pointer("/function/arguments").and_then(Value::as_str).and_then(|s| serde_json::from_str(s).ok()).unwrap_or(Value::Null))
        };
        Action { name, args }
    }).collect();
    Ok(Reply { actions, tokens, limited: limited(claude, &result), text: text.map(|t| js_trim(&t).to_owned()).unwrap_or_default() })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    fn env(pairs: &[(&str, &str)]) -> HashMap<String, String> {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }
    fn recorder(reply: impl Fn(&HttpRequest) -> Value + Send + Sync + 'static) -> (SendFn, Arc<Mutex<Vec<(String, Vec<(String, String)>, Value)>>>) {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let log = seen.clone();
        let send: SendFn = Arc::new(move |req, _| {
            log.lock().unwrap().push((req.url.clone(), req.headers.clone(), serde_json::from_str(&req.body).unwrap()));
            let body = reply(&req).to_string().into_bytes();
            Box::pin(async move { Ok(HttpResponse { status: 200, body }) })
        });
        (send, seen)
    }
    fn header<'a>(h: &'a [(String, String)], k: &str) -> Option<&'a str> {
        h.iter().find(|(n, _)| n == k).map(|(_, v)| v.as_str())
    }

    #[tokio::test]
    async fn every_provider_family_uses_its_own_destination_and_payload() {
        let r = roster(&env(&[
            ("MANTA_SERVE_CONFIG", "/missing"), ("ANTHROPIC_MODELS", "sonnet"), ("ANTHROPIC_API_KEY", "k1"),
            ("OPENAI_MODELS", "gpt"), ("OPENAI_API_KEY", "k2"), ("GEMINI_MODELS", "gemini"), ("GEMINI_API_KEY", "k3"),
            ("OPENROUTER_MODELS", "router"), ("OPENROUTER_API_KEY", "k4"), ("OLLAMA_MODELS", "qwen"),
            ("COMPAT_MODELS", "agent"), ("COMPAT_BASE_URL", "https://example.test/v1"),
        ]), Path::new("/nonexistent")).unwrap();
        assert_eq!(r.models.len(), 6);
        for m in &r.models {
            let provider = m.provider.clone();
            let (send, seen) = recorder(move |_| {
                if provider == "Anthropic" {
                    json!({"content": [{"type": "thinking", "thinking": "hidden"}, {"type": "text", "text": "hello"}]})
                } else {
                    json!({"choices": [{"message": {"content": "<think>private</think> hello"}, "finish_reason": "stop"}]})
                }
            });
            let out = complete(m, "hi", CancellationToken::new(), &send).await.unwrap();
            assert_eq!(out.text, "hello");
            let seen = seen.lock().unwrap();
            let (url, headers, body) = &seen[0];
            assert_eq!(body["messages"], json!([{"role": "user", "content": "hi"}]));
            assert_eq!(body["model"], m.model);
            if m.provider == "Anthropic" {
                assert_eq!(url, "https://api.anthropic.com/v1/messages");
                assert_eq!(header(headers, "x-api-key"), Some("k1"));
            } else {
                assert!(url.ends_with("/chat/completions"));
                assert_eq!(header(headers, "Authorization").map(str::to_owned), m.key.as_ref().map(|k| format!("Bearer {k}")));
                assert_eq!(body[if m.provider == "OpenAI" { "max_completion_tokens" } else { "max_tokens" }], 512);
            }
        }
        assert!(roster(&env(&[("COMPAT_MODELS", "x"), ("COMPAT_BASE_URL", "http://external.example/v1")]), Path::new("/nonexistent")).is_err());
        assert!(roster(&env(&[("COMPAT_MODELS", "x"), ("COMPAT_BASE_URL", "https://user:pw@example.test/v1")]), Path::new("/nonexistent")).is_err());
    }

    #[test]
    fn remora_uses_arena_credentials_and_only_pinned_models_with_no_silent_serve_fallback() {
        let dir = tempfile::tempdir().unwrap();
        let remora = dir.path().join("remora");
        std::fs::create_dir(&remora).unwrap();
        std::fs::write(remora.join("router.json"), json!({
            "port": 8343,
            "models": [{"id": "local", "dataScope": "local"}, {"id": "remote"}, {"id": "reserve"}],
            "rules": {"arena": {"models": {"local": {}, "remote": {}, "auto": {}}}},
            "aliases": {"auto": ["remote", "reserve"]},
        }).to_string()).unwrap();
        let e = env(&[("XDG_CONFIG_HOME", dir.path().to_str().unwrap())]);
        assert!(roster(&e, Path::new("/nonexistent")).unwrap().models.is_empty());
        std::fs::write(remora.join("arena.key"), "x".repeat(32)).unwrap();
        let models = roster(&e, Path::new("/nonexistent")).unwrap().models;
        assert_eq!(models.iter().map(|m| (m.model.as_str(), m.external)).collect::<Vec<_>>(), [("local", false), ("remote", true)]);
        assert_eq!(models[0].provider, "Remora");
        assert_eq!(models[0].key.as_deref(), Some("x".repeat(32).as_str()));
        assert_eq!(models[0].url, "http://127.0.0.1:8343/v1");
    }

    #[tokio::test]
    async fn adapters_send_native_tools_hide_judge_keys_and_ignore_private_reasoning() {
        let tools = crate::suite::tools().manta.clone();
        let prompt = format!("{}{}", crate::suite::INSTRUCTION, crate::suite::suite()[0]["prompt"].as_str().unwrap());
        for provider in ["Anthropic", "OpenAI", "Gemini", "OpenRouter", "Ollama", "호환 API"] {
            let target = Model { id: "x".into(), provider: provider.into(), model: "example".into(), url: "https://example.test".into(), key: Some("k".into()), external: true };
            let (send, seen) = recorder(move |_| {
                if provider == "Anthropic" {
                    json!({"content": [{"type": "thinking", "thinking": "internal"}, {"type": "tool_use", "name": "lookup", "input": {}}]})
                } else {
                    json!({"choices": [{"message": {"tool_calls": [{"function": {"name": "lookup", "arguments": "{}"}}], "reasoning_content": "internal"}}]})
                }
            });
            let reply = next_action(&target, &prompt, &tools, CancellationToken::new(), &send).await.unwrap();
            let body = seen.lock().unwrap()[0].2.clone();
            assert_eq!(body["tools"].as_array().unwrap().len(), 4);
            assert_eq!(body["messages"], json!([{"role": "user", "content": prompt}]));
            if provider == "Anthropic" {
                assert_eq!(body["tools"][0]["input_schema"]["type"], "object");
            } else {
                assert_eq!(body["tools"][0]["function"]["name"], "read_file");
            }
            assert_eq!(reply.actions.len(), 1);
            assert_eq!(reply.actions[0].to_value(), json!({"name": "lookup", "args": {}}));
            assert!(!format!("{:?}", reply).contains("internal"));
        }
    }

    #[tokio::test]
    async fn gemini_usage_includes_thinking_counted_only_in_total_tokens_without_double_counting() {
        for (provider, total, expected) in [("Gemini", Some(1109), 508), ("Gemini", Some(618), 17), ("Gemini", None, 17), ("OpenAI", Some(1109), 17)] {
            let target = Model { id: "x".into(), provider: provider.into(), model: "example".into(), url: "https://example.test".into(), key: None, external: true };
            let (send, _) = recorder(move |_| {
                let mut usage = json!({"prompt_tokens": 601, "completion_tokens": 17});
                if let Some(t) = total {
                    usage["total_tokens"] = json!(t);
                }
                json!({"choices": [{"message": {"content": "ok"}, "finish_reason": "stop"}], "usage": usage})
            });
            let reply = next_action(&target, "test", &[], CancellationToken::new(), &send).await.unwrap();
            let (i, o) = reply.tokens.unwrap();
            assert_eq!((i.as_i64(), o.as_i64()), (Some(601), Some(expected)));
        }
    }

    #[tokio::test]
    async fn http_errors_expose_only_the_status_code() {
        let send: SendFn = Arc::new(|_, _| Box::pin(async { Ok(HttpResponse { status: 429, body: b"secret-key".to_vec() }) }));
        let target = Model { id: "x".into(), provider: "OpenAI".into(), model: "m".into(), url: "https://example.test".into(), key: None, external: true };
        assert_eq!(complete(&target, "hi", CancellationToken::new(), &send).await.err().as_deref(), Some("HTTP 429"));
    }
}
