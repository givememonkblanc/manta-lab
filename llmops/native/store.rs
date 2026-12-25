use super::*;
use rusqlite::{Connection, params};
use std::sync::Mutex;

pub struct Store(Mutex<Connection>);
impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        let db = Connection::open(path)?;
        db.busy_timeout(Duration::from_secs(5))?;
        db.execute_batch(include_str!("schema.sql"))?;
        Ok(Self(Mutex::new(db)))
    }
    pub fn add(&self, mut row: V) -> Result<&'static str> {
        let mut db = self.0.lock().unwrap();
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let id = row["link"]["spanId"].as_str();
        let prior = if let Some(id) = id {
            tx.query_row(
                "SELECT sample FROM spans WHERE json_extract(sample,'$.link.spanId')=?",
                [id],
                |r| r.get::<_, String>(0),
            )
            .optional()?
        } else if s(&row["phase"]).starts_with("fin_") {
            tx.query_row(
                "SELECT sample FROM spans WHERE trace=? AND json_extract(sample,'$.phase')=?",
                params![s(&row["trace"]), s(&row["phase"])],
                |r| r.get::<_, String>(0),
            )
            .optional()?
        } else {
            None
        };
        if let Some(old) = prior {
            let prev: V = serde_json::from_str(&old)?;
            row["at"] = prev["at"].clone();
            return Ok(if row == prev { "duplicate" } else { "conflict" });
        }
        insert(&tx, &row)?;
        trim(&tx)?;
        tx.commit()?;
        Ok("added")
    }
    pub fn batch(&self, trace: &str, rows: &[V]) -> Result<()> {
        let mut db = self.0.lock().unwrap();
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if !tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM spans WHERE trace=?)",
            [trace],
            |r| r.get::<_, bool>(0),
        )? {
            for row in rows {
                insert(&tx, row)?
            }
            trim(&tx)?;
        }
        tx.commit()?;
        Ok(())
    }
    pub fn hop(&self, h: &V) -> Result<()> {
        let db = self.0.lock().unwrap();
        if db.execute("INSERT OR IGNORE INTO model_hops(trace,request,service,attempt,sample) VALUES(?,?,?,?,?)",params![s(&h["trace"]),s(&h["requestId"]),s(&h["service"]),n(&h["attempt"]),h.to_string()])?>0{
            db.execute("DELETE FROM model_hops WHERE id <= (SELECT MAX(id)-20000 FROM model_hops)",[])?;
        }
        Ok(())
    }
    pub fn hops(&self, trace: Option<&str>) -> Result<Vec<V>> {
        let db = self.0.lock().unwrap();
        match trace {
            Some(id) => read_hops(
                &db,
                "SELECT sample FROM model_hops WHERE trace=? ORDER BY json_extract(sample,'$.at'),id",
                [id],
            ),
            None => {
                let t = now();
                read_hops(
                    &db,
                    "SELECT sample FROM model_hops WHERE json_extract(sample,'$.at') BETWEEN ? AND ? ORDER BY id",
                    [t - 3600000, t],
                )
            }
        }
    }
    pub fn add_trajectory(&self, trace: &str, record: &V) -> Result<()> {
        let db = self.0.lock().unwrap();
        db.execute(
            "INSERT INTO trajectories(at, trace, record) VALUES(?, ?, ?)",
            params![now(), trace, record.to_string()],
        )?;
        db.execute(
            "DELETE FROM trajectories WHERE id <= (SELECT MAX(id) - 50000 FROM trajectories)",
            [],
        )?;
        Ok(())
    }
    pub fn recent_trajectories(&self, limit: usize) -> Result<Vec<V>> {
        let db = self.0.lock().unwrap();
        let cap = limit.clamp(1, 5_000) as i64;
        let mut st = db.prepare(
            "SELECT record FROM (SELECT id, record FROM trajectories ORDER BY id DESC LIMIT ?) ORDER BY id ASC",
        )?;
        st.query_map([cap], |r| r.get::<_, String>(0))?
            .map(|row| Ok(serde_json::from_str(&row?)?))
            .collect()
    }
    pub fn samples(&self, query: &str, args: impl rusqlite::Params) -> Result<Vec<V>> {
        let db = self.0.lock().unwrap();
        let mut stmt = db.prepare_cached(query)?;
        let mut rows = stmt.query(args)?;
        let mut out = vec![];
        while let Some(r) = rows.next()? {
            let mut v: V = serde_json::from_str(&r.get::<_, String>(1)?)?;
            v["id"] = json!(r.get::<_, i64>(0)?);
            if let Some(keys) = v["requestIds"].as_array() {
                let mut hops = vec![];
                for key in keys {
                    hops.extend(read_hops(&db,"SELECT sample FROM model_hops WHERE trace=? AND request=? ORDER BY service,attempt",[s(&v["trace"]),s(key)])?);
                }
                v["hops"] = json!(hops);
            }
            out.push(v);
        }
        Ok(out)
    }
    pub fn recent(&self) -> Result<Vec<V>> {
        self.samples("SELECT id,sample FROM spans ORDER BY id DESC LIMIT 500", [])
    }
    pub fn audit(&self) -> Result<V> {
        Ok(crate::audit::audit(self.samples("SELECT id,sample FROM spans WHERE json_extract(sample,'$.link.spanId') IS NOT NULL OR json_extract(sample,'$.phase')='dispatch' ORDER BY id",[])?) )
    }
    pub fn scores(&self) -> Result<Vec<V>> {
        let mut rows=self.samples("SELECT id,sample FROM spans WHERE json_extract(sample,'$.phase')='kpi' ORDER BY at DESC,id DESC",[])?;
        let mut seen = std::collections::HashSet::new();
        rows.retain(|r| seen.insert(r["metric"].clone()));
        Ok(rows)
    }
}
use rusqlite::OptionalExtension;
fn insert(db: &Connection, v: &V) -> Result<()> {
    db.execute(
        "INSERT INTO spans(at,trace,sample) VALUES(?,?,?)",
        params![n(&v["at"]), s(&v["trace"]), v.to_string()],
    )?;
    Ok(())
}
fn trim(db: &Connection) -> Result<()> {
    db.execute(
        "DELETE FROM spans WHERE id <= (SELECT MAX(id)-10000 FROM spans)",
        [],
    )?;
    Ok(())
}
fn read_hops(db: &Connection, query: &str, args: impl rusqlite::Params) -> Result<Vec<V>> {
    let mut stmt = db.prepare_cached(query)?;
    let mut rows = stmt.query(args)?;
    let mut out = vec![];
    while let Some(r) = rows.next()? {
        out.push(serde_json::from_str(&r.get::<_, String>(0)?)?)
    }
    Ok(out)
}
