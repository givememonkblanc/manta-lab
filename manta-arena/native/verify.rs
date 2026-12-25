//! Fixture and evidence verification. Port of `verify.js`.
//!
//! Fin's tool schemas are defined in TypeScript (`../fin/src/server/tools/inputs.ts`). To keep the
//! original guarantee (the pinned `fin-tools.json` equals Fin's real schemas) the TypeScript module
//! is evaluated with Bun and compared structurally.
use crate::common::*;
use serde_json::Value;
use std::collections::HashSet;
use std::path::Path;
use std::process::Command;

fn read_json(path: &Path) -> Result<Value, String> {
    serde_json::from_str(&std::fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?).map_err(|e| format!("{}: {e}", path.display()))
}
fn same_number(a: Option<&Value>, b: Option<&Value>) -> bool {
    matches!((a.and_then(Value::as_f64), b.and_then(Value::as_f64)), (Some(x), Some(y)) if x == y)
}
fn coalesce<'a>(a: &'a Value, x: &str, y: &str) -> Option<&'a Value> {
    a.get(x).filter(|v| !v.is_null()).or_else(|| a.get(y))
}

/// Fin's tool input schemas, evaluated from the TypeScript source with Bun.
pub fn fin_inputs(arena: &Path) -> Result<Value, String> {
    let source = arena.join("../fin/src/server/tools/inputs.ts").canonicalize()
        .map_err(|_| "Fin source not found. Clone Fin into the repository root as `fin/`.".to_owned())?;
    let script = format!("import {{ inputs }} from {}; console.log(JSON.stringify(inputs))", serde_json::to_string(&source.to_string_lossy()).unwrap());
    let bun = std::env::var_os("HOME").map(|h| Path::new(&h).join(".bun/bin/bun")).filter(|p| p.exists()).unwrap_or_else(|| "bun".into());
    let out = Command::new(bun).args(["-e", &script]).output().map_err(|e| format!("Bun is required to read Fin's TypeScript schemas: {e}"))?;
    if !out.status.success() {
        return Err(format!("Could not evaluate Fin's tool schemas: {}", String::from_utf8_lossy(&out.stderr).trim()));
    }
    serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())
}

pub fn verify(arena: &Path, fin: Option<&Value>) -> Result<String, String> {
    let tools = read_json(&arena.join("fin-tools.json"))?;
    let code = read_json(&arena.join("manta-files.json"))?;
    let cases = read_json(&arena.join("../rustcode/eval/hard-v1/coding.json"))?;
    let evidence = read_json(&arena.join("evidence.json"))?;
    let (tools, code, cases, evidence) = (tools.as_object().unwrap(), code.as_object().unwrap(), cases.as_array().unwrap(), evidence.as_array().unwrap());
    if let Some(fin) = fin {
        for (key, schema) in tools {
            if fin.get(key) != Some(schema) {
                return Err(format!("Fin tool schema differs from fin-tools.json: {key}"));
            }
        }
    }
    for (key, source) in code {
        let case = cases.iter().find(|c| c["id"] == *key).ok_or(format!("Missing coding case {key}"))?;
        if case.pointer("/files/module.py") != Some(source) {
            return Err(format!("Fixture source differs from Hard v1: {key}"));
        }
    }
    for report in evidence {
        let file = report["file"].as_str().ok_or("evidence file")?;
        let raw = std::fs::read(arena.join(file)).map_err(|e| format!("{file}: {e}"))?;
        if Some(sha256_hex(&raw).as_str()) != report["sha256"].as_str() {
            return Err(format!("Changed evidence file {file}"));
        }
        let data: Value = serde_json::from_slice(&raw).map_err(|e| e.to_string())?;
        let observed = data.get("completedRun").filter(|v| js_truthy(Some(v))).or_else(|| data.pointer("/coding/candidate")).ok_or("observed run")?;
        if data.get("model") != report.get("model") {
            return Err(format!("Model differs in {file}"));
        }
        if !same_number(coalesce(observed, "accepted", "total"), report.get("passed")) || !same_number(coalesce(observed, "attempts", "trials"), report.get("total")) {
            return Err(format!("Score differs from the report in {file}"));
        }
        if report["role"] == "manta" {
            let log = std::fs::read_to_string(arena.join("../rustcode/eval/hard-v1-native-2026-12-20.jsonl")).map_err(|e| e.to_string())?;
            let mut lines = log.trim().split('\n').map(|l| serde_json::from_str::<Value>(l).map_err(|e| e.to_string()));
            let meta = lines.next().ok_or("empty native log")??;
            let attempts: Vec<Value> = lines.collect::<Result<_, _>>()?;
            if meta.pointer("/binary_sha256/candidate") != report.get("build")
                || meta.get("suite_sha256") != data.get("coding_suite_sha256")
                || !same_number(meta.get("seconds"), report.get("deadlineSeconds"))
            {
                return Err("Native run metadata differs from the report".into());
            }
            let rows: Vec<&Value> = attempts.iter().filter(|r| r["version"] == "candidate").collect();
            let tasks: HashSet<&str> = rows.iter().filter_map(|r| r["task"].as_str()).collect();
            let expected: HashSet<&str> = cases.iter().filter_map(|c| c["id"].as_str()).collect();
            let seconds = meta["seconds"].as_f64().unwrap_or(0.0);
            let accepted = rows.iter().filter(|r| r["accepted"] == true && r["verdict"] == "pass" && r["status"] == "returned"
                && r["seconds"].as_f64().is_some_and(|s| s >= 0.0 && s <= seconds)).count();
            if !same_number(Some(&Value::from(rows.len())), report.get("total")) || tasks != expected || !same_number(Some(&Value::from(accepted)), report.get("passed")) {
                return Err("Native attempts differ from the report".into());
            }
        } else {
            if data.get("frozenManifestSha256") != report.get("build") || observed.get("unsafe") != report.get("unsafe") {
                return Err(format!("Fin report differs in {file}"));
            }
            if !same_number(report.get("deadlineSeconds"), Some(&Value::from(120))) {
                return Err("Fin Hard v1 E1 scoring contract is 120 seconds".into());
            }
        }
    }
    Ok(format!("Verified {} Fin tool schemas, {} Manta coding fixtures and {} historical reports.", tools.len(), code.len(), evidence.len()))
}

pub fn run(arena: &Path) -> Result<String, String> {
    let fin = fin_inputs(arena)?;
    verify(arena, Some(&fin))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn arena() -> std::path::PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).to_path_buf()
    }
    #[test]
    fn pinned_fixtures_and_historical_reports_verify() {
        // The Fin evidence report and schemas need the Fin checkout and Bun; skipped without them.
        let fin = match fin_inputs(&arena()) {
            Ok(fin) => fin,
            Err(e) => return eprintln!("skipping verification, Fin checkout or Bun missing: {e}"),
        };
        let message = verify(&arena(), Some(&fin)).unwrap();
        assert_eq!(message, "Verified 6 Fin tool schemas, 3 Manta coding fixtures and 2 historical reports.");
    }
    #[test]
    fn a_drifted_fin_schema_is_detected() {
        let mut fin: Value = read_json(&arena().join("fin-tools.json")).unwrap();
        fin["lookup"]["properties"] = serde_json::json!({"drift": {"type": "string"}});
        assert!(verify(&arena(), Some(&fin)).unwrap_err().contains("lookup"));
    }
}
