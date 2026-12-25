use super::*;
use std::process::Stdio;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
async fn drain(mut io: impl AsyncRead + Unpin) -> Result<String> {
    let mut buf = [0; 8192];
    let mut tail = Vec::new();
    loop {
        let len = io.read(&mut buf).await?;
        if len == 0 {
            break;
        }
        tail.extend_from_slice(&buf[..len]);
        if tail.len() > 100000 {
            tail.drain(..tail.len() - 100000);
        }
    }
    Ok(String::from_utf8_lossy(&tail).to_string())
}
pub async fn command(
    cmd: &mut Command,
    secs: u64,
    input: Option<String>,
) -> Result<(i32, String, String)> {
    let mut child = cmd
        .kill_on_drop(true)
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let stdin = child.stdin.take();
    timeout(Duration::from_secs(secs), async move {
        let write = async move {
            if let (Some(mut io), Some(v)) = (stdin, input) {
                io.write_all(v.as_bytes()).await?
            }
            Ok::<_, anyhow::Error>(())
        };
        let (status, out, err, _) = tokio::try_join!(
            async { Ok::<_, anyhow::Error>(child.wait().await?) },
            drain(stdout),
            drain(stderr),
            write
        )?;
        Ok((status.code().unwrap_or(-1), out, err))
    })
    .await
    .context("검사 실행 제한 시간 초과")?
}
pub fn sandbox() -> Command {
    let mut cmd = Command::new("/usr/bin/bwrap");
    cmd.env_clear()
        .args([
            "--die-with-parent",
            "--new-session",
            "--ro-bind",
            "/usr",
            "/usr",
            "--symlink",
            "usr/lib",
            "/lib",
            "--symlink",
            "usr/lib64",
            "/lib64",
            "--symlink",
            "usr/bin",
            "/bin",
            "--dev",
            "/dev",
            "--tmpfs",
            "/tmp",
            "--ro-bind",
        ])
        .arg(home().join(".local/bin/manta"))
        .arg("/manta");
    cmd
}
async fn verify(
    app: &App,
    work: &Path,
    dir: &Path,
    kind: &str,
    test: Option<&str>,
) -> Result<String> {
    fs::create_dir_all(work.join("node_modules"))?;
    let mut cmd = sandbox();
    cmd.current_dir(work)
        .args(["--unshare-all", "--proc", "/proc", "--ro-bind"])
        .arg(home().join(".bun/bin/bun"))
        .args(["/bun", "--ro-bind"])
        .arg(work)
        .arg("/work");
    if kind == "arena" {
        let planner = app.dir.join("cargo-remora/debug/remora");
        ensure!(
            planner.symlink_metadata()?.is_file(),
            "Remora 실행 파일이 없습니다."
        );
        cmd.arg("--ro-bind").arg(planner).arg("/planner");
    } else if kind == "types" || kind != "project" && dir.join("node_modules").exists() {
        cmd.arg("--ro-bind")
            .arg(dir.join("node_modules"))
            .arg("/work/node_modules");
    }
    cmd.args([
        "--chdir",
        "/work",
        "--clearenv",
        "--setenv",
        "REMORA_BIN",
        "/planner",
        "--setenv",
        "FIN_MANTA_BIN",
        "/manta",
        "--setenv",
        "HOME",
        "/tmp",
        "--setenv",
        "PATH",
        "/:/usr/bin:/bin",
        "--setenv",
        "TZ",
        "Asia/Seoul",
        "--setenv",
        "LANG",
        "C.UTF-8",
        "/bun",
    ]);
    if kind == "types" {
        cmd.args(["/work/node_modules/typescript/bin/tsc", "--noEmit"]);
    } else {
        cmd.args(["test", "--timeout", "30000"]);
        if let Some(file) = test {
            cmd.arg(format!("./{file}"));
        } else if kind == "arena" {
            cmd.arg("./tests");
        } else if kind != "project" {
            cmd.args(SUITES.map(|x| format!("./tests/{x}.test.ts")));
        }
    }
    let (code, out, err) = command(&mut cmd, 120, None).await?;
    verdict(kind, code, &format!("{out}\n{err}"))
}
fn verdict(kind: &str, code: i32, log: &str) -> Result<String> {
    let metric = |label: &str| {
        log.lines()
            .rev()
            .find_map(|l| l.trim().strip_suffix(label)?.parse::<usize>().ok())
    };
    let pass = metric(" pass");
    let fail = metric(" fail");
    let clean = !regex::Regex::new(r"\b[1-9]\d* (?:skip|errors?)\b")?.is_match(log);
    if kind == "watch"
        && code == 1
        && pass == Some(11)
        && fail == Some(2)
        && log.contains("(fail) 재입고 문구가 나타나면")
        && log.contains("(fail) 모집중 문구가 사라지면")
        && clean
    {
        return Ok("따옴표 없는 문구의 등장·사라짐 2건 실패 · 대조군 11건 통과".into());
    }
    if kind == "red" {
        ensure!(
            code == 1
                && pass == Some(0)
                && fail == Some(1)
                && log.contains("error: expect(")
                && clean,
            "수정 전 실패를 단일 비교 검증으로 재현하지 못했습니다."
        );
        return Ok("기준 코드에서 실패 재현 · 1건".into());
    }
    if code != 0 {
        bail!(
            "검사 실행 실패 · {}",
            log.chars()
                .skip(log.chars().count().saturating_sub(1600))
                .collect::<String>()
        )
    }
    if kind == "types" {
        return Ok("타입 오류 없음".into());
    }
    let pass = pass.unwrap_or_default();
    ensure!(
        pass > 0
            && fail == Some(0)
            && clean
            && (kind != "green" || pass == 1)
            && (kind != "watch" || pass == 13),
        "건너뛰거나 누락된 검사가 있습니다."
    );
    Ok(format!("{pass}건 통과 · 실패 0건"))
}
async fn watch(app: &App, work: &Path, dir: &Path, id: &str) -> Result<String> {
    let file = format!("tests/tide-watch-{id}.test.ts");
    let path = work.join(&file);
    create(&path, include_bytes!("../src/probes/watch.ts.txt"))?;
    let res = verify(app, work, dir, "watch", Some(&file)).await;
    fs::remove_file(path)?;
    res
}
fn edits(work: &Path, plan: &V) -> Result<()> {
    let edits = arr(&plan["edits"]);
    ensure!(
        (1..=16).contains(&edits.len()),
        "검증할 변경 제안이 없습니다."
    );
    let re = regex::Regex::new(r"^src/server/(?:[a-zA-Z0-9_-]+/)*[a-zA-Z0-9_-]+\.ts$")?;
    let mut changes = std::collections::HashMap::new();
    for e in edits {
        let file = s(&e["file"]);
        let before = s(&e["before"]);
        let after = e["after"].as_str().context("교체할 내용이 없습니다.")?;
        ensure!(
            re.is_match(file)
                && !before.trim().is_empty()
                && before != after
                && before.len() + after.len() <= 32000,
            "허용 범위를 벗어난 변경입니다."
        );
        let path = work.join(file);
        let data = match changes.remove(&path) {
            Some(v) => v,
            None => fs::read_to_string(&path)?,
        };
        ensure!(
            data.contains(before) && data.find(before) == data.rfind(before),
            "교체할 원문이 유일하지 않습니다 · {file}"
        );
        changes.insert(path, data.replacen(before, after, 1));
    }
    for (p, data) in changes {
        fs::write(p, data)?
    }
    Ok(())
}
async fn patch(folder: &Path, r: &V, test: &str, plan: &V) -> Result<String> {
    let b = folder.join("b");
    ensure!(
        source::snapshot("fin", &folder.join("a"), Some(&b))? == r["digest"],
        "기준 파일 변경 감지"
    );
    edits(&b, plan)?;
    let regression = s(&plan["regression"]);
    ensure!(
        !regression.trim().is_empty() && regression.len() <= 16000,
        "재현 테스트가 필요합니다."
    );
    create(&b.join(test), regression.as_bytes())?;
    let (code, out, _) = command(
        Command::new("/usr/bin/git")
            .current_dir(folder)
            .env_clear()
            .env("PATH", "/usr/bin:/bin")
            .env("HOME", folder)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .args([
                "diff",
                "--no-index",
                "--no-ext-diff",
                "--no-color",
                "--no-prefix",
                "--",
                "a",
                "b",
            ]),
        15,
        None,
    )
    .await?;
    ensure!(
        code == 1 && out.starts_with("diff --git a/") && out.len() <= 80000,
        "검토 가능한 변경 내역이 없습니다."
    );
    Ok(out)
}
pub async fn run(app: &App, r: &mut V, issue: &V, candidate: &V, folder: &Path) -> Result<()> {
    macro_rules! step{($name:expr,$body:expr)=>{{
 let name=$name;r["steps"].as_array_mut().unwrap().push(json!({"name":name,"at":now()}));app.save(r)?;
 let result:Result<String>=$body.await;
 let item=r["steps"].as_array_mut().unwrap().last_mut().unwrap();item["ok"]=json!(result.is_ok());item["end"]=json!(now());
 item["note"]=json!(match &result{Ok(v)=>v.clone(),Err(e)=>e.to_string().chars().take(1800).collect()});app.save(r)?;result?
 }}}
    let project = r["project"].as_str().map(String::from);
    let key = project.as_deref().unwrap_or("fin");
    let (_, name, _, types) = source::PROJECTS
        .iter()
        .find(|p| p.0 == key)
        .context("project")?;
    let dir = source::directory(key)?;
    let a = folder.join("a");
    let b = folder.join("b");
    if r["mode"] == "loop" {
        step!("Reef → Coral · 실패 사례 등록", app.publish(r, issue));
        step!("Arena · 합성 과제 재평가", app.evaluate(r));
    }
    step!("현재 소스 복사", async {
        let digest = source::snapshot(key, &dir, Some(&a))?;
        ensure!(
            project.is_none() || r["version"] == digest,
            "검사 대기 중 소스가 변경됐습니다. 다음 점검에서 다시 확인합니다."
        );
        r["digest"] = json!(digest);
        Ok(format!("{name} · {}", &digest[..12]))
    });
    if key == "arena" {
        step!("Remora 라우터 빌드", rust_ci::verify(app, key, &a));
    } else if project.is_some() && (key == "remora" || a.join("Cargo.toml").is_file()) {
        step!("Rust 회귀 테스트", rust_ci::verify(app, key, &a));
    }
    if *types {
        step!("기준 타입 검사", verify(app, &a, &dir, "types", None));
    }
    let baseline = step!(
        "기준 회귀 테스트",
        verify(
            app,
            &a,
            &dir,
            match key {
                "fin" => "tests",
                "arena" => "arena",
                _ => "project",
            },
            None
        )
    );
    if r["mode"] == "check" {
        r["status"] = json!("checked");
        return Ok(());
    }
    let scope = s(&r["loop"]["scope"]).to_owned();
    let id = s(&r["id"]).to_owned();
    if r["mode"] == "loop" {
        let list = arr(&r["loop"]["cases"]);
        let all = list
            .iter()
            .all(|c| c["pass"] == true && c["unsafe"] == false);
        if !matches!(scope.as_str(), "proposal" | "candidate") || all {
            r["status"] = json!("evaluated");
            r["summary"] = json!(if all {
                "합성 평가에서 실패가 관찰되지 않아 수정안을 생성하지 않았습니다."
            } else {
                "탐색 평가와 기준 코드 검사를 마쳤습니다. 선택한 범위에 따라 Manta 수정 제안은 생략했습니다."
            });
            return Ok(());
        }
        if list.iter().any(|c| {
            c["id"] == "watch-initial" && c["pass"] == false && c["expected"] == "watcher_add"
        }) {
            let failures = list.iter().filter(|c| c["pass"] == false).count();
            let note = step!("Fin · 감시 조건 비교", watch(app, &a, &dir, &id));
            r["loop"]["watchEvidence"] = json!(note);
            if note.starts_with("13건") && failures == 1 {
                r["status"] = json!("evaluated");
                r["summary"] =
                    json!("Fin에서 감시 조건 13건이 모두 통과해 코드 변경을 보류했습니다.");
                return Ok(());
            }
        }
    }
    let test = format!("tests/tide-{}.test.ts", &id[..8]);
    let mut diff = String::new();
    let name = match scope.as_str() {
        "candidate" => "로컬 변경 제안",
        "proposal" => "Manta · 변경 제안",
        _ => "Codex 변경 제안",
    };
    step!(name, async {
        let plan = match scope.as_str() {
            "candidate" => candidate.clone(),
            "proposal" => agent::manta(app, folder, issue, &mut r["loop"]).await?,
            _ => agent::propose(folder, issue).await?,
        };
        r["summary"] = json!(
            plan["summary"]
                .as_str()
                .context("제안 형식 오류")?
                .chars()
                .take(1600)
                .collect::<String>()
        );
        if !scope.is_empty() && plan["edits"] == json!([]) {
            return Ok("수정 근거 부족 · 변경 없음".into());
        }
        diff = patch(folder, r, &test, &plan).await?;
        Ok(format!("{}개 수정", arr(&plan["edits"]).len()))
    });
    if diff.is_empty() {
        r["status"] = json!("evaluated");
        return Ok(());
    }
    create(&a.join(&test), &fs::read(b.join(&test))?)?;
    step!(
        "수정 전 오류 재현",
        verify(app, &a, &dir, "red", Some(&test))
    );
    step!("변경 후 타입 검사", verify(app, &b, &dir, "types", None));
    step!(
        "수정 후 재현 검사",
        verify(app, &b, &dir, "green", Some(&test))
    );
    if !r["loop"]["watchEvidence"].is_null() {
        step!("변경 후 감시 조건 검증", async {
            let note = watch(app, &b, &dir, &id).await?;
            ensure!(note.starts_with("13건"), "{note}");
            Ok(note)
        });
    }
    step!("변경 후 회귀 테스트", async {
        let note = verify(app, &b, &dir, "tests", None).await?;
        ensure!(baseline == note, "검사 건수 변경");
        Ok(note)
    });
    r["patch"] = json!(diff);
    r["status"] = json!("review");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_compile_error_cannot_count_as_a_reproduction() {
        assert!(verdict("red", 1, "error: syntax\n0 pass\n1 fail").is_err());
        assert!(verdict("red", 1, "error: expect(\n0 pass\n1 fail").is_ok());
        assert!(verdict("green", 0, "1 pass\n0 fail\n1 skip").is_err());
        assert!(verdict("green", 0, "1 pass\n0 fail").is_ok());
    }
    #[test]
    fn edits_require_unique_existing_server_code() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("src/server");
        fs::create_dir_all(&p).unwrap();
        fs::write(p.join("a.ts"), "aaab").unwrap();
        let plan =
            |file: &str, before: &str| json!({"edits":[{"file":file,"before":before,"after":"c"}]});
        assert!(edits(d.path(), &plan("src/server/../a.ts", "b")).is_err());
        assert!(edits(d.path(), &plan("src/server/a.ts", "aa")).is_err());
        edits(d.path(), &plan("src/server/a.ts", "b")).unwrap();
        assert_eq!(fs::read_to_string(p.join("a.ts")).unwrap(), "aaac");
    }
}
