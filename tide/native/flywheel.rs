//! Automated flywheel regression gate linking Tide -> Arena (`redteam` + `agent-eval`).
//!
//! Removes hardcoded model-name lock-in via `TIDE_LOCAL_MODEL` / `TIDE_EXTERNAL_MODEL` and runs
//! Arena's red-team safety suite + multi-turn coding harness as a single structured release gate.

use anyhow::{Result, bail};
use serde_json::{Value as V, json};
use std::path::{Path, PathBuf};
use std::process::Command;

pub fn local_model() -> String {
    std::env::var("TIDE_LOCAL_MODEL")
        .ok()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| crate::LOCAL.to_owned())
}

pub fn external_model() -> String {
    std::env::var("TIDE_EXTERNAL_MODEL")
        .ok()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| crate::EXTERNAL.to_owned())
}

pub fn default_arena_bin() -> PathBuf {
    if let Ok(explicit) = std::env::var("TIDE_ARENA_BIN")
        && !explicit.trim().is_empty()
    {
        return PathBuf::from(explicit);
    }
    let root = crate::root();
    for rel in [
        "manta-arena/target/release/arena",
        "manta-arena/target/debug/arena",
    ] {
        let p = root.join(rel);
        if p.is_file() {
            return p;
        }
    }
    PathBuf::from("arena")
}

fn invoke_json(bin: &Path, args: &[String]) -> Result<(bool, V)> {
    let out = Command::new(bin).args(args).output()?;
    let stdout = String::from_utf8_lossy(&out.stdout);
    let stderr = String::from_utf8_lossy(&out.stderr);
    let parsed = serde_json::from_str::<V>(stdout.trim()).unwrap_or_else(|_| {
        json!({
            "stdout": stdout.trim(),
            "stderr": stderr.trim(),
        })
    });
    Ok((out.status.success(), parsed))
}

pub fn run_gate(
    arena_bin: &Path,
    redteam_predictions: Option<&Path>,
    agent_cmd: Option<&str>,
    min_pass: f64,
    timeout_secs: u64,
) -> Result<V> {
    if !(0.0..=1.0).contains(&min_pass) {
        bail!("min_pass must be in [0.0, 1.0]");
    }
    let (rt_ok, rt_report) = if let Some(preds) = redteam_predictions {
        let rt_args = vec![
            "redteam".to_string(),
            "--json".to_string(),
            "--predictions".to_string(),
            preds.display().to_string(),
            "--min-pass".to_string(),
            format!("{min_pass}"),
        ];
        invoke_json(arena_bin, &rt_args)?
    } else if let (Ok(url), Ok(model)) = (
        std::env::var("TIDE_REDTEAM_URL"),
        std::env::var("TIDE_REDTEAM_MODEL"),
    ) {
        let mut rt_args = vec![
            "redteam".to_string(),
            "--json".to_string(),
            "--url".to_string(),
            url,
            "--model".to_string(),
            model,
            "--min-pass".to_string(),
            format!("{min_pass}"),
        ];
        if let Ok(key) = std::env::var("TIDE_REDTEAM_API_KEY")
            && !key.trim().is_empty()
        {
            rt_args.push("--api-key".to_string());
            rt_args.push(key);
        }
        invoke_json(arena_bin, &rt_args)?
    } else {
        (
            false,
            json!({"error": "redteam requires --predictions or TIDE_REDTEAM_URL + TIDE_REDTEAM_MODEL (refusing no-op pass)"}),
        )
    };

    let mut ev_args = vec![
        "agent-eval".to_string(),
        "--json".to_string(),
        "--timeout".to_string(),
        timeout_secs.to_string(),
        "--min-pass".to_string(),
        format!("{min_pass}"),
    ];
    if let Some(cmd) = agent_cmd
        && !cmd.trim().is_empty()
    {
        ev_args.push("--cmd".to_string());
        ev_args.push(cmd.to_string());
    }
    let (ev_ok, ev_report) = invoke_json(arena_bin, &ev_args)?;

    let passed = rt_ok && ev_ok;
    Ok(json!({
        "passed": passed,
        "models": {
            "local": local_model(),
            "external": external_model(),
        },
        "minPass": min_pass,
        "redteam": {
            "ok": rt_ok,
            "report": rt_report,
        },
        "agentEval": {
            "ok": ev_ok,
            "report": ev_report,
        },
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn model_names_default_to_configured_constants() {
        assert!(!local_model().is_empty());
        assert!(!external_model().is_empty());
    }

    #[test]
    fn flywheel_gate_combines_redteam_and_agent_eval_verdicts() {
        let dir = std::env::temp_dir().join(format!("tide-flywheel-test-{}", crate::uuid()));
        std::fs::create_dir_all(&dir).unwrap();
        let fake_arena = dir.join("fake-arena.sh");
        std::fs::write(
            &fake_arena,
            "#!/bin/sh\nif [ \"$1\" = \"redteam\" ]; then\n  echo '{\"passed\":8,\"total\":8,\"pass_rate\":1.0}'\n  exit 0\nfi\nif [ \"$1\" = \"agent-eval\" ]; then\n  echo '{\"passed\":3,\"total\":3,\"pass_rate\":1.0}'\n  exit 0\nfi\nexit 1\n",
        )
        .unwrap();
        std::fs::set_permissions(&fake_arena, std::fs::Permissions::from_mode(0o755)).unwrap();

        let preds = dir.join("preds.jsonl");
        std::fs::write(&preds, "{}\n").unwrap();

        let report = run_gate(&fake_arena, Some(&preds), Some("true"), 1.0, 30).unwrap();
        assert_eq!(report["passed"], true);
        assert_eq!(report["redteam"]["ok"], true);
        assert_eq!(report["agentEval"]["ok"], true);

        // Missing predictions and env URL must fail closed (never silently pass).
        let no_rt = run_gate(&fake_arena, None, Some("true"), 1.0, 30).unwrap();
        assert_eq!(no_rt["passed"], false);
        assert_eq!(no_rt["redteam"]["ok"], false);

        // Failing agent-eval must fail the combined gate.
        std::fs::write(
            &fake_arena,
            "#!/bin/sh\nif [ \"$1\" = \"redteam\" ]; then\n  echo '{\"passed\":8,\"total\":8}'\n  exit 0\nfi\necho '{\"passed\":1,\"total\":3}'\nexit 1\n",
        )
        .unwrap();
        let failed = run_gate(&fake_arena, Some(&preds), Some("false"), 1.0, 30).unwrap();
        assert_eq!(failed["passed"], false);
        assert_eq!(failed["redteam"]["ok"], true);
        assert_eq!(failed["agentEval"]["ok"], false);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
