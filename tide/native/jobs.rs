use super::*;
pub fn accepted(id: String) -> Response {
    (StatusCode::ACCEPTED, Json(json!({"id":id}))).into_response()
}
fn run_id<'a>(path: &'a str, tail: &str) -> Option<&'a str> {
    path.strip_prefix("/api/runs/")?
        .strip_suffix(tail)
        .filter(|id| valid_id(id))
}
fn fresh(r: &V) -> bool {
    source::digest("fin").is_ok_and(|d| r["digest"] == d)
}
struct Busy(Arc<App>);
impl Drop for Busy {
    fn drop(&mut self) {
        self.0.busy.store(false, Ordering::Release)
    }
}
impl App {
    pub fn run_view(&self, path: &str) -> Result<Response> {
        let patch = path.ends_with("/patch");
        let Some(id) = run_id(path, if patch { "/patch" } else { "" }) else {
            return Ok(error(404, "찾을 수 없습니다."));
        };
        let mut r = Self::load(&self.db(), id)?;
        if r.is_null() {
            return Ok(error(404, "작업을 찾을 수 없습니다."));
        }
        if patch {
            if r["status"] != "approved" || s(&r["patch"]).is_empty() {
                return Ok(error(403, "승인이 필요합니다."));
            }
            return Ok((
                [
                    ("content-type", "text/plain; charset=utf-8".to_string()),
                    (
                        "content-disposition",
                        format!("attachment; filename=\"tide-{id}.patch\""),
                    ),
                ],
                s(&r["patch"]).to_owned(),
            )
                .into_response());
        }
        let candidate = r
            .as_object_mut()
            .context("run")?
            .remove("candidate")
            .is_some_and(|v| v.is_object());
        if r["status"] == "review" {
            r["stale"] = json!(!fresh(&r));
            r["canRepeat"] = json!(candidate)
        }
        Ok(reply(r))
    }
    pub fn decision(&self, path: &str, b: &V) -> Result<Response> {
        let Some(id) = run_id(path, "/decision") else {
            return Ok(error(404, "찾을 수 없습니다."));
        };
        let db = self.db();
        let mut r = Self::load(&db, id)?;
        if r.is_null() {
            return Ok(error(404, "작업이 없습니다."));
        }
        if r["status"] != "review" || s(&r["patch"]).is_empty() {
            return Ok(error(409, "검토 대기 상태가 아닙니다."));
        }
        r["status"] = match s(&b["decision"]) {
            "approve" if fresh(&r) => json!("approved"),
            "approve" => {
                return Ok(error(
                    409,
                    "검증 후 Fin 코드가 바뀌었습니다. 새 작업을 시작하세요.",
                ));
            }
            "reject" => json!("rejected"),
            _ => return Ok(error(400, "승인 또는 반려를 선택하세요.")),
        };
        r["decisionAt"] = json!(now());
        db.execute(
            "UPDATE state SET data=? WHERE id=?",
            params![r.to_string(), id],
        )?;
        Ok(reply(json!({"ok":true})))
    }
    fn launch(self: &Arc<Self>, mut r: V, issue: V, candidate: V) -> Result<Option<String>> {
        if self.busy.swap(true, Ordering::AcqRel) {
            return Ok(None);
        }
        let guard = Busy(self.clone());
        let id = uuid();
        r["id"] = json!(id);
        r["status"] = json!("running");
        r["steps"] = json!([]);
        r["at"] = json!(now());
        let tmp = tempfile::Builder::new()
            .prefix("work-")
            .tempdir_in(&self.dir)?;
        self.save(&r)?;
        tokio::spawn(async move {
            let app = &guard.0;
            if worker::run(app, &mut r, &issue, &candidate, tmp.path())
                .await
                .is_err()
            {
                eprintln!("Tide 작업 실패 {}", r["id"]);
                r["status"] = json!("failed");
                r["summary"] = json!("실행 중 오류가 발생했습니다.");
            }
            if r["status"] == "review" && candidate.is_object() {
                r["candidate"] = candidate
            }
            if app.save(&r).is_err() {
                eprintln!("Tide 작업 저장 실패")
            }
            drop(tmp);
            drop(guard);
        });
        Ok(Some(id))
    }
    pub fn check(self: &Arc<Self>, key: Option<&str>) -> Result<Option<String>> {
        if self.busy.load(Ordering::Acquire) || key.is_none() && !self.auto {
            return Ok(None);
        }
        let fleet = self.fleet()?;
        let runs = self.runs()?;
        let rev = arr(&fleet["revisions"])
            .iter()
            .filter(|r| {
                !s(&r["digest"]).is_empty()
                    && match key {
                        Some(k) => r["key"] == k,
                        None => {
                            now() - n(&r["since"]) >= 120000
                                && runs
                                    .iter()
                                    .find(|x| x["project"] == r["key"])
                                    .is_none_or(|x| x["version"] != r["digest"])
                        }
                    }
            })
            .min_by_key(|r| n(&r["since"]));
        let Some(rev) = rev else { return Ok(None) };
        let Some(&(k, name, _, _)) = source::PROJECTS.iter().find(|p| rev["key"] == p.0) else {
            return Ok(None);
        };
        let r = json!({"project":k,"title":format!("{name} 회귀 검사"),"key":format!("ci-{k}"),"automatic":key.is_none(),"version":rev["digest"],"mode":"check","total":0});
        self.launch(r, V::Null, V::Null)
    }
    pub fn start(self: &Arc<Self>, mut b: V) -> Result<Response> {
        if self.busy.load(Ordering::Acquire) {
            return Ok(error(409, "실행 중인 작업이 있습니다."));
        }
        if !s(&b["repeat"]).is_empty() {
            let prev = Self::load(&self.db(), s(&b["repeat"]))?;
            if prev["status"] != "review"
                || prev["loop"]["scope"] != "candidate"
                || !prev["candidate"].is_object()
                || prev["loop"]["parent"].is_null()
            {
                return Ok(error(409, "재검증할 로컬 제안이 없습니다."));
            }
            b = json!({"mode":"loop","key":prev["key"],"version":prev["version"],"scope":"candidate","reuse":prev["loop"]["parent"],"proposal":prev["candidate"]})
        }
        let report = Self::load(&self.db(), "reef")?;
        let issue = arr(&report["issues"]).iter().find(|x| x["key"] == b["key"]);
        if issue.is_none()
            || report["version"] != b["version"]
            || !self.live.lock().unwrap().online
            || !(0..=120000).contains(&(now() - n(&report["at"])))
        {
            return Ok(error(409, "Reef를 다시 동기화하세요."));
        }
        let issue = issue.unwrap();
        let mut r = json!({"mode":b["mode"],"version":report["version"],"total":arr(&issue["samples"]).len(),"key":issue["key"],"title":issue["title"]});
        let mut candidate = V::Null;
        match s(&b["mode"]) {
            "check" => {}
            "codex" => {
                if codex().is_none() || b["consent"] != true {
                    return Ok(error(400, "Codex 설치 및 실행 동의가 필요합니다."));
                }
            }
            "loop" => {
                if trials::cases(issue).is_empty() {
                    return Ok(error(400, "합성 평가가 가능한 실패 기록이 없습니다."));
                }
                let scope = s(&b["scope"]);
                match scope {
                    "candidate" => {
                        if s(&b["reuse"]).is_empty()
                            || arr(&b["proposal"]["edits"]).is_empty()
                            || !b["proposal"]["regression"].is_string()
                        {
                            return Ok(error(
                                400,
                                "원본 작업과 재현 테스트가 포함된 제안이 필요합니다.",
                            ));
                        }
                        candidate = b["proposal"].clone()
                    }
                    "synthetic" | "proposal" => {
                        if b["consent"] != true || b["model"] != crate::flywheel::external_model() {
                            return Ok(error(400, "외부 모델 및 전송 범위 확인이 필요합니다."));
                        }
                    }
                    "local" => {}
                    _ => return Ok(error(400, "평가 범위를 선택하세요.")),
                }
                let model = if scope == "local" {
                    crate::flywheel::local_model()
                } else {
                    crate::flywheel::external_model()
                };
                r["loop"] = json!({"scope":scope,"model":format!("Remora · {model}"),"cases":[]});
                if !b["reuse"].is_null() {
                    let p = Self::load(&self.db(), s(&b["reuse"]))?;
                    let l = &p["loop"];
                    let cases = arr(&l["cases"]);
                    if !valid_id(s(&l["arena"]))
                        || p["version"] != r["version"]
                        || p["key"] != r["key"]
                        || l["model"] != r["loop"]["model"]
                        || cases.is_empty()
                        || cases.iter().any(|c| !c["pass"].is_boolean())
                    {
                        return Ok(error(409, "재사용할 평가 기록을 확인하세요."));
                    }
                    if scope == "candidate" {
                        if p["status"] != "evaluated"
                            || l["scope"] != "proposal"
                            || !cases.iter().any(|c| c["pass"] == false)
                        {
                            return Ok(error(
                                409,
                                "수정이 보류된 Manta 작업만 이어서 검증할 수 있습니다.",
                            ));
                        }
                        r["loop"]["parent"] = p["id"].clone()
                    }
                    r["loop"]["reuse"] = l["arena"].clone()
                }
            }
            _ => return Ok(error(400, "검증 방식을 선택하세요.")),
        }
        Ok(self
            .launch(r, issue.clone(), candidate)?
            .map_or_else(|| error(409, "실행 중인 작업이 있습니다."), accepted))
    }
}
