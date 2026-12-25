use super::*;
fn model_id(id: &str) -> bool {
    (1..=100).contains(&id.len())
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_.:/-".contains(&c))
}
fn profile(dir: &Path, port: u16) -> Result<V> {
    let cfg: V = toml::from_str(&fs::read_to_string(dir.join("rustcode/config.toml"))?)?;
    if !cfg["default_backend"].is_null() && cfg["default_backend"] != "native"
        || cfg["default_provider"] != "openai"
        || cfg["default_base_url"] != format!("{}/v1", origin(port))
    {
        return Ok(json!({"selected":false}));
    }
    let model = s(&cfg["default_model"]);
    if !model_id(model) {
        return Ok(json!({"selected":true}));
    }
    let router: V = serde_json::from_slice(&fs::read(dir.join("remora/router.json"))?)?;
    let serve = router["port"] == port
        && arr(&router["models"]).iter().any(|m| {
            m["id"] == model
                && m["runtime"] == "manta-serve"
                && m["baseUrl"] == "http://127.0.0.1:8341/v1"
        });
    Ok(json!({"selected":true,"model":model,"serve":serve}))
}
fn routes(data: &V) -> Result<Vec<V>> {
    data["models"].as_array().context("models")?.iter().map(|m|{
 ensure!(model_id(s(&m["id"]))&&m["ready"].is_boolean()&&["active","waiting","completed","failed","rejected","timedOut","cancelled"].iter().all(|k|count(&m[*k])));
 Ok(json!({"id":m["id"],"ready":m["ready"],"active":m["active"],"waiting":m["waiting"],"completed":m["completed"],"errors":n(&m["failed"])+n(&m["timedOut"])+n(&m["rejected"])+n(&m["cancelled"])}))
 }).collect()
}
async fn core() -> V {
    let result = timeout(
        Duration::from_secs(4),
        Command::new(home().join(".local/bin/manta"))
            .arg("--version")
            .env_clear()
            .env("PATH", "/usr/bin:/bin")
            .kill_on_drop(true)
            .output(),
    )
    .await;
    let version = result
        .ok()
        .and_then(Result::ok)
        .filter(|r| r.status.success())
        .and_then(|r| String::from_utf8(r.stdout).ok())
        .unwrap_or_default();
    let ok = regex::Regex::new(r"^manta [0-9.]+[-\w.]*$")
        .unwrap()
        .is_match(version.trim());
    json!({"key":"core","name":"Manta Core","ok":ok,"note":if ok{format!("실행 파일 · {}",version.trim().chars().skip(6).take(34).collect::<String>())}else{"실행 파일 점검 실패".into()}})
}
fn mlops_note(studio: &V, worker: &V, at: i64) -> Result<String> {
    let revision = studio["revision"].as_i64().context("revision")?;
    let version = studio["active"].as_i64().context("active")?;
    let probe = &worker["probe"];
    let checked = probe["at"].as_i64().context("probe time")?;
    ensure!(worker["service"] == "manta-cpu-route" && probe["ok"] == true);
    ensure!(
        revision > 0 && version > 0 && probe["revision"] == revision && probe["version"] == version
    );
    ensure!(checked > 0 && checked <= at && at - checked <= 150_000);
    let ms = probe["ms"].as_f64().context("duration")?;
    ensure!((0.0..=2000.0).contains(&ms));
    Ok(format!(
        "v{version} · 리비전 {revision} · Serve 추론 {ms:.0}ms"
    ))
}

impl App {
    async fn mlops(&self) -> V {
        let get = |port, path: &str| {
            self.client
                .get(format!("{}{path}", origin(port)))
                .timeout(Duration::from_secs(4))
                .send()
        };
        let (studio, worker) = tokio::join!(get(29541, "/api/releases"), get(18449, "/healthz"));
        let mut result = json!({"key":"mlops","name":"Manta MLOps","port":29541,"optional":true,
            "ok":false,"note":"Studio 연결 확인 필요"});
        if let Ok(response) = studio.and_then(|r| r.error_for_status())
            && let Ok(state) = response.json::<V>().await
        {
            result["note"] = json!("Studio 응답 · Serve 추론 또는 리비전 확인 필요");
            if let Ok(response) = worker.and_then(|r| r.error_for_status())
                && let Ok(status) = response.json::<V>().await
                && let Ok(note) = mlops_note(&state, &status, now())
            {
                result["ok"] = json!(true);
                result["note"] = json!(note);
            }
        }
        result
    }

    async fn probe(&self, key: &str, name: &str, port: u16, path: &str) -> V {
        let mut out = json!({"key":key,"name":name,"port":port,"optional":matches!(key,"coral"|"office"|"db"),"ok":false,"note":"연결 또는 응답 확인 실패"});
        let mut req = self
            .client
            .get(format!("{}{path}", origin(port)))
            .timeout(Duration::from_secs(4));
        if key == "coral" {
            req = req.header("X-Coral", "1")
        }
        if let Ok(res) = req.send().await {
            if !res.status().is_success() {
                out["note"] = json!(format!("HTTP {}", res.status().as_u16()));
                return out;
            }
            if key == "office" {
                if res.content_length().is_some_and(|n| n <= 65536)
                    && let Ok(html) = res.text().await
                    && html.contains("<title>Manta 365</title>")
                    && html.contains("src=\"/assets/")
                {
                    out["ok"] = json!(true);
                    out["note"] = json!("문서 편집기 시작 화면 응답");
                }
                return out;
            }
            if let Ok(v) = res.json::<V>().await {
                let note = match key {
                    "fin"
                        if v["service"] == "fin"
                            && v["ok"] == true
                            && v["manta"]["available"] == true =>
                    {
                        if v["manta"]["connected"] == true {
                            "Manta 연결 중"
                        } else {
                            "Manta 사용 가능"
                        }
                    }
                    "db" if v["service"] == "remora-db" && v["status"] == "ok" => {
                        "DB Studio 상태 API 응답"
                    }
                    "serve" if v["status"] == "ok" => "서빙 API 응답",
                    "model" if v["status"] == "ok" => "모델 연결 경로 응답",
                    "arena" if v["models"].is_array() && v["running"].is_boolean() => {
                        "모델 평가 API 응답"
                    }
                    "coral" if v.is_array() => "평가 데이터셋 API 응답",
                    _ => {
                        out["note"] = json!("응답 형식 불일치");
                        return out;
                    }
                };
                out["note"] = json!(note);
                out["ok"] = json!(true)
            }
        }
        out
    }
    async fn gateway(&self) -> V {
        let port = self.remora;
        let dir = env::var_os("XDG_CONFIG_HOME")
            .filter(|x| !x.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| home().join(".config"));
        let mut out = json!({"key":"remora","name":"Remora","port":port,"optional":true,"profile":profile(&dir,port).unwrap_or_else(|_|json!({})),"ok":false,"note":"게이트웨이 연결 대기"});
        let get = |path: &str| {
            self.client
                .get(format!("{}{path}", origin(port)))
                .timeout(Duration::from_secs(4))
        };
        let Ok(res) = get("/healthz").send().await else {
            return out;
        };
        let valid = res.status().is_success()
            && res
                .json::<V>()
                .await
                .is_ok_and(|v| v["service"] == "remora" && v["status"] == "ok");
        if !valid {
            out["note"] = json!("Remora 라우터 응답 확인 필요");
            return out;
        }
        out["ok"] = json!(true);
        out["note"] = json!("게이트웨이 응답 · 조회 키와 지표 확인 필요");
        if let Ok(key) = fs::read_to_string(dir.join("remora/metrics.key"))
            && !key.trim().is_empty()
            && let Ok(res) = get("/metrics").bearer_auth(key.trim()).send().await
            && res.status().is_success()
            && let Ok(v) = res.json::<V>().await
            && let Ok(list) = routes(&v)
        {
            out["note"] = json!(format!("게이트웨이 응답 · 모델 {}개", list.len()));
            out["routes"] = V::Array(list)
        }
        out
    }
    async fn ready(&self) -> bool {
        let (r, v) = tokio::join!(
            self.gateway(),
            self.probe("serve", "Manta Serve", 8341, "/healthz")
        );
        v["ok"] == true
            && r["profile"]["serve"] == true
            && arr(&r["routes"])
                .iter()
                .any(|m| m["id"] == r["profile"]["model"] && m["ready"] == true)
    }
    async fn collect(&self, reef_ok: bool, online: bool) -> Result<V> {
        let (fin, core, gateway, serve, model, arena, coral, mlops, office, db) = tokio::join!(
            self.probe("fin", "Fin", 7900, "/api/health"),
            core(),
            self.gateway(),
            self.probe("serve", "Manta Serve", 8341, "/healthz"),
            self.probe("model", "DeepSeek", 18098, "/health"),
            self.probe("arena", "Manta Arena", self.arena, "/api/state"),
            self.probe("coral", "Manta Coral", self.coral, "/api/arena"),
            self.mlops(),
            self.probe("office", "Manta 365", 8365, "/"),
            self.probe("db", "Remora DB", 8346, "/healthz")
        );
        let mut reef = json!({"key":"reef","name":"Reef","port":self.reef,"ok":reef_ok,"note":if reef_ok{"실행 추적 API 응답"}else{"연결 또는 응답 확인 실패"}});
        if !online {
            reef["optional"] = json!(false)
        }
        let tide = json!({"key":"tide","name":"Tide","port":self.port,"ok":true,"note":"점검 루프 실행 중"});
        let mut fleet = record(
            &self.fleet()?,
            vec![
                fin, core, gateway, serve, model, reef, mlops, arena, coral, office, db, tide,
            ],
            now(),
        );
        fleet = tokio::task::spawn_blocking(move || {
            fleet["revisions"] = source::revisions(&fleet["revisions"], n(&fleet["at"]));
            fleet["sources"] = source::inventory();
            fleet
        })
        .await?;
        self.db().execute(
            "INSERT OR REPLACE INTO fleet VALUES (1,?)",
            [fleet.to_string()],
        )?;
        Ok(fleet)
    }
    pub async fn refresh(self: &Arc<Self>) -> Result<()> {
        let Ok(_guard) = self.refreshing.try_lock() else {
            drop(self.refreshing.lock().await);
            return Ok(());
        };
        let fetch = |path: &str, secs| {
            let req = self
                .client
                .get(format!("{}{path}", origin(self.reef)))
                .timeout(Duration::from_secs(secs));
            async move { req.send().await?.error_for_status()?.json::<V>().await }
        };
        let (v, d) = tokio::join!(fetch("/api/overview", 10), fetch("/api/diagnostics", 4));
        let v = v.unwrap_or_default();
        let report = report::summarize(&v);
        let online = report.is_ok();
        let reef_ok = online || v["spans"].is_array() && v["fin"]["rows"].is_array();
        if let Ok(r) = report {
            self.db().execute(
                "INSERT OR REPLACE INTO state VALUES ('reef',?)",
                [r.to_string()],
            )?;
        }
        let diag = report::diagnostics(&d.unwrap_or_default()).unwrap_or_default();
        {
            let mut l = self.live.lock().unwrap();
            l.online = online;
            l.diagnostics = diag.clone()
        }
        let fleet = self.collect(reef_ok, online).await?;
        if self.repair(&fleet).await? {
            self.collect(reef_ok, online).await?;
        }
        let fail = &diag["latest"][0];
        let at = n(&fail["at"]);
        let prev = n(&self.live.lock().unwrap().recheck["at"]);
        if self.remora == 8343
            && diag["listening"] == true
            && at > prev
            && now().abs_diff(at) < 180000
        {
            let ready = self.ready().await;
            self.live.lock().unwrap().recheck =
                json!({"ready":ready,"at":now(),"trace":fail["trace"]});
        }
        self.check(None)?;
        Ok(())
    }
}
fn record(last: &V, mut rows: Vec<V>, at: i64) -> V {
    let mut incidents = arr(&last["incidents"]).to_vec();
    for r in &mut rows {
        let prior = arr(&last["services"])
            .iter()
            .find(|p| p["key"] == r["key"])
            .unwrap_or(&V::Null);
        let ok = r["ok"] == true;
        let seen = ok || prior["seen"] == true;
        let active = incidents
            .iter()
            .position(|i| i["key"] == r["key"] && i["end"].is_null());
        let recent = at - n(&prior["at"]) < 180000;
        let repeated = prior["status"] == "warning" && at - n(&prior["since"]) >= 45000 && recent;
        let (status, mark) = if ok {
            ("healthy", 'g')
        } else if r["optional"] == true && !seen {
            ("standby", 's')
        } else if active.is_some() || repeated {
            ("down", 'd')
        } else {
            ("warning", 'w')
        };
        if status == "down" && active.is_none() {
            incidents.insert(
                0,
                json!({"key":r["key"],"name":r["name"],"start":prior["since"],"note":r["note"]}),
            )
        }
        if ok && let Some(i) = active {
            incidents[i]["end"] = json!(at)
        }
        let mut history = s(&prior["history"]).to_owned();
        history.push(mark);
        r["history"] = json!(
            history
                .chars()
                .skip(history.len().saturating_sub(30))
                .collect::<String>()
        );
        r["since"] = if recent && prior["status"] == status {
            prior["since"].clone()
        } else {
            json!(at)
        };
        r["seen"] = json!(seen);
        r["status"] = json!(status);
        r["at"] = json!(at);
    }
    let (mut open, closed): (Vec<_>, Vec<_>) =
        incidents.into_iter().partition(|i| i["end"].is_null());
    open.extend(closed.into_iter().take(50));
    json!({"at":at,"services":rows,"incidents":open,"revisions":last["revisions"]})
}
async fn systemctl(args: &[&str]) -> Option<String> {
    let r = timeout(
        Duration::from_secs(5),
        Command::new("/usr/bin/systemctl")
            .arg("--user")
            .args(args)
            .kill_on_drop(true)
            .output(),
    )
    .await
    .ok()?
    .ok()?;
    r.status
        .success()
        .then(|| String::from_utf8_lossy(&r.stdout).to_string())
}
fn startable(v: &str) -> bool {
    [
        "UnitFileState=enabled",
        "ActiveState=failed",
        "LoadState=loaded",
    ]
    .iter()
    .all(|p| v.lines().any(|l| l == *p))
}
impl App {
    async fn repair(&self, f: &V) -> Result<bool> {
        let t = now();
        if !self.recover || !(0..=90000).contains(&(t - n(&f["at"]))) {
            return Ok(false);
        }
        let mut started = vec![];
        let finish = |result: &str, key: &str, start: i64| {
            self.db().execute(
                "UPDATE recoveries SET result=?,checked=? WHERE service=? AND incident=?",
                params![result, now(), key, start],
            )
        };
        for (key, unit) in [
            ("serve", "manta-serve.service"),
            ("remora", "remora.service"),
        ] {
            let Some(i) = arr(&f["incidents"])
                .iter()
                .find(|x| x["key"] == key && x["end"].is_null())
            else {
                continue;
            };
            let Some(row) = arr(&f["services"]).iter().find(|x| x["key"] == key) else {
                continue;
            };
            let start = n(&i["start"]);
            let hist = s(&row["history"]);
            if start <= 0
                || t - start < 45000
                || row["status"] != "down"
                || row["ok"] != false
                || row["seen"] != true
                || !(hist.ends_with("wd") || hist.ends_with("dd"))
            {
                continue;
            }
            if !systemctl(&["show", "-p", "UnitFileState,ActiveState,LoadState", unit])
                .await
                .is_some_and(|v| startable(&v))
            {
                continue;
            }
            if self.db().execute("INSERT OR IGNORE INTO recoveries(service,incident,at,result) SELECT ?,?,?,'starting' WHERE NOT EXISTS(SELECT 1 FROM recoveries WHERE service=? AND at>?)",params![key,start,t,key,t-600000])?==0{continue}
            if systemctl(&["start", "--no-block", unit]).await.is_some() {
                started.push((key, start))
            } else {
                finish("failed", key, start)?;
            }
        }
        if started.is_empty() {
            return Ok(false);
        }
        let mut result = "unverified";
        for ms in [500, 1500, 3000] {
            sleep(Duration::from_millis(ms)).await;
            if self.ready().await {
                result = "verified";
                break;
            }
        }
        for (key, start) in started {
            finish(result, key, start)?;
        }
        self.db().execute("DELETE FROM recoveries WHERE rowid IN (SELECT rowid FROM recoveries ORDER BY at DESC LIMIT -1 OFFSET 100)",[])?;
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn closed_incidents_wait_for_a_second_failure() {
        let probe = |ok| vec![json!({"key":"serve","name":"Serve","ok":ok,"note":"test"})];
        let first = record(&V::Null, probe(false), 10000);
        let soon = record(&first, probe(false), 50000);
        assert_eq!(soon["services"][0]["status"], "warning");
        let down = record(&soon, probe(false), 70000);
        assert_eq!(down["services"][0]["history"], "wwd");
        assert_eq!(down["incidents"][0]["start"], 10000);
        let up = record(&down, probe(true), 80000);
        assert_eq!(up["incidents"][0]["end"], 80000);
        assert_eq!(up["services"][0]["status"], "healthy");
    }
    #[test]
    fn never_start_manually_stopped_or_disabled_units() {
        let props = "UnitFileState=enabled\nActiveState=failed\nLoadState=loaded\n";
        assert!(startable(props));
        assert!(!startable(&props.replace("failed", "inactive")));
        assert!(!startable(&props.replace("enabled", "disabled")));
        assert!(!startable(&props.replace("loaded", "masked")));
    }
    #[test]
    fn metrics_are_allowlisted() {
        let mut v = json!({"models":[{"id":"model","ready":true,"active":0,"waiting":1,"completed":2,"failed":1,"timedOut":3,"cancelled":1,"rejected":2,"token":"private"}]});
        let rows = routes(&v).unwrap();
        assert_eq!(rows[0]["errors"], 7);
        assert!(rows[0].get("token").is_none());
        v["models"][0]["waiting"] = json!(-1);
        assert!(routes(&v).is_err());
    }
}

#[test]
fn mlops_requires_a_fresh_success_on_the_current_release() {
    let studio = json!({"active":4,"revision":9});
    let worker = json!({"service":"manta-cpu-route","probe":{"at":1000,"ok":true,"version":4,"revision":9,"ms":50.4}});
    assert!(mlops_note(&studio, &worker, 2000).is_ok());
    assert!(mlops_note(&studio, &worker, 155000).is_err());
    for (field, bad) in [
        ("version", json!(5)),
        ("revision", json!(10)),
        ("ok", json!(false)),
        ("ms", json!(2001)),
    ] {
        let mut copy = worker.clone();
        copy["probe"][field] = bad;
        assert!(mlops_note(&studio, &copy, 2000).is_err());
    }
}
