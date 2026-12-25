// Compile the same snapshot as the TS checks. Only cached crates and the
// selected toolchain are visible, never the user's Cargo config or credentials.
use super::*;
pub async fn verify(app: &App, key: &str, work: &Path) -> Result<String> {
    ensure!(matches!(key, "fin" | "reef" | "arena" | "remora"));
    let remora = matches!(key, "arena" | "remora");
    let (code, sysroot, _) = worker::command(
        Command::new(home().join(".cargo/bin/rustc"))
            .args(["--print", "sysroot"])
            .env_clear()
            .env("HOME", home())
            .env("PATH", "/usr/bin:/bin"),
        10,
        None,
    )
    .await?;
    let rust = Path::new(sysroot.trim());
    ensure!(
        code == 0 && rust.is_absolute() && rust.join("bin/cargo").is_file(),
        "Rust 도구 경로를 확인하세요."
    );
    let cache = app
        .dir
        .join(format!("cargo-{}", if remora { "remora" } else { key }));
    fs::create_dir_all(&cache)?;
    ensure!(cache.symlink_metadata()?.is_dir());
    let mut cmd = worker::sandbox();
    cmd.args([
        "--unshare-all",
        "--proc",
        "/proc",
        "--symlink",
        "/usr/bin/gcc",
        "/etc/alternatives/cc",
        "--ro-bind",
    ])
    .arg(rust)
    .args(["/rust", "--ro-bind"])
    .arg(home().join(".cargo/registry"))
    .args(["/tmp/cargo/registry", "--ro-bind"])
    .arg(work)
    .args(["/work", "--bind"])
    .arg(cache)
    .args([
        "/target",
        "--chdir",
        if remora { "/work/remora" } else { "/work" },
        "--clearenv",
        "--setenv",
        "REMORA_TEST_MANTA_BIN",
        "/manta",
        "--setenv",
        "HOME",
        "/tmp",
        "--setenv",
        "PATH",
        "/rust/bin:/usr/bin:/bin",
        "--setenv",
        "CARGO_HOME",
        "/tmp/cargo",
        "--setenv",
        "CARGO_TARGET_DIR",
        "/target",
        "--setenv",
        "CARGO_PROFILE_TEST_DEBUG",
        "0",
        "--setenv",
        "CARGO_INCREMENTAL",
        "0",
        "/rust/bin/cargo",
        if key == "arena" { "build" } else { "test" },
        "--offline",
        "--locked",
        "--jobs",
        "2",
    ]);
    if key == "arena" {
        cmd.args(["--bin", "remora"]);
    } else if key == "remora" {
        cmd.args(["--workspace", "--", "--include-ignored"]);
    }
    let (code, out, err) = worker::command(&mut cmd, 1200, None).await?;
    if code != 0 {
        let log = format!("{out}\n{err}");
        bail!(
            "Rust 검사 실패 · {}",
            log.chars()
                .skip(log.chars().count().saturating_sub(1400))
                .collect::<String>()
        )
    }
    if key == "arena" {
        return Ok("격리된 소스에서 Remora 라우터 빌드 완료".into());
    }
    let re = regex::Regex::new(
        r"(?m)^test result: ok\. (\d+) passed; 0 failed; 0 ignored; 0 measured; 0 filtered out;",
    )?;
    let count: usize = re
        .captures_iter(&out)
        .filter_map(|c| c[1].parse::<usize>().ok())
        .sum();
    ensure!(
        count > 0 && re.find_iter(&out).count() == out.matches("test result:").count(),
        "Rust 검사 누락 또는 건너뜀"
    );
    Ok(format!("{count}건 통과 · 실패 0건"))
}
