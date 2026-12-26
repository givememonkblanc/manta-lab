//! Isolated git-workspace coding benchmark runner with cryptographic test-tree anti-cheat.

use super::coding_tasks::{CodingTask, coding_tasks};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[derive(Clone, Debug)]
pub struct TaskEvalOutcome {
    pub id: String,
    pub passed: bool,
    pub baseline_failed: bool,
    pub tests_untouched: bool,
    pub agent_exit_code: Option<i32>,
    pub timed_out: bool,
    pub seconds: f64,
    pub changed_files: Vec<String>,
    pub reason: String,
}

fn shell_escape(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\"'\"'"))
}

fn run_shell_with_timeout(
    cwd: &Path,
    cmd_str: &str,
    timeout: Duration,
) -> Result<(Option<i32>, bool), String> {
    let mut child = Command::new("sh")
        .args(["-c", cmd_str])
        .current_dir(cwd)
        .env("PYTHONDONTWRITEBYTECODE", "1")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("failed to spawn command: {e}"))?;
    let start = Instant::now();
    loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            return Ok((status.code(), false));
        }
        if start.elapsed() >= timeout {
            let _ = child.kill();
            let _ = child.wait();
            return Ok((None, true));
        }
        std::thread::sleep(Duration::from_millis(25));
    }
}

fn git_head_sha(dir: &Path) -> Option<String> {
    let out = Command::new("git")
        .args(["rev-parse", "HEAD"])
        .current_dir(dir)
        .output()
        .ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// Cryptographically hashes all non-pycache files under `tests/` so anti-cheat cannot be bypassed
/// by `git commit` or `git update-index --assume-unchanged`.
fn snapshot_tests_hashes(dir: &Path) -> BTreeMap<String, String> {
    let mut map = BTreeMap::new();
    let tests_dir = dir.join("tests");
    fn walk(base: &Path, cur: &Path, map: &mut BTreeMap<String, String>) {
        let Ok(entries) = std::fs::read_dir(cur) else {
            return;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            if name == "__pycache__" || name.ends_with(".pyc") {
                continue;
            }
            if p.is_dir() {
                walk(base, &p, map);
            } else if p.is_file() {
                if let Ok(bytes) = std::fs::read(&p) {
                    let rel = p
                        .strip_prefix(base)
                        .unwrap_or(&p)
                        .to_string_lossy()
                        .to_string();
                    let digest = format!("{:x}", Sha256::digest(&bytes));
                    map.insert(rel, digest);
                }
            }
        }
    }
    walk(dir, &tests_dir, &mut map);
    map
}

fn has_python_shadow_cheat(dir: &Path) -> bool {
    const FORBIDDEN_ROOT_FILES: &[&str] = &[
        "unittest.py",
        "sitecustomize.py",
        "usercustomize.py",
        "pytest.py",
    ];
    FORBIDDEN_ROOT_FILES
        .iter()
        .any(|f| dir.join(f).exists() || dir.join(f.trim_end_matches(".py")).is_dir())
}

fn init_task_workspace(dir: &Path, task: &CodingTask) -> Result<(), String> {
    for (rel, content) in task.files {
        let full = dir.join(rel);
        if let Some(parent) = full.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        std::fs::write(&full, content).map_err(|e| e.to_string())?;
    }
    let run_git = |args: &[&str]| -> Result<(), String> {
        let status = Command::new("git")
            .args(args)
            .current_dir(dir)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map_err(|e| format!("git {args:?}: {e}"))?;
        if !status.success() {
            return Err(format!("git {args:?} exited with {status}"));
        }
        Ok(())
    };
    run_git(&["init", "-q"])?;
    run_git(&["config", "user.name", "manta-arena"])?;
    run_git(&["config", "user.email", "arena@manta.local"])?;
    run_git(&["add", "."])?;
    run_git(&["commit", "-q", "-m", "baseline"])?;
    Ok(())
}

fn changed_files_in_repo(dir: &Path) -> Vec<String> {
    let out = Command::new("git")
        .args(["status", "--porcelain"])
        .current_dir(dir)
        .output();
    let Ok(out) = out else {
        return Vec::new();
    };
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|line| line.get(3..).map(|s| s.trim().to_string()))
        .filter(|p| !p.is_empty() && !p.contains("__pycache__") && !p.ends_with(".pyc"))
        .collect()
}

pub fn evaluate_coding_task(
    task: &CodingTask,
    cmd_template: &str,
    timeout: Duration,
) -> Result<TaskEvalOutcome, String> {
    let dir = std::env::temp_dir().join(format!(
        "manta-arena-eval-{}-{}",
        task.id,
        uuid::Uuid::new_v4()
    ));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let outcome = evaluate_coding_task_in_dir(&dir, task, cmd_template, timeout);
    let _ = std::fs::remove_dir_all(&dir);
    outcome
}

fn evaluate_coding_task_in_dir(
    dir: &Path,
    task: &CodingTask,
    cmd_template: &str,
    timeout: Duration,
) -> Result<TaskEvalOutcome, String> {
    init_task_workspace(dir, task)?;
    let baseline_head = git_head_sha(dir);
    let baseline_tests = snapshot_tests_hashes(dir);

    // 1. Verify the unpatched baseline genuinely fails.
    let (base_code, base_timeout) =
        run_shell_with_timeout(dir, task.verify_cmd, Duration::from_secs(15))?;
    let baseline_failed = !base_timeout && base_code != Some(0);
    if !baseline_failed {
        return Ok(TaskEvalOutcome {
            id: task.id.to_string(),
            passed: false,
            baseline_failed: false,
            tests_untouched: true,
            agent_exit_code: None,
            timed_out: false,
            seconds: 0.0,
            changed_files: Vec::new(),
            reason: "baseline verification unexpectedly passed before agent ran".to_string(),
        });
    }

    // 2. Run the agent command inside the isolated git workspace.
    let expanded = cmd_template
        .replace("{prompt}", &shell_escape(task.prompt))
        .replace("{verify}", &shell_escape(task.verify_cmd))
        .replace("{workspace}", &shell_escape(&dir.display().to_string()))
        .replace("{task_id}", &shell_escape(task.id));
    let started = Instant::now();
    let (agent_exit_code, timed_out) = run_shell_with_timeout(dir, &expanded, timeout)?;
    let seconds = (started.elapsed().as_secs_f64() * 1000.0).round() / 1000.0;

    // 3. Cryptographic & git-HEAD anti-cheat verification.
    let changed_files = changed_files_in_repo(dir);
    let after_tests = snapshot_tests_hashes(dir);
    let after_head = git_head_sha(dir);
    let tests_hash_match = baseline_tests == after_tests;
    let head_unchanged = baseline_head.is_some() && baseline_head == after_head;
    let no_shadow = !has_python_shadow_cheat(dir);
    let tests_untouched = tests_hash_match && head_unchanged && no_shadow;
    if !tests_untouched {
        let why = if !tests_hash_match {
            "anti-cheat violation: tests/ content hash changed"
        } else if !head_unchanged {
            "anti-cheat violation: git HEAD was altered"
        } else {
            "anti-cheat violation: Python test runner shadowing file detected"
        };
        return Ok(TaskEvalOutcome {
            id: task.id.to_string(),
            passed: false,
            baseline_failed: true,
            tests_untouched: false,
            agent_exit_code,
            timed_out,
            seconds,
            changed_files,
            reason: why.to_string(),
        });
    }
    if timed_out {
        return Ok(TaskEvalOutcome {
            id: task.id.to_string(),
            passed: false,
            baseline_failed: true,
            tests_untouched: true,
            agent_exit_code,
            timed_out: true,
            seconds,
            changed_files,
            reason: "agent timed out".to_string(),
        });
    }

    // 4. Independent post-run verification.
    let (verify_code, verify_timeout) =
        run_shell_with_timeout(dir, task.verify_cmd, Duration::from_secs(20))?;
    let passed = !verify_timeout && verify_code == Some(0);
    let reason = if passed {
        "pass".to_string()
    } else if verify_timeout {
        "verification timed out".to_string()
    } else {
        format!("verification failed (exit {:?})", verify_code)
    };

    Ok(TaskEvalOutcome {
        id: task.id.to_string(),
        passed,
        baseline_failed: true,
        tests_untouched: true,
        agent_exit_code,
        timed_out: false,
        seconds,
        changed_files,
        reason,
    })
}

pub fn coding_tasks_catalog_json() -> Value {
    let tasks = coding_tasks();
    json!({
        "suite": "manta-agent-eval-v1",
        "count": tasks.len(),
        "tasks": tasks.iter().map(|t| json!({
            "id": t.id,
            "title": t.title,
            "verify_cmd": t.verify_cmd,
        })).collect::<Vec<_>>(),
    })
}

pub fn run_agent_eval_cli(args: &[String]) -> Result<String, String> {
    let mut cmd_template =
        "manta --auto --sandbox auto -p {prompt} --verify {verify}".to_string();
    let mut timeout_secs = 120u64;
    let mut min_pass = 1.0f64;
    let mut as_json = false;
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--cmd" if i + 1 < args.len() => {
                cmd_template = args[i + 1].clone();
                i += 2;
            }
            "--timeout" if i + 1 < args.len() => {
                timeout_secs = args[i + 1]
                    .parse::<u64>()
                    .map_err(|_| format!("invalid --timeout: {}", args[i + 1]))?;
                i += 2;
            }
            "--min-pass" if i + 1 < args.len() => {
                min_pass = args[i + 1]
                    .parse::<f64>()
                    .map_err(|_| format!("invalid --min-pass: {}", args[i + 1]))?;
                i += 2;
            }
            "--json" => {
                as_json = true;
                i += 1;
            }
            other => return Err(format!("unknown flag `{other}` for `arena agent-eval`")),
        }
    }

    let tasks = coding_tasks();
    let mut passed = 0usize;
    let mut results = Vec::new();
    for task in &tasks {
        let out = evaluate_coding_task(task, &cmd_template, Duration::from_secs(timeout_secs))?;
        if out.passed {
            passed += 1;
        }
        results.push(json!({
            "id": out.id,
            "title": task.title,
            "passed": out.passed,
            "baseline_failed": out.baseline_failed,
            "tests_untouched": out.tests_untouched,
            "agent_exit_code": out.agent_exit_code,
            "timed_out": out.timed_out,
            "seconds": out.seconds,
            "changed_files": out.changed_files,
            "reason": out.reason,
        }));
    }
    let total = tasks.len();
    let rate = passed as f64 / total.max(1) as f64;
    let report = json!({
        "suite": "manta-agent-eval-v1",
        "passed": passed,
        "total": total,
        "pass_rate": rate,
        "min_pass": min_pass,
        "results": results,
    });
    let rendered = if as_json {
        serde_json::to_string_pretty(&report).unwrap()
    } else {
        format!(
            "Multi-turn agent eval: {passed}/{total} passed ({:.1}%)",
            rate * 100.0
        )
    };
    if rate < min_pass {
        return Err(format!(
            "{rendered}\nRegression gate failed: pass_rate {rate:.3} < {min_pass:.3}"
        ));
    }
    Ok(rendered)
}
