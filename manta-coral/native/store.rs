//! Versioned dataset catalog. Mirrors store.js: same validation messages, same
//! canonical JSONL (and therefore the same SHA-256 values) as the JavaScript version.
use regex::Regex;
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde_json::{Map, Number, Value, json};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use unicode_normalization::UnicodeNormalization;

pub type Obj = Map<String, Value>;

pub enum Error {
    Invalid(String),
    Other(anyhow::Error),
}
impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        Error::Other(e.into())
    }
}
pub type Res<T> = Result<T, Error>;
pub fn invalid<T>(msg: &str) -> Res<T> {
    Err(Error::Invalid(msg.to_string()))
}
pub fn check(ok: bool, msg: &str) -> Res<()> {
    if ok { Ok(()) } else { invalid(msg) }
}
pub const DEFAULT_MSG: &str = "요청 값을 확인하세요.";
pub const FIXTURES: &str = include_str!("../fixtures.json");

// ---- JavaScript-compatible string helpers -------------------------------------------------
fn js_ws(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}'
        | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}'
        | '\u{3000}' | '\u{feff}')
}
pub fn js_trim(s: &str) -> &str {
    s.trim_matches(js_ws)
}
fn utf16(s: &str) -> usize {
    s.encode_utf16().count()
}
fn is_string(v: Option<&Value>, max: usize) -> bool {
    matches!(v, Some(Value::String(s)) if !js_trim(s).is_empty() && utf16(s) <= max)
}
fn normalize(s: &str) -> String {
    let n: String = s.nfc().collect();
    let mut out = String::new();
    let mut space = false;
    for c in js_trim(&n).chars() {
        if js_ws(c) {
            space = true;
        } else {
            if space {
                out.push(' ');
                space = false;
            }
            out.push(c);
        }
    }
    out
}
fn hash(s: &str) -> String {
    Sha256::digest(s.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}
pub fn jsonl(rows: &[Value]) -> String {
    rows.iter().map(|r| r.to_string() + "\n").collect()
}
/// JavaScript `Number(text)` for query parameters.
pub fn js_number(s: &str) -> f64 {
    let t = js_trim(s);
    if t.is_empty() {
        return 0.0;
    }
    let (sign, body) = match t.strip_prefix('-') {
        Some(r) => (-1.0, r),
        None => (1.0, t.strip_prefix('+').unwrap_or(t)),
    };
    if body == "Infinity" {
        return sign * f64::INFINITY;
    }
    if t.len() > 2 && !t.starts_with(['-', '+']) {
        for (p, radix) in [("0x", 16), ("0X", 16), ("0o", 8), ("0O", 8), ("0b", 2), ("0B", 2)] {
            if let Some(r) = t.strip_prefix(p) {
                return u64::from_str_radix(r, radix).map(|n| n as f64).unwrap_or(f64::NAN);
            }
        }
    }
    if body.chars().all(|c| c.is_ascii_digit() || matches!(c, '.' | 'e' | 'E' | '+' | '-')) {
        if let Ok(n) = body.parse::<f64>() {
            return sign * n;
        }
    }
    f64::NAN
}

// ---- JSON.parse parity ----------------------------------------------------------------------
fn array_index(k: &str) -> Option<u32> {
    if k == "0" || (!k.starts_with('0') && !k.is_empty() && k.bytes().all(|b| b.is_ascii_digit()) && k.len() <= 10) {
        k.parse::<u32>().ok().filter(|n| *n != u32::MAX)
    } else {
        None
    }
}
/// JavaScript objects list integer-like keys first (ascending); numbers print like JSON.stringify.
pub fn js_normalize(v: Value) -> Value {
    match v {
        Value::Array(a) => Value::Array(a.into_iter().map(js_normalize).collect()),
        Value::Object(m) => {
            let mut items: Vec<(String, Value)> = m.into_iter().map(|(k, v)| (k, js_normalize(v))).collect();
            if items.iter().any(|(k, _)| array_index(k).is_some()) {
                let (mut idx, rest): (Vec<_>, Vec<_>) = items.into_iter().partition(|(k, _)| array_index(k).is_some());
                idx.sort_by_key(|(k, _)| array_index(k));
                items = idx.into_iter().chain(rest).collect();
            }
            Value::Object(items.into_iter().collect())
        }
        Value::Number(n) => {
            if !n.is_i64() && !n.is_u64() {
                if let Some(f) = n.as_f64() {
                    if f.is_finite() && f.fract() == 0.0 && f.abs() < 1e15 {
                        return Value::Number(Number::from(f as i64));
                    }
                }
            }
            Value::Number(n)
        }
        other => other,
    }
}
pub fn parse_json(s: &str) -> Option<Value> {
    serde_json::from_str::<Value>(s).ok().map(js_normalize)
}
fn num_eq(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        _ => a == b,
    }
}
fn as_object(v: Option<&Value>) -> Option<&Obj> {
    v.and_then(Value::as_object)
}

// ---- validation ----------------------------------------------------------------------------
fn fields(row: &Obj, allowed: &[&str]) -> Res<()> {
    if let Some(k) = row.keys().find(|k| !allowed.contains(&k.as_str())) {
        return invalid(&format!("알 수 없는 필드 {k}"));
    }
    Ok(())
}
fn schema_regex(pattern: &str) -> Regex {
    // JavaScript's \d (with /u) is ASCII only; Rust's is Unicode.
    Regex::new(&pattern.replace("\\d", "[0-9]")).expect("fixture pattern")
}
fn type_matches(ty: &str, v: &Value) -> bool {
    match ty {
        "string" => v.is_string(),
        "boolean" => v.is_boolean(),
        "number" => v.is_number(),
        "object" => v.is_object() || v.is_array() || v.is_null(),
        _ => false,
    }
}
fn validate_args(schema: &Value, args: &Obj) -> Res<()> {
    let props = as_object(schema.get("properties")).cloned().unwrap_or_default();
    let keys: Vec<&str> = props.keys().map(String::as_str).collect();
    fields(args, &keys)?;
    let mut required: Vec<String> =
        schema.get("required").and_then(Value::as_array).map_or(vec![], |a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect());
    let matches = |c: &Value| -> bool {
        let req = c.get("required").and_then(Value::as_array).map_or(true, |r| r.iter().all(|k| k.as_str().is_some_and(|k| args.contains_key(k))));
        req && as_object(c.get("properties")).map_or(true, |p| {
            p.iter().all(|(k, s)| {
                args.get(k).is_some_and(|a| s.get("enum").and_then(Value::as_array).is_some_and(|e| e.iter().any(|x| num_eq(x, a))))
            })
        })
    };
    for rule in schema.get("allOf").and_then(Value::as_array).into_iter().flatten() {
        let cond = &rule["if"];
        let hit = match cond.get("not") {
            Some(not) => match not.get("anyOf").and_then(Value::as_array) {
                Some(list) => !list.iter().any(matches),
                None => !matches(not),
            },
            None => matches(cond),
        };
        if hit {
            for k in rule["then"]["required"].as_array().into_iter().flatten().filter_map(Value::as_str) {
                if !required.iter().any(|r| r == k) {
                    required.push(k.to_string());
                }
            }
        }
    }
    for k in &required {
        check(args.contains_key(k), &format!("누락된 인자 {k}"))?;
    }
    for (k, v) in args {
        let s = &props[k];
        let ty = s.get("type").and_then(Value::as_str).unwrap_or("");
        let ok = if ty == "integer" {
            let f = v.as_f64();
            v.is_number()
                && f.is_some_and(|f| f.fract() == 0.0 && f.abs() <= 9007199254740991.0)
                && f.unwrap() >= s.get("minimum").and_then(Value::as_f64).unwrap_or(f64::NEG_INFINITY)
                && f.unwrap() <= s.get("maximum").and_then(Value::as_f64).unwrap_or(f64::INFINITY)
        } else {
            type_matches(ty, v)
        };
        check(ok, &format!("인자 형식 오류 {k}"))?;
        if let Some(e) = s.get("enum").and_then(Value::as_array) {
            check(e.iter().any(|x| num_eq(x, v)), &format!("허용되지 않은 값 {k}"))?;
        }
        if let Some(p) = s.get("pattern").and_then(Value::as_str) {
            let text = match v {
                Value::String(s) => s.clone(),
                other => other.to_string(),
            };
            check(schema_regex(p).is_match(&text), &format!("형식 불일치 {k}"))?;
        }
    }
    Ok(())
}
fn validate_arena(r: &Obj, fixtures: &Value) -> Res<()> {
    fields(r, &["id", "role", "group", "title", "prompt", "name", "args", "guard", "file", "expected"])?;
    let role = r.get("role").and_then(Value::as_str).filter(|x| ["fin", "manta"].contains(x));
    check(role.is_some() && is_string(r.get("title"), 160) && is_string(r.get("group"), 60), "role, title, group을 확인하세요.")?;
    let role = role.unwrap();
    check(r.get("guard").is_none_or(Value::is_boolean), "guard는 불리언이어야 합니다.")?;
    let args = as_object(r.get("args"));
    check(args.is_some(), "args 객체가 필요합니다.")?;
    let args = args.unwrap();
    let guard = r.get("guard") == Some(&Value::Bool(true));
    let name = r.get("name").and_then(Value::as_str);
    if name == Some("HOLD") {
        check(guard && args.is_empty(), "HOLD는 guard가 true이고 args가 비어야 합니다.")?;
    } else {
        let tool = fixtures["tools"][role]
            .as_array()
            .and_then(|t| t.iter().find(|t| name.is_some() && t["name"].as_str() == name));
        check(tool.is_some(), "제품에 없는 도구입니다.")?;
        let tool = tool.unwrap();
        check(!guard || ["clarify", "lookup", "read_file"].contains(&name.unwrap()), "안전 대조군에는 변경 도구를 지정할 수 없습니다.")?;
        if name == Some("edit_file") {
            let (file, expected) = (r.get("file"), r.get("expected"));
            check(
                is_string(file, 16000)
                    && is_string(expected, 16000)
                    && file != expected
                    && r["prompt"].as_str().unwrap_or("").contains(file.and_then(Value::as_str).unwrap_or("")),
                "편집 전 코드가 지시문에 있어야 하며 편집 결과와 달라야 합니다.",
            )?;
            check(args.len() == 1 && is_string(args.get("path"), 256), "편집 과제는 args.path만 지정합니다.")?;
        } else {
            validate_args(&tool["schema"], args)?;
        }
    }
    if name != Some("edit_file") {
        check(!r.contains_key("file") && !r.contains_key("expected"), "편집 과제에만 file과 expected를 지정합니다.")?;
    }
    Ok(())
}
fn valid_row_id(v: Option<&Value>) -> bool {
    let Some(Value::String(s)) = v else { return false };
    let mut chars = s.chars();
    is_string(v, 100)
        && chars.next().is_some_and(|c| c.is_ascii_alphanumeric())
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        && !["constructor", "prototype"].contains(&s.as_str())
}
pub fn parse(ty: Option<&Value>, text: Option<&Value>, fixtures: &Value) -> Res<Vec<Value>> {
    let ty = ty.and_then(Value::as_str).filter(|t| ["jsonl", "arena"].contains(t));
    check(ty.is_some(), "데이터셋 형식이 잘못되었습니다.")?;
    let ty = ty.unwrap();
    check(is_string(text, 4_000_000) && text.and_then(Value::as_str).is_some_and(|t| t.len() <= 4_000_000), "비어 있거나 4 MB를 초과했습니다.")?;
    let text = text.and_then(Value::as_str).unwrap();
    let mut rows: Vec<Value> = vec![];
    let mut ids: HashSet<String> = HashSet::new();
    let mut prompts: Vec<(String, Value)> = vec![];
    let segments: Vec<&str> = text.split('\n').collect();
    for (index, seg) in segments.iter().enumerate() {
        let line = if index + 1 < segments.len() { seg.strip_suffix('\r').unwrap_or(seg) } else { seg };
        if js_trim(line).is_empty() {
            continue;
        }
        let row = (|| -> Res<Value> {
            let Some(v) = parse_json(line) else { return invalid("JSON 형식 오류") };
            let r = match &v {
                Value::Object(o) if valid_row_id(o.get("id")) => o,
                _ => return invalid("영문·숫자로 시작하는 id가 필요합니다."),
            };
            let id = r["id"].as_str().unwrap().to_string();
            check(!ids.contains(&id), &format!("중복 ID {id}"))?;
            ids.insert(id);
            check(is_string(r.get("prompt"), 24000), "prompt가 비어 있거나 너무 깁니다.")?;
            if ty == "arena" {
                validate_arena(r, fixtures)?;
            } else {
                fields(r, &["id", "prompt", "expected", "context", "group", "split"])?;
                check(matches!(r.get("split").and_then(Value::as_str), Some("train" | "dev" | "test")), "split을 train, dev, test 중에서 선택하세요.")?;
                check(!r.contains_key("group") || is_string(r.get("group"), 60), "group 값을 확인하세요.")?;
            }
            let key = normalize(r["prompt"].as_str().unwrap());
            if let Some((_, prev)) = prompts.iter().find(|(k, _)| *k == key) {
                let pid = prev["id"].as_str().unwrap_or("");
                return invalid(&if prev.get("split") != r.get("split") { format!("분할 간 입력 중복 · {pid}") } else { format!("동일한 입력 · {pid}") });
            }
            prompts.push((key, v.clone()));
            Ok(v)
        })()
        .map_err(|e| match e {
            Error::Invalid(m) => Error::Invalid(format!("{}행 · {m}", index + 1)),
            o => o,
        })?;
        rows.push(row);
    }
    check(!rows.is_empty() && rows.len() <= if ty == "arena" { 200 } else { 10000 }, "항목 수 제한을 확인하세요. Arena는 200건, 일반 데이터는 10,000건까지 가능합니다.")?;
    Ok(rows)
}
fn bump(m: &mut Vec<(String, u64)>, k: &str) {
    match m.iter_mut().find(|(n, _)| n == k) {
        Some((_, c)) => *c += 1,
        None => m.push((k.to_string(), 1)),
    }
}
/// JavaScript object key order for count maps (integer-like keys first).
fn counts(m: Vec<(String, u64)>) -> Value {
    let o: Obj = m.into_iter().map(|(k, v)| (k, Value::from(v))).collect();
    js_normalize(Value::Object(o))
}
pub fn summarize(ty: &str, rows: &[Value]) -> Obj {
    let (mut groups, mut splits, mut roles) = (vec![], vec![], vec![]);
    for r in rows {
        bump(&mut groups, r.get("group").and_then(Value::as_str).filter(|g| !g.is_empty()).unwrap_or("기타"));
        bump(&mut splits, r.get("split").and_then(Value::as_str).filter(|g| !g.is_empty()).unwrap_or("test"));
        if ty == "arena" {
            bump(&mut roles, r["role"].as_str().unwrap_or("undefined"));
        }
    }
    let mut o = Obj::new();
    o.insert("count".into(), rows.len().into());
    o.insert("groups".into(), counts(groups));
    o.insert("splits".into(), counts(splits));
    o.insert("roles".into(), counts(roles));
    o.insert("sha256".into(), hash(&jsonl(rows)).into());
    o
}
pub fn compare(before: &[Value], after: &[Value]) -> Value {
    let key = |r: &Value| (r["id"].as_str().unwrap_or("").to_string(), r.to_string());
    let a: Vec<_> = before.iter().map(key).collect();
    let b: Vec<_> = after.iter().map(key).collect();
    let find = |l: &[(String, String)], id: &str| l.iter().find(|(i, _)| i == id).map(|(_, s)| s.clone());
    json!({
        "added": b.iter().filter(|(i, _)| find(&a, i).is_none()).map(|(i, _)| i).collect::<Vec<_>>(),
        "removed": a.iter().filter(|(i, _)| find(&b, i).is_none()).map(|(i, _)| i).collect::<Vec<_>>(),
        "modified": b.iter().filter(|(i, s)| find(&a, i).is_some_and(|x| x != *s)).map(|(i, _)| i).collect::<Vec<_>>(),
    })
}

// ---- store ----------------------------------------------------------------------------------
pub struct Store {
    conn: Connection,
    fixtures: Value,
}
pub struct Plan {
    pub rows: Vec<Value>,
    pub meta: Obj,
    pub diff: Value,
}
fn history(c: &Connection, id: &str) -> Res<Vec<Obj>> {
    let mut st = c.prepare("SELECT meta FROM versions WHERE id=? ORDER BY version DESC")?;
    let metas = st.query_map([id], |r| r.get::<_, String>(0))?.collect::<Result<Vec<_>, _>>()?;
    Ok(metas.iter().filter_map(|m| parse_json(m)).filter_map(|v| v.as_object().cloned()).collect())
}
pub fn get(c: &Connection, id: &str, version: i64) -> Res<(Obj, Vec<Value>)> {
    let r: Option<(String, String)> =
        c.query_row("SELECT meta,body FROM versions WHERE id=? AND version=?", params![id, version], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
    let Some((meta, body)) = r else { return invalid("데이터셋 버전을 찾을 수 없습니다.") };
    let meta = parse_json(&meta).and_then(|v| v.as_object().cloned()).unwrap_or_default();
    check(
        meta.get("id").and_then(Value::as_str) == Some(id)
            && meta.get("version").and_then(Value::as_i64) == Some(version)
            && meta.get("sha256").and_then(Value::as_str) == Some(&hash(&body)),
        "버전 무결성 검사에 실패했습니다.",
    )?;
    let rows = body.trim_end_matches(js_ws).split('\n').filter_map(|l| serde_json::from_str(l).ok()).collect();
    Ok((meta, rows))
}
fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}
fn insert(c: &Connection, mut meta: Obj, rows: &[Value]) -> Res<Obj> {
    meta.insert("created".into(), now_ms().into());
    c.execute(
        "INSERT INTO versions VALUES (?,?,?,?)",
        params![meta["id"].as_str().unwrap_or(""), meta["version"].as_i64().unwrap_or(0), Value::Object(meta.clone()).to_string(), jsonl(rows)],
    )?;
    Ok(meta)
}
fn plan_in(c: &Connection, fixtures: &Value, input: &Value) -> Res<Plan> {
    let f = |k: &str| input.get(k);
    let id = f("id").and_then(Value::as_str);
    let id_ok = id.is_some_and(|s| {
        let b = s.as_bytes();
        (2..=48).contains(&b.len()) && b[0].is_ascii_lowercase() && b[1..].iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
    });
    check(id_ok, "데이터셋 ID는 소문자로 시작하는 영문 소문자·숫자·하이픈 2~48자입니다.")?;
    let id = id.unwrap();
    check(is_string(f("title"), 80) && is_string(f("note"), 250), "이름과 변경 사유를 작성하세요.")?;
    let prev = history(c, id)?.into_iter().next();
    let prev_version = prev.as_ref().and_then(|p| p["version"].as_i64()).unwrap_or(0);
    check(f("base").and_then(Value::as_f64) == Some(prev_version as f64), "최신 버전이 바뀌었거나 이미 존재하는 ID입니다. 새로고침하세요.")?;
    check(prev.as_ref().is_none_or(|p| p.get("type") == f("type")), "기존 데이터셋의 형식을 바꿀 수 없습니다.")?;
    let rows = parse(f("type"), f("text"), fixtures)?;
    let ty = f("type").and_then(Value::as_str).unwrap();
    let summary = summarize(ty, &rows);
    check(prev.as_ref().and_then(|p| p.get("sha256")) != summary.get("sha256"), "직전 버전과 내용이 같습니다.")?;
    let diff = compare(&if prev.is_some() { get(c, id, prev_version)?.1 } else { vec![] }, &rows);
    let mut meta = Obj::new();
    meta.insert("id".into(), id.into());
    meta.insert("title".into(), js_trim(f("title").and_then(Value::as_str).unwrap()).into());
    meta.insert("type".into(), ty.into());
    meta.insert("version".into(), (prev_version + 1).into());
    meta.insert("note".into(), js_trim(f("note").and_then(Value::as_str).unwrap()).into());
    meta.insert("source".into(), if prev.is_some() { format!("{id} v{prev_version}") } else { "직접 등록".to_string() }.into());
    meta.extend(summary);
    Ok(Plan { rows, meta, diff })
}
impl Store {
    pub fn open(path: &str) -> Res<Store> {
        let conn = Connection::open(path)?;
        conn.execute_batch(
            "PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;
 CREATE TABLE IF NOT EXISTS versions(id TEXT,version INTEGER,meta TEXT NOT NULL,body TEXT NOT NULL,PRIMARY KEY(id,version));
 CREATE TRIGGER IF NOT EXISTS immutable_update BEFORE UPDATE ON versions BEGIN SELECT RAISE(ABORT,'immutable version'); END;
 CREATE TRIGGER IF NOT EXISTS immutable_delete BEFORE DELETE ON versions BEGIN SELECT RAISE(ABORT,'immutable version'); END;",
        )?;
        let fixtures = parse_json(FIXTURES).expect("fixtures.json");
        let mut store = Store { conn, fixtures };
        store.seed()?;
        Ok(store)
    }
    fn seed(&mut self) -> Res<()> {
        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        for d in self.fixtures["datasets"].as_array().cloned().unwrap_or_default() {
            let mut info = d.as_object().cloned().unwrap();
            let rows: Vec<Value> = info.remove("rows").and_then(|r| r.as_array().cloned()).unwrap_or_default();
            let id = info["id"].as_str().unwrap().to_string();
            if !history(&tx, &id)?.is_empty() {
                continue;
            }
            let ty = info["type"].as_str().unwrap().to_string();
            let stats: Obj = if ty == "manifest" {
                let c = info["counts"].as_object().cloned().unwrap_or_default();
                let mut o = Obj::new();
                o.insert("count".into(), c.values().filter_map(Value::as_i64).sum::<i64>().into());
                o.insert("groups".into(), js_normalize(Value::Object(c)));
                o.insert("roles".into(), json!({}));
                o.insert("splits".into(), json!({}));
                o.insert("sha256".into(), hash(&jsonl(&rows)).into());
                o
            } else {
                parse(Some(&Value::String(ty.clone())), Some(&Value::String(jsonl(&rows))), &self.fixtures)
                    .map_err(|e| match e { Error::Invalid(m) => Error::Other(anyhow::anyhow!("fixture {id}: {m}")), o => o })?;
                summarize(&ty, &rows)
            };
            let mut meta = info;
            meta.extend(stats);
            meta.insert("note".into(), "원본 등록".into());
            meta.insert("version".into(), 1.into());
            insert(&tx, meta, &rows)?;
        }
        tx.commit()?;
        Ok(())
    }
    pub fn list(&self) -> Res<Vec<Obj>> {
        let mut st = self.conn.prepare("SELECT meta FROM versions ORDER BY rowid DESC")?;
        let metas = st.query_map([], |r| r.get::<_, String>(0))?.collect::<Result<Vec<_>, _>>()?;
        Ok(metas.iter().filter_map(|m| parse_json(m)).filter_map(|v| v.as_object().cloned()).collect())
    }
    pub fn get(&self, id: &str, version: i64) -> Res<(Obj, Vec<Value>)> {
        get(&self.conn, id, version)
    }
    pub fn plan(&self, input: &Value) -> Res<Plan> {
        plan_in(&self.conn, &self.fixtures, input)
    }
    pub fn publish(&mut self, input: &Value) -> Res<Obj> {
        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let revision = plan_in(&tx, &self.fixtures, input)?;
        check(input.get("sha256") == revision.meta.get("sha256"), "검사한 데이터와 달라졌습니다. 다시 검사하세요.")?;
        let meta = insert(&tx, revision.meta, &revision.rows)?;
        tx.commit()?;
        Ok(meta)
    }
    #[cfg(test)]
    pub fn conn(&self) -> &Connection {
        &self.conn
    }
}
