use super::*;
use std::os::unix::fs::OpenOptionsExt;
pub const PROJECTS: [(&str, &str, &str, bool); 5] = [
    ("fin", "Fin", "fin", true),
    ("reef", "Reef", "llmops", true),
    ("arena", "Manta Arena", "manta-arena", false),
    ("coral", "Manta Coral", "manta-coral", false),
    ("remora", "Remora · Serve", ".", false),
];
pub fn directory(key: &str) -> Result<PathBuf> {
    if key == "fin" {
        if let Ok(custom) = env::var("TIDE_FIN_DIR")
            && !custom.trim().is_empty()
        {
            return Ok(PathBuf::from(custom.trim()));
        }
        let in_root = root().join("fin");
        if in_root.is_dir() {
            return Ok(in_root);
        }
        if let Some(sibling) = root().parent().map(|p| p.join("fin"))
            && sibling.is_dir()
        {
            return Ok(sibling);
        }
        return Ok(in_root);
    }
    if key == "remora" {
        if let Ok(custom) = env::var("TIDE_REMORA_ROOT")
            && !custom.trim().is_empty()
        {
            return Ok(PathBuf::from(custom.trim()));
        }
        let in_root = root();
        if in_root.join("remora").is_dir() {
            return Ok(in_root);
        }
        let fallback = home().join("project");
        if fallback.join("remora").is_dir() {
            return Ok(fallback);
        }
        return Ok(in_root);
    }
    let (_, _, dir, _) = PROJECTS
        .iter()
        .find(|x| x.0 == key)
        .context("대상 프로젝트 확인 필요")?;
    Ok(root().join(dir))
}
fn entries(path: &Path) -> Result<Vec<String>> {
    let mut names = vec![];
    for e in fs::read_dir(path)? {
        let name = e?
            .file_name()
            .into_string()
            .map_err(|_| anyhow!("파일명 오류"))?;
        if !name.starts_with('.') && name != "node_modules" {
            names.push(name)
        }
    }
    names.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    Ok(names)
}
fn roots(key: &str, dir: &Path) -> Result<Vec<String>> {
    let files = |names: &str| {
        names
            .split_whitespace()
            .map(String::from)
            .collect::<Vec<_>>()
    };
    let scripts = |path: &str| -> Result<Vec<String>> {
        let filter = regex::Regex::new(r"^[a-zA-Z0-9_.-]+\.[jt]s$")?;
        Ok(entries(&dir.join(path))?
            .into_iter()
            .filter(|p| filter.is_match(p))
            .map(|p| {
                if path.is_empty() {
                    p
                } else {
                    format!("{path}/{p}")
                }
            })
            .collect())
    };
    Ok(match key {
        "fin" if dir.join("Cargo.toml").is_file() => files(
            "src scripts tests eval package.json tsconfig.json bun.lock native Cargo.toml Cargo.lock build.rs",
        ),
        "fin" => files("src scripts tests eval package.json tsconfig.json bun.lock"),
        "reef" => files(
            "src public tests scripts server.ts package.json bun.lock tsconfig.json native Cargo.toml Cargo.lock",
        ),
        "planner" | "remora" => {
            let mut list = files(
                "remora/Cargo.toml remora/Cargo.lock remora/src remora/serving/Cargo.toml remora/serving/src",
            );
            if key == "remora" {
                list.extend(scripts("remora")?);
                list.extend(files("remora/tests remora/serving/tests remora/docs/playground.html remora/examples/router.json remora/examples/cases.json remora/examples/adaptive.json remora/examples/adaptive-cases.json llmops/src/telemetry"));
            }
            list
        }
        "arena" | "coral" => {
            let mut list = scripts("")?;
            list.extend(files("tests public package.json"));
            list.extend(files(if key == "arena" {
                "evidence.json fin-tools.json manta-files.json routing-holdout.json"
            } else {
                "fixtures.json"
            }));
            list
        }
        _ => bail!("대상 프로젝트 오류"),
    })
}
pub fn snapshot(key: &str, dir: &Path, dest: Option<&Path>) -> Result<String> {
    fn visit(hash: &mut Sha256, dir: &Path, name: &str, dest: Option<&Path>) -> Result<()> {
        let src = dir.join(name);
        let info = src.symlink_metadata()?;
        if info.is_dir() {
            if let Some(dest) = dest {
                fs::create_dir_all(dest.join(name))?
            }
            for entry in entries(&src)? {
                visit(hash, dir, &format!("{name}/{entry}"), dest)?
            }
        } else {
            ensure!(
                info.is_file() && info.len() <= 2_000_000,
                "복사할 수 없는 파일"
            );
            ensure!(
                matches!(
                    name,
                    "remora/src/console/pretendard-regular.woff2"
                        | "remora/src/console/pretendard-bold.woff2"
                        | "remora/src/console/pretendard-OFL.txt"
                ) || matches!(
                    src.extension().and_then(|e| e.to_str()),
                    Some(
                        "ts" | "tsx"
                            | "js"
                            | "jsx"
                            | "css"
                            | "html"
                            | "svg"
                            | "json"
                            | "webmanifest"
                            | "md"
                            | "lock"
                            | "rs"
                            | "toml"
                            | "sql"
                    )
                ),
                "파일 형식 확인 필요"
            );
            let mut buf = vec![];
            use std::io::Read;
            fs::OpenOptions::new()
                .read(true)
                .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
                .open(src)?
                .take(2_000_001)
                .read_to_end(&mut buf)?;
            ensure!(buf.len() <= 2_000_000);
            hash.update(json!([name, buf.len()]).to_string());
            hash.update(&buf);
            if let Some(dest) = dest {
                let p = dest.join(name);
                fs::create_dir_all(p.parent().unwrap())?;
                create(&p, &buf)?
            }
        }
        Ok(())
    }
    let mut hash = Sha256::new();
    for name in roots(key, dir)? {
        visit(&mut hash, dir, &name, dest)?
    }
    if key == "arena" {
        // Replay exercises the planner built from this exact source, even on a clean host.
        hash.update(snapshot(
            "planner",
            dir.parent().context("workspace")?,
            dest,
        )?);
    }
    Ok(format!("{:x}", hash.finalize()))
}
pub fn digest(key: &str) -> Result<String> {
    if key == "coral" {
        ensure!(directory(key)?.join("tests/store.test.js").is_file());
    }
    snapshot(key, &directory(key)?, None)
}
pub fn revisions(prev: &V, at: i64) -> V {
    V::Array(
        PROJECTS
            .iter()
            .map(|(k, _, _, _)| {
                let digest = digest(k).unwrap_or_default();
                let old = arr(prev)
                    .iter()
                    .find(|x| x["key"] == *k && x["digest"] == digest);
                json!({"key":k,"digest":digest,"since":old.map_or(at,|x|n(&x["since"]))})
            })
            .collect(),
    )
}
pub fn inventory() -> V {
    fn walk(p: &Path, c: &mut i64, modified: &mut u128) -> Result<()> {
        let stat = p.symlink_metadata()?;
        if stat.is_dir() {
            for name in entries(p)? {
                if !matches!(name.as_str(), "__pycache__" | "target" | "dist") {
                    walk(&p.join(name), c, modified)?
                }
            }
        } else if stat.is_file() {
            let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("");
            if matches!(
                ext,
                "rs" | "py" | "js" | "jsx" | "ts" | "tsx" | "css" | "html"
            ) {
                *c += 1;
                *modified =
                    (*modified).max(stat.modified()?.duration_since(UNIX_EPOCH)?.as_millis())
            }
        }
        Ok(())
    }
    fn resolve_inventory_dir(dir: &str) -> PathBuf {
        let in_root = root().join(dir);
        if in_root.is_dir() {
            return in_root;
        }
        if let Some(sibling) = root().parent().map(|p| p.join(dir))
            && sibling.is_dir()
        {
            return sibling;
        }
        let in_project = home().join("project").join(dir);
        if in_project.is_dir() {
            return in_project;
        }
        in_root
    }
    let data: Vec<(String, String, Vec<String>)> =
        serde_json::from_str(include_str!("inventory.json")).unwrap();
    V::Array(
        data.into_iter()
            .map(|(name, dir, files)| {
                let base = resolve_inventory_dir(&dir);
                let (mut count, mut modified) = (0, 0);
                for file in files {
                    if walk(&base.join(file), &mut count, &mut modified).is_err() {
                        count = 0;
                        modified = 0;
                        break;
                    }
                }
                json!({"name":name,"dir":dir,"count":count,"modified":modified})
            })
            .collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn arena_tracks_both_the_holdout_and_the_planner() {
        let d = tempfile::tempdir().unwrap();
        let dir = d.path().join("manta-arena");
        let copy = d.path().join("copy");
        for path in [
            "manta-arena/tests",
            "manta-arena/public",
            "remora/src",
            "remora/serving/src",
        ] {
            fs::create_dir_all(d.path().join(path)).unwrap();
        }
        for file in [
            "package.json",
            "evidence.json",
            "fin-tools.json",
            "manta-files.json",
            "routing-holdout.json",
        ] {
            create(&dir.join(file), b"[]").unwrap();
        }
        for file in [
            "Cargo.toml",
            "Cargo.lock",
            "serving/Cargo.toml",
            "src/main.rs",
        ] {
            create(&d.path().join("remora").join(file), b"test").unwrap();
        }
        let hash = snapshot("arena", &dir, Some(&copy)).unwrap();
        assert_eq!(hash, snapshot("arena", &dir, None).unwrap());
        assert_eq!(fs::read(copy.join("routing-holdout.json")).unwrap(), b"[]");
        assert!(copy.join("remora/src/main.rs").exists());
        fs::write(dir.join("routing-holdout.json"), "[1]").unwrap();
        let changed = snapshot("arena", &dir, None).unwrap();
        assert_ne!(hash, changed);
        fs::write(d.path().join("remora/src/main.rs"), "new").unwrap();
        assert_ne!(changed, snapshot("arena", &dir, None).unwrap());
        fs::remove_file(dir.join("routing-holdout.json")).unwrap();
        assert!(snapshot("arena", &dir, None).is_err());
    }
    #[test]
    fn source_snapshot_is_reproducible_and_rejects_links() {
        let d = tempfile::tempdir().unwrap();
        let dir = d.path();
        for path in ["src", "tests", "scripts", "eval"] {
            fs::create_dir(dir.join(path)).unwrap()
        }
        for path in ["package.json", "tsconfig.json", "bun.lock", "src/main.ts"] {
            create(&dir.join(path), b"ok").unwrap()
        }
        let dest = dir.join("copy");
        let hash = snapshot("fin", dir, Some(&dest)).unwrap();
        assert_eq!(hash, snapshot("fin", &dest, None).unwrap());
        fs::write(dir.join("src/main.ts"), "new").unwrap();
        assert_ne!(hash, snapshot("fin", dir, None).unwrap());
        std::os::unix::fs::symlink("main.ts", dir.join("src/other.ts")).unwrap();
        assert!(snapshot("fin", dir, None).is_err())
    }
}
