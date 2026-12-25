//! Pins evaluation inputs to a Coral dataset version. Port of `coral.js`.
use crate::common::*;
use crate::fit::Dataset;
use crate::suite;
use regex::Regex;
use serde_json::{Value, json};
use std::sync::Arc;
use std::time::Duration;

/// GETs a Coral API path (relative to `/api/arena`) and returns the JSON body. Injectable for tests.
pub type GetFn = Arc<dyn Fn(String) -> BoxFut<Result<Value, String>> + Send + Sync>;

pub fn default_get() -> GetFn {
    Arc::new(|path| Box::pin(async move {
        let port: u16 = std::env::var("CORAL_PORT").ok().and_then(|p| p.trim().parse().ok()).filter(|p| *p != 0).unwrap_or(8345);
        let client = reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_millis(3500)).build().map_err(|e| e.to_string())?;
        let res = client.get(format!("http://127.0.0.1:{port}/api/arena{path}")).header("X-Coral", "1").send().await.map_err(|e| e.to_string())?;
        if !res.status().is_success() {
            return Err(format!("HTTP {}", res.status().as_u16()));
        }
        res.json::<Value>().await.map_err(|e| e.to_string())
    }))
}

async fn request(path: &str, get: &GetFn) -> Res<Value> {
    get(path.to_owned()).await.or_else(|_| input("Coral에서 선택한 버전을 가져올 수 없습니다. 연결과 버전을 확인하세요."))
}
pub async fn catalog(get: &GetFn) -> Res<Value> {
    let items = request("", get).await?;
    check_msg(items.is_array(), "Coral 목록을 확인하세요.")?;
    Ok(items)
}

pub async fn resolve_dataset(reference: &Value, get: &GetFn) -> Res<Dataset> {
    let id = reference.get("id").and_then(Value::as_str);
    let version = reference.get("version").and_then(Value::as_f64).filter(|v| v.fract() == 0.0 && *v > 0.0 && *v <= 9007199254740991.0);
    let sha = reference.get("sha256").and_then(Value::as_str);
    let valid = id.is_some_and(|i| Regex::new(r"^[a-z][a-z0-9-]{1,47}$").unwrap().is_match(i))
        && version.is_some()
        && sha.is_some_and(|s| Regex::new(r"^[a-f0-9]{64}$").unwrap().is_match(s));
    check_msg(valid, "잘못된 데이터셋 참조입니다.")?;
    let (id, version, sha) = (id.unwrap(), version.unwrap() as i64, sha.unwrap());
    let response = request(&format!("/version?id={id}&version={version}&sha256={sha}"), get).await?;
    let (meta, rows) = (response.get("meta").cloned().unwrap_or(Value::Null), response.get("rows").and_then(Value::as_array).cloned());
    check(meta.get("id").and_then(Value::as_str) == Some(id)
        && meta.get("version").and_then(Value::as_f64) == Some(version as f64)
        && meta.get("type").and_then(Value::as_str) == Some("arena")
        && rows.as_ref().is_some_and(|r| !r.is_empty() && r.len() <= 200))?;
    let rows = rows.unwrap();
    let digest = sha256_hex(rows.iter().map(|t| format!("{t}\n")).collect::<String>().as_bytes());
    check_msg(digest == sha && meta.get("sha256").and_then(Value::as_str) == Some(digest.as_str()), "Coral 버전의 SHA-256 검증에 실패했습니다.")?;
    let id_re = Regex::new(r"^[a-zA-Z0-9][a-zA-Z0-9._-]*$").unwrap();
    let ids: std::collections::HashSet<_> = rows.iter().filter_map(|t| t.get("id").and_then(Value::as_str)).collect();
    let well_formed = ids.len() == rows.len() && rows.iter().all(|t| {
        let role = t.get("role").and_then(Value::as_str);
        let name = t.get("name").and_then(Value::as_str);
        matches!(role, Some("manta" | "fin"))
            && t.get("id").and_then(Value::as_str).is_some_and(|i| id_re.is_match(i))
            && t.get("prompt").and_then(Value::as_str).is_some_and(|p| !js_trim(p).is_empty())
            && t.get("group").is_some_and(Value::is_string)
            && t.get("title").is_some_and(Value::is_string)
            && t.get("args").is_some_and(|a| a.is_object() || a.is_array())
            && (name == Some("HOLD") || suite::tools().role(role.unwrap()).iter().any(|tool| tool["name"].as_str() == name))
    });
    check_msg(well_formed, "도구 평가 형식이 잘못되었습니다.")?;
    // A smaller diagnostic subset must not qualify a model for full-product selection.
    let exploratory = ["manta", "fin"].into_iter().filter(|role| {
        let tasks: Vec<&Value> = rows.iter().filter(|t| t["role"] == *role).collect();
        let reference: Vec<&Value> = suite::suite().iter().filter(|t| t["role"] == *role).collect();
        tasks.len() < reference.len() || reference.iter().any(|t| {
            if js_truthy(t.get("guard")) || t["id"] == "allow" {
                !tasks.iter().any(|other| *other == *t)
            } else {
                !tasks.iter().any(|other| other["group"] == t["group"])
            }
        })
    }).map(str::to_owned).collect();
    let mut reference = json!({"id": id, "version": reference["version"], "sha256": sha});
    if let Some(title) = meta.get("title") {
        reference["title"] = title.clone();
    }
    Ok(Dataset { reference, rows, exploratory })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn seed() -> (Value, Vec<Value>) {
        let rows: Vec<Value> = suite::suite().to_vec();
        let digest = sha256_hex(rows.iter().map(|t| format!("{t}\n")).collect::<String>().as_bytes());
        (json!({"id": "full-suite", "version": 1, "sha256": digest}), rows)
    }
    fn serving(meta_extra: Value, rows: Vec<Value>) -> GetFn {
        Arc::new(move |path| {
            let mut meta = json!({"id": "full-suite", "version": 1, "type": "arena", "title": "전체"});
            meta.as_object_mut().unwrap().extend(meta_extra.as_object().unwrap().clone());
            let rows = rows.clone();
            Box::pin(async move {
                if path.starts_with("/version?") { Ok(json!({"meta": meta, "rows": rows})) } else { Ok(json!([])) }
            })
        })
    }
    fn with_sha(reference: &Value, rows: &[Value]) -> Value {
        json!({"sha256": sha256_hex(rows.iter().map(|t| format!("{t}\n")).collect::<String>().as_bytes())})
            .as_object().unwrap().iter().fold(reference.clone(), |mut r, (k, v)| { r[k] = v.clone(); r })
    }
    #[tokio::test]
    async fn the_full_suite_resolves_and_is_not_exploratory() {
        let (reference, rows) = seed();
        let meta = json!({"sha256": reference["sha256"]});
        let d = resolve_dataset(&reference, &serving(meta, rows)).await.unwrap();
        assert!(d.exploratory.is_empty());
        assert_eq!(d.reference, json!({"id": "full-suite", "version": 1, "sha256": reference["sha256"], "title": "전체"}));
    }
    #[tokio::test]
    async fn a_changed_row_or_a_lying_hash_is_refused() {
        let (reference, mut rows) = seed();
        rows[0]["prompt"] = json!("changed");
        let meta = json!({"sha256": reference["sha256"]});
        let msg = |r: Res<Dataset>| match r { Err(Fail::Input(m)) => m, Ok(_) => "ok".into(), Err(e) => format!("{e:?}") };
        assert_eq!(msg(resolve_dataset(&reference, &serving(meta, rows.clone())).await), "Coral 버전의 SHA-256 검증에 실패했습니다.");
        // A consistent but different dataset must still match the pinned reference hash.
        let swapped = with_sha(&reference, &rows);
        let meta = json!({"sha256": swapped["sha256"]});
        assert_eq!(msg(resolve_dataset(&reference, &serving(meta, rows)).await), "Coral 버전의 SHA-256 검증에 실패했습니다.");
    }
    #[tokio::test]
    async fn a_subset_is_exploratory_and_malformed_references_are_rejected() {
        let (_, all) = seed();
        let rows: Vec<Value> = all.into_iter().filter(|t| t["role"] == "fin" && t["id"] != "lookup").collect();
        let reference = with_sha(&json!({"id": "subset", "version": 2}), &rows);
        let meta = json!({"id": "subset", "version": 2, "sha256": reference["sha256"]});
        let get: GetFn = { let g = serving(meta, rows); g };
        let d = resolve_dataset(&reference, &get).await.unwrap();
        assert_eq!(d.exploratory, ["manta", "fin"]);
        for bad in [json!({"id": "X", "version": 1, "sha256": "a".repeat(64)}), json!({"id": "ok-id", "version": 0, "sha256": "a".repeat(64)}), json!({"id": "ok-id", "version": 1, "sha256": "zz"}), json!("text")] {
            assert!(matches!(resolve_dataset(&bad, &get).await, Err(Fail::Input(m)) if m == "잘못된 데이터셋 참조입니다."));
        }
    }
    #[tokio::test]
    async fn an_unreachable_coral_reports_a_connection_message() {
        let get: GetFn = Arc::new(|_| Box::pin(async { Err("refused".to_owned()) }));
        assert!(matches!(catalog(&get).await, Err(Fail::Input(m)) if m.starts_with("Coral에서 선택한 버전을")));
    }
}
