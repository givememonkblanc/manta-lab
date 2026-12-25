//! Helpers that reproduce the JavaScript semantics the Arena data format relies on.
use serde_json::{Map, Number, Value};
use std::future::Future;
use std::pin::Pin;
use std::time::{SystemTime, UNIX_EPOCH};

pub type BoxFut<T> = Pin<Box<dyn Future<Output = T> + Send>>;

/// `InputError` in the JavaScript server maps to HTTP 400, everything else to 500.
#[derive(Debug)]
pub enum Fail {
    Input(String),
    Internal(String),
}
pub type Res<T> = Result<T, Fail>;

pub fn input<T>(msg: &str) -> Res<T> {
    Err(Fail::Input(msg.to_owned()))
}
pub const DEFAULT_MSG: &str = "요청을 확인해 주세요.";
pub fn check(ok: bool) -> Res<()> {
    check_msg(ok, DEFAULT_MSG)
}
pub fn check_msg(ok: bool, msg: &str) -> Res<()> {
    if ok { Ok(()) } else { input(msg) }
}
pub fn internal<E: std::fmt::Display>(e: E) -> Fail {
    Fail::Internal(e.to_string())
}

pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// `String.prototype.length` counts UTF-16 code units.
pub fn js_len(s: &str) -> usize {
    s.encode_utf16().count()
}
/// `String.prototype.slice(0, n)`; a split surrogate pair is dropped instead of emitting a lone surrogate.
pub fn js_prefix(s: &str, n: usize) -> String {
    let mut used = 0;
    let mut out = String::new();
    for c in s.chars() {
        used += c.len_utf16();
        if used > n {
            break;
        }
        out.push(c);
    }
    out
}
pub fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}
pub fn js_truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}
/// `a === b` for JSON values. Objects and arrays compare by reference in JavaScript, so they never match here.
pub fn strict_eq(a: Option<&Value>, b: &Value) -> bool {
    match (a, b) {
        (Some(Value::Null), Value::Null) => true,
        (Some(Value::Bool(x)), Value::Bool(y)) => x == y,
        (Some(Value::String(x)), Value::String(y)) => x == y,
        (Some(Value::Number(x)), Value::Number(y)) => x.as_f64() == y.as_f64(),
        _ => false,
    }
}
/// `Number.isSafeInteger` on a JSON value.
pub fn safe_int(v: Option<&Value>) -> Option<i64> {
    let f = v?.as_f64()?;
    (f.fract() == 0.0 && f.abs() <= 9007199254740991.0).then_some(f as i64)
}
/// A JSON number that prints like JavaScript (`3`, not `3.0`).
pub fn num(f: f64) -> Value {
    if f.is_finite() && f.fract() == 0.0 && f.abs() < 9.0e15 {
        Value::Number(Number::from(f as i64))
    } else {
        Number::from_f64(f).map(Value::Number).unwrap_or(Value::Null)
    }
}
pub fn obj(pairs: Vec<(&str, Value)>) -> Value {
    let mut m = Map::new();
    for (k, v) in pairs {
        m.insert(k.to_owned(), v);
    }
    Value::Object(m)
}
pub fn sha256_hex(data: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(data).iter().map(|b| format!("{b:02x}")).collect()
}
/// `Math.round`: halves round toward +infinity.
pub fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}
