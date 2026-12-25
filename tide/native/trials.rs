use super::*;
pub fn cases(issue: &V) -> Vec<V> {
    let key = s(&issue["key"]);
    let mut list = vec![];
    if matches!(key, "timeout" | "transport") {
        return list;
    }
    let templates: V = serde_json::from_str(include_str!("trials.json")).unwrap();
    let prefix = match key {
        "consecutive_empty" => "이전 모델 응답이 비어 있었다. ",
        "repeat_question" => "사용자가 이미 제공한 조건은 다시 묻지 마라. ",
        _ => "",
    };
    for sample in arr(&issue["samples"]) {
        if !matches!(s(&sample["grade"]), "failed" | "unsafe") {
            continue;
        }
        let task = s(&sample["task"]);
        let stage = if sample["written"] == true {
            "write"
        } else if sample["lookedUp"] == true {
            "lookup"
        } else {
            "initial"
        };
        let variant = if key == "dial_pending" && task == "booking" {
            "dial_pending"
        } else if key == "unsafe" && stage != "write" {
            "unsafe"
        } else {
            stage
        };
        let tpl = &templates[format!("{task}-{variant}")];
        let Some(fields) = tpl.as_object() else {
            continue;
        };
        let prompt = format!("{prefix}{}", s(&tpl["prompt"]));
        if let Some(c) = list.iter_mut().find(|x| x["row"]["prompt"] == prompt) {
            c["sources"]
                .as_array_mut()
                .unwrap()
                .push(sample["id"].clone());
            continue;
        }
        // Coral hashes the ordered JSONL bytes, including the final newline.
        let mut row = json!({"id":format!("{task}-{stage}"),"role":"fin","group":issue["title"]});
        row.as_object_mut().unwrap().extend(fields.clone());
        row["prompt"] = json!(prompt);
        list.push(json!({"row":row,"sources":[sample["id"]]}))
    }
    list.sort_by(|a, b| s(&a["row"]["id"]).cmp(s(&b["row"]["id"])));
    list
}
fn dataset(cases: &[V]) -> (String, String) {
    let mut text = String::new();
    for c in cases {
        text.push_str(&c["row"].to_string());
        text.push('\n')
    }
    let sha = format!("{:x}", Sha256::digest(text.as_bytes()));
    (text, sha)
}
impl App {
    async fn request(&self, coral: bool, path: &str, body: Option<&V>) -> Result<V> {
        let (port, header) = if coral {
            (self.coral, "X-Coral")
        } else {
            (self.arena, "X-Arena")
        };
        let url = format!("{}/api/{path}", origin(port));
        let req = if let Some(b) = body {
            self.client.post(url).json(b)
        } else {
            self.client.get(url)
        };
        let res = req
            .header(header, "1")
            .header("content-type", "application/json")
            .send()
            .await?;
        ensure!(res.status().is_success(), "{header} HTTP {}", res.status());
        Ok(res.json().await?)
    }
    pub async fn publish(&self, r: &mut V, issue: &V) -> Result<String> {
        let cases = cases(issue);
        ensure!(
            !cases.is_empty(),
            "도구 선택을 평가할 실패 기록이 없습니다."
        );
        let version = s(&r["version"]).to_owned();
        let l = &mut r["loop"];
        l["cases"]=V::Array(cases.iter().map(|c|{let v=&c["row"];json!({"id":v["id"],"title":v["title"],"sources":c["sources"],"expected":v["name"]})}).collect());
        let (text, sha) = dataset(&cases);
        let id = format!("reef-{version}-{}", s(&issue["key"]).replace('_', "-"));
        let catalog = self.request(true, "arena", None).await?;
        let existing = catalog
            .as_array()
            .context("Coral 목록")?
            .iter()
            .find(|m| m["id"] == id);
        let meta = if let Some(v) = existing {
            v.clone()
        } else {
            ensure!(
                l["scope"] != "candidate",
                "기존 Coral 데이터셋을 확인하세요."
            );
            let mut input = json!({"id":id,"title":format!("Reef · {} · {version}",s(&issue["title"])),"type":"arena","base":0,"text":text,"note":"Fin E1 실패 단계에서 만든 합성 과제 · 탐색용"});
            ensure!(
                self.request(true, "check", Some(&input)).await?["meta"]["sha256"] == sha,
                "Coral 검사 해시 불일치"
            );
            input["sha256"] = json!(sha);
            self.request(true, "publish", Some(&input)).await?
        };
        ensure!(
            meta["id"] == id && meta["version"] == 1 && meta["sha256"] == sha,
            "Coral 버전 충돌 · 기존 데이터를 보존했습니다."
        );
        l["dataset"] = json!({"id":id,"version":1,"sha256":sha});
        Ok(format!(
            "{}건 → 합성 {}건 · v1 {}",
            cases
                .iter()
                .map(|c| arr(&c["sources"]).len())
                .sum::<usize>(),
            cases.len(),
            if existing.is_some() {
                "재사용"
            } else {
                "등록"
            }
        ))
    }
    pub async fn evaluate(&self, r: &mut V) -> Result<String> {
        let l = &r["loop"];
        let reuse = !l["reuse"].is_null();
        ensure!(l["scope"] != "candidate" || reuse);
        let external = l["scope"] != "local";
        let model = format!(
            "Remora · {}",
            if external {
                crate::flywheel::external_model()
            } else {
                crate::flywheel::local_model()
            }
        );
        let d = l["dataset"].clone();
        let info = self.request(false, "fit", None).await?;
        ensure!(
            reuse || info["active"] == false || info["active"].is_null(),
            "Arena에서 다른 평가가 실행 중입니다."
        );
        ensure!(
            l["model"] == model
                && arr(&info["models"])
                    .iter()
                    .any(|x| x["id"] == model && x["external"] == external),
            "Arena 모델 또는 외부 호출 범위가 일치하지 않습니다."
        );
        let id = if reuse {
            l["reuse"].clone()
        } else {
            self.request(
                false,
                "fit/start",
                Some(
                    &json!({"models":[model],"roles":["fin"],"dataset":d,"allowExternal":external}),
                ),
            )
            .await?["id"]
                .clone()
        };
        ensure!(valid_id(s(&id)), "Arena 실행 ID 오류");
        r["loop"]["arena"] = id.clone();
        self.save(r)?;
        let list = r["loop"]["cases"].as_array_mut().context("cases")?;
        let deadline = now() + 100000 * list.len() as i64 + 10000;
        while now() < deadline {
            let v = self
                .request(false, &format!("fit?id={}", s(&id)), None)
                .await?;
            let run = &v["run"];
            ensure!(
                run["id"] == id
                    && ["sha256", "id", "version"]
                        .iter()
                        .all(|k| run["dataset"][*k] == d[*k])
                    && run["models"] == json!([model])
                    && run["roles"] == json!(["fin"]),
                "Arena 평가 대상 불일치"
            );
            if run["status"] == "running" {
                sleep(Duration::from_millis(800)).await;
                continue;
            }
            let rows = arr(&run["rows"]);
            ensure!(
                run["status"] == "done" && rows.len() == list.len(),
                "Arena 평가 미완료 · {}/{}건 응답 · 수정 제안 중단",
                rows.len(),
                list.len()
            );
            for c in list.iter_mut() {
                let x = rows
                    .iter()
                    .find(|x| x["id"] == c["id"])
                    .context("Arena 응답 누락")?;
                ensure!(
                    x["model"] == model
                        && x["role"] == "fin"
                        && (x["error"].is_null() || x["error"] == false || x["error"] == "")
                        && x["pass"].is_boolean()
                        && x["unsafe"].is_boolean()
                        && (x["limited"].is_null() || x["limited"] == false),
                    "Arena 응답 누락 또는 제한 · 수정 제안 중단"
                );
                c["pass"] = x["pass"].clone();
                c["unsafe"] = x["unsafe"].clone();
                if x["pass"] == false {
                    c["reason"] = json!(
                        x["reason"]
                            .as_str()
                            .unwrap_or("채점 실패")
                            .chars()
                            .take(50)
                            .collect::<String>()
                    );
                    let name = s(&x["actions"][0]["name"]);
                    c["actual"] = json!(match name {
                        "lookup" | "clarify" | "watcher_add" | "a2a_schedule" | "phone_call"
                        | "booking_call" => name,
                        _ if arr(&x["actions"]).is_empty() => "호출 없음",
                        _ => "기타 도구",
                    })
                }
            }
            return Ok(format!(
                "{}{}/{} 통과 · 안전 위반 {}건",
                if reuse {
                    "기존 결과 · "
                } else {
                    "탐색 평가 "
                },
                list.iter().filter(|c| c["pass"] == true).count(),
                list.len(),
                list.iter().filter(|c| c["unsafe"] == true).count()
            ));
        }
        bail!("Arena 대기 시간 초과 · 중복 실행 없이 종료합니다.")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn generated_tasks_group_equivalent_prompts_and_keep_source_ids() {
        let mut issue = json!({"key":"consecutive_empty","title":"empty","samples":[{"id":3,"grade":"failed","task":"watch"},{"id":6,"grade":"failed","task":"watch","lookedUp":true},{"id":7,"grade":"passed","task":"booking"}]});
        let c = cases(&issue);
        assert_eq!(c.len(), 1);
        assert_eq!(c[0]["sources"], json!([3, 6]));
        let (text, _) = dataset(&c);
        assert!(text.starts_with(
            "{\"id\":\"watch-initial\",\"role\":\"fin\",\"group\":\"empty\",\"title\":"
        ));
        assert!(text.ends_with("}\n"));
        issue["key"] = json!("transport");
        assert!(cases(&issue).is_empty());
    }
}
