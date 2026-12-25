//! Manta Arena: blind human voting, product-fit evaluation and Coral dataset pinning.
//!
//! `arena` serves the UI on 127.0.0.1 (ARENA_PORT, default 8344; ARENA_DATA for the data directory).
//! `arena verify` checks the pinned fixtures and historical evidence against the sources.
mod arena;
mod common;
mod completion;
mod coral;
mod eval_agent;
mod fit;
mod providers;
mod server;
mod suite;
mod verify;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

fn serve() -> Result<(), String> {
    unsafe { libc::umask(0o077) };
    let env: HashMap<String, String> = std::env::vars().collect();
    let home = PathBuf::from(env.get("HOME").cloned().unwrap_or_default());
    let dir = env.get("ARENA_DATA").filter(|d| !d.is_empty()).map(PathBuf::from).unwrap_or_else(|| home.join(".local/state/manta-arena"));
    {
        use std::os::unix::fs::DirBuilderExt;
        std::fs::DirBuilder::new().recursive(true).mode(0o700).create(&dir).map_err(|e| e.to_string())?;
    }
    let roster = Arc::new(providers::roster(&env, &home)?);
    let send = providers::default_send();
    let answer: arena::AnswerFn = {
        let send = send.clone();
        Arc::new(move |m, prompt, cancel| {
            let send = send.clone();
            Box::pin(async move { providers::complete(&m, &prompt, cancel, &send).await })
        })
    };
    let invoke: fit::InvokeFn = Arc::new(move |m, prompt, tools, cancel| {
        let send = send.clone();
        Box::pin(async move { providers::next_action(&m, &prompt, &tools, cancel, &send).await })
    });
    let port = env.get("ARENA_PORT").and_then(|p| p.trim().parse::<u16>().ok()).filter(|p| *p != 0).unwrap_or(8344);
    let runtime = tokio::runtime::Runtime::new().map_err(|e| e.to_string())?;
    runtime.block_on(async {
        let path = |name: &str| dir.join(name).to_string_lossy().into_owned();
        let arena = Arc::new(arena::Arena::open(&path("matches.sqlite"), roster.clone(), answer).map_err(|e| format!("{e:?}"))?);
        let fit = fit::Fit::open(&path("fit.sqlite"), roster, invoke).map_err(|e| format!("{e:?}"))?;
        let app = Arc::new(server::App { arena, fit, coral: coral::default_get() });
        let (addr, handle) = server::start(app, port).await.map_err(|e| e.to_string())?;
        println!("Manta Arena · http://{addr}/");
        handle.await.map_err(|e| e.to_string())
    })
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let result = match args.first().map(String::as_str) {
        None | Some("serve") => serve(),
        // Run from the repository checkout: the fixtures sit next to this crate's manifest.
        Some("verify") => verify::run(std::path::Path::new(env!("CARGO_MANIFEST_DIR"))).map(|m| println!("{m}")),
        Some("redteam") => eval_agent::run_redteam_cli(&args[1..]).map(|m| println!("{m}")),
        Some("agent-eval") => eval_agent::run_agent_eval_cli(&args[1..]).map(|m| println!("{m}")),
        Some(other) => Err(format!("unknown command `{other}`. Usage: arena [serve|verify|redteam|agent-eval]")),
    };
    if let Err(e) = result {
        eprintln!("{e}");
        std::process::exit(1);
    }
}
