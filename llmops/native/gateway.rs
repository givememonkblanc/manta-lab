use super::*;
use futures_util::{StreamExt, stream};
use std::collections::HashSet;

struct Meter {
    db: Arc<Store>,
    start: std::time::Instant,
    row: V,
    streaming: bool,
    buffer: Vec<u8>,
    done: bool,
    parsed: bool,
    invalid: bool,
    calls: HashSet<(i64, i64)>,
}
impl Meter {
    fn ms(&self) -> i64 {
        self.start.elapsed().as_millis() as i64
    }
    fn frame(&mut self, raw: &[u8]) {
        if raw.trim_ascii() == b"[DONE]" {
            self.done = true;
            return;
        }
        let Ok(f) = serde_json::from_slice::<V>(raw) else {
            self.invalid = true;
            return;
        };
        if !f["error"].is_null() {
            self.invalid = true
        }
        for (k, key) in [("input", "prompt_tokens"), ("output", "completion_tokens")] {
            if count(&f["usage"][key]) {
                self.row[k] = f["usage"][key].clone()
            }
        }
        for c in arr(&f["choices"]) {
            self.parsed = true;
            let m = if c["delta"].is_null() {
                &c["message"]
            } else {
                &c["delta"]
            };
            if self.row["firstMs"].is_null()
                && (!s(&m["content"]).is_empty() || !arr(&m["tool_calls"]).is_empty())
            {
                self.row["firstMs"] = json!(self.ms())
            }
            for (i, t) in arr(&m["tool_calls"]).iter().enumerate() {
                self.calls
                    .insert((n(&c["index"]), t["index"].as_i64().unwrap_or(i as i64)));
            }
            if let Some(reason) = c["finish_reason"].as_str() {
                self.row["finish"] = json!(match reason {
                    "stop" | "tool_calls" | "length" | "content_filter" | "function_call" => reason,
                    _ => "other",
                })
            }
        }
    }
    fn feed(&mut self, bytes: &[u8], eof: bool) {
        if self.invalid {
            return;
        }
        self.buffer.extend(bytes);
        if self.streaming {
            let mut buf = std::mem::take(&mut self.buffer);
            let mut start = 0;
            while let Some(i) = buf[start..].iter().position(|b| *b == 10) {
                if let Some(data) = buf[start..start + i].strip_prefix(b"data:") {
                    self.frame(data)
                }
                start += i + 1;
            }
            buf.drain(..start);
            if eof && let Some(data) = buf.strip_prefix(b"data:") {
                self.frame(data)
            }
            self.buffer = buf
        }
        if self.buffer.len() > 2000000 {
            self.invalid = true;
            self.buffer.clear()
        }
        if eof && !self.streaming {
            let end = std::mem::take(&mut self.buffer);
            self.frame(&end)
        }
    }
    fn save(&mut self, result: &str) {
        if self.row["result"] != "pending" {
            return;
        }
        self.row["ms"] = json!(self.ms());
        self.row["result"] = json!(result);
        if self.db.add(std::mem::take(&mut self.row)).is_err() {
            eprintln!("Reef telemetry write failed")
        }
    }
    fn complete(&mut self) {
        self.feed(&[], true);
        self.row["calls"] = json!(self.calls.len());
        let result = if self.invalid || !self.parsed {
            "invalid"
        } else if self.streaming && !self.done && self.row["finish"].is_null()
            || matches!(s(&self.row["finish"]), "length" | "content_filter")
        {
            "truncated"
        } else if self.row["firstMs"].is_null() {
            "empty"
        } else {
            "ok"
        };
        self.save(result)
    }
}
impl Drop for Meter {
    fn drop(&mut self) {
        self.save("cancelled")
    }
}
pub async fn forward(app: Arc<App>, h: HeaderMap, body: Bytes) -> Result<Response> {
    let Some(endpoint) = &app.endpoint else {
        return Ok(status(503));
    };
    let Ok(v) = serde_json::from_slice::<V>(&body) else {
        return Ok(status(400));
    };
    if s(&v["model"]).trim().is_empty() || !v["messages"].is_array() {
        return Ok(status(400));
    }
    let trace = if h.contains_key("x-trace-id") {
        header(&h, "x-trace-id").to_ascii_lowercase()
    } else {
        uuid::Uuid::new_v4().to_string()
    };
    if !uuid(&json!(trace)) {
        return Ok(status(400));
    }
    let mut meter = Meter {
        db: app.db.clone(),
        start: std::time::Instant::now(),
        row: json!({"trace":trace,"phase":"model","at":now(),"result":"pending","model":label(&v["model"]),"available":arr(&v["tools"]).len()}),
        streaming: false,
        buffer: vec![],
        done: false,
        parsed: false,
        invalid: false,
        calls: HashSet::new(),
    };
    let mut req = app
        .client
        .post(endpoint)
        .timeout(Duration::from_millis(app.timeout))
        .header("content-type", "application/json")
        .body(body);
    if let Some(key) = env("LLMOPS_UPSTREAM_KEY") {
        req = req.bearer_auth(key)
    }
    let mut res = match req.send().await {
        Err(e) => {
            let why = if e.is_timeout() {
                "timeout"
            } else {
                "transport"
            };
            meter.save(why);
            (
                if e.is_timeout() {
                    StatusCode::GATEWAY_TIMEOUT
                } else {
                    StatusCode::BAD_GATEWAY
                },
                Json(json!({"error":why})),
            )
                .into_response()
        }
        Ok(resp) => {
            meter.row["http"] = json!(resp.status().as_u16());
            meter.row["headersMs"] = json!(meter.ms());
            if !resp.status().is_success() {
                meter.save("http_error");
                (
                    if resp.status().as_u16() >= 400 {
                        resp.status()
                    } else {
                        StatusCode::BAD_GATEWAY
                    },
                    Json(json!({"error":"Upstream request failed"})),
                )
                    .into_response()
            } else {
                meter.streaming =
                    header(resp.headers(), "content-type").contains("text/event-stream");
                let mime = if meter.streaming {
                    "text/event-stream"
                } else {
                    "application/json"
                };
                let stream = stream::unfold(
                    (resp.bytes_stream(), meter),
                    |(mut stream, mut meter)| async move {
                        let next = stream.next().await;
                        match &next {
                            Some(Ok(bytes)) => meter.feed(bytes, false),
                            Some(Err(e)) => meter.save(if e.is_timeout() {
                                "timeout"
                            } else {
                                "transport"
                            }),
                            None => meter.complete(),
                        }
                        next.map(|item| (item, (stream, meter)))
                    },
                );
                ([("content-type", mime)], Body::from_stream(stream)).into_response()
            }
        }
    };
    res.headers_mut().insert("x-trace-id", trace.parse()?);
    Ok(res)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn measure(chunks: &[&[u8]]) -> V {
        let db = Arc::new(Store::open(Path::new(":memory:")).unwrap());
        let mut m = Meter {
            db: db.clone(),
            start: std::time::Instant::now(),
            row: json!({"trace":uuid::Uuid::new_v4().to_string(),"phase":"model","at":now(),"result":"pending"}),
            streaming: true,
            buffer: vec![],
            done: false,
            parsed: false,
            invalid: false,
            calls: HashSet::new(),
        };
        for chunk in chunks {
            m.feed(chunk, false)
        }
        m.complete();
        drop(m);
        let mut rows = db.recent().unwrap();
        assert_eq!(rows.len(), 1);
        rows.pop().unwrap()
    }
    #[test]
    fn fragmented_tool_calls_and_token_counts_are_not_duplicated() {
        let row=measure(&[b"data: {\"choices\":[{\"del",b"ta\":{\"tool_calls\":[{\"index\":0}]}}]}\r\n",b"data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0}]}}],\"usage\":{\"completion_tokens\":4}}\n",b"data: [DONE]"]);
        assert_eq!(row["result"], "ok");
        assert_eq!(row["calls"], 1);
        assert_eq!(row["output"], 4);
    }
    #[test]
    fn distinguish_interrupted_malformed_and_empty_streams() {
        assert_eq!(
            measure(&[b"data: {\"choices\":[{\"delta\":{\"content\":\"hi\"}}]}\n"])["result"],
            "truncated"
        );
        assert_eq!(measure(&[b"data: malformed\n"])["result"], "invalid");
        assert_eq!(
            measure(&[b"data: {\"choices\":[{}]}\ndata: [DONE]\n"])["result"],
            "empty"
        );
    }
}
