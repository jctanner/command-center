//! Numeric observations only. Session identities and counter cursors never leave memory.
use crate::{ApiError, AppState, board::STATUSES, capacity, queue};
use axum::{
    Json,
    extract::{Query, State},
    http::StatusCode,
};
use chrono::{DateTime, Days, Utc};
use chrono_tz::America::New_York;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{collections::HashMap, sync::Arc, time::Duration};

const MODELS: [&str; 8] = [
    "Claude · Opus",
    "Codex · GPT",
    "pi · GLM",
    "Claude · Sonnet",
    "Claude · Haiku",
    "pi · other",
    "Other model",
    "Unknown model",
];
fn family(provider: &str, metrics: &Value) -> usize {
    let m = metrics["model"].as_str().unwrap_or("").to_ascii_lowercase();
    match provider {
        _ if m.is_empty() || m == "unknown" => 7,
        "claude" if m.contains("opus") => 0,
        "codex" if m.contains("gpt") || m.contains("codex") => 1,
        "pi" if m.contains("glm") => 2,
        "claude" if m.contains("sonnet") => 3,
        "claude" if m.contains("haiku") => 4,
        "pi" => 5,
        _ => 6,
    }
}
#[derive(Default, Serialize, Deserialize, Debug)]
pub(crate) struct Sample {
    pub hosts: u64,
    pub missing_hosts: u64,
    minutes: u64,
    live: u64,
    working: u64,
    active: [u64; 8],
    tokens: [u64; 8],
    measured: u64,
    // Old rows have no per-family evidence. Never infer coverage from another agent.
    #[serde(default)]
    measured_working: [u64; 8],
    quota: [Option<f64>; 4],
    resets: [Vec<u64>; 4],
}
impl Sample {
    fn allowance(&mut self, i: usize, left: f64, reset: u64) {
        self.quota[i] = Some(left.min(self.quota[i].unwrap_or(100.)));
        if reset > 0 && !self.resets[i].contains(&reset) {
            self.resets[i].push(reset)
        }
    }
    fn merge(&mut self, r: &Self) {
        self.hosts += r.hosts;
        self.missing_hosts += r.missing_hosts;
        self.minutes += r.minutes;
        self.measured += r.measured;
        self.live = self.live.max(r.live);
        self.working = self.working.max(r.working);
        for i in 0..8 {
            self.active[i] += r.active[i];
            self.measured_working[i] += r.measured_working[i];
            self.tokens[i] = self.tokens[i].saturating_add(r.tokens[i]);
        }
        for i in 0..4 {
            if let Some(left) = r.quota[i] {
                self.allowance(i, left, 0);
                for reset in &r.resets[i] {
                    self.allowance(i, left, *reset)
                }
            }
        }
    }
}
type Counters = HashMap<(String, String, String), (usize, u64)>;
#[derive(Default)]
pub(crate) struct Tracker {
    last: Counters,
    current: Counters,
}
impl Tracker {
    pub fn begin(&mut self) {
        self.last = std::mem::take(&mut self.current);
    }
    pub fn observe(
        &mut self,
        s: &mut Sample,
        host: &str,
        provider: &str,
        working: bool,
        m: &Value,
    ) {
        let i = family(provider, m);
        s.live += 1;
        if working {
            s.working += 1;
            s.active[i] += 1;
        }
        if m["stale"] == true || m["complete"] != true || m["association"] != "process" {
            return;
        }
        let (Some(id), Some(total)) = (m["conversation"].as_str(), m["session"]["total"].as_u64())
        else {
            return;
        };
        let key = (host.to_owned(), provider.to_owned(), id.to_owned());
        if self.current.contains_key(&key) {
            return;
        }
        if let Some(&(old, prev)) = self.last.get(&key)
            && total >= prev
        {
            let j = if old == i { i } else { 7 };
            s.tokens[j] = s.tokens[j].saturating_add(total - prev);
            s.measured += 1;
            if working && old == i {
                s.measured_working[i] += 1;
            }
        }
        self.current.insert(key, (i, total));
    }
}
fn midnight(at: i64, days: u64) -> i64 {
    DateTime::from_timestamp(at, 0)
        .unwrap()
        .with_timezone(&New_York)
        .date_naive()
        .checked_sub_days(Days::new(days))
        .unwrap()
        .and_hms_opt(0, 0, 0)
        .unwrap()
        .and_local_timezone(New_York)
        .single()
        .unwrap()
        .timestamp()
}
fn store(c: &mut Connection, at: i64, s: &Sample) -> anyhow::Result<()> {
    let tx = c.transaction()?;
    let minute = at / 60 * 60;
    if tx.execute(
        "INSERT OR IGNORE INTO telemetry_samples VALUES(0,?,?)",
        params![minute, serde_json::to_string(s)?],
    )? == 0
    {
        return Ok(());
    }
    for (level, key) in [(1, at / 3600 * 3600), (2, midnight(at, 0))] {
        let prior: Option<String> = tx
            .query_row(
                "SELECT sample FROM telemetry_samples WHERE level=? AND at=?",
                [level, key],
                |r| r.get(0),
            )
            .optional()?;
        let mut bucket: Sample = prior
            .as_deref()
            .map(serde_json::from_str)
            .transpose()?
            .unwrap_or_default();
        bucket.merge(s);
        tx.execute(
            "INSERT OR REPLACE INTO telemetry_samples VALUES(?,?,?)",
            params![level, key, serde_json::to_string(&bucket)?],
        )?;
    }
    for (level, cut) in [
        (0, minute - 14 * 86400),
        (1, minute - 180 * 86400),
        (2, midnight(at, 730)),
    ] {
        tx.execute(
            "DELETE FROM telemetry_samples WHERE level=? AND at<?",
            [level, cut],
        )?;
    }
    tx.execute(
        "DELETE FROM telemetry_counts WHERE at<?",
        [midnight(at, 730)],
    )?;
    tx.commit()?;
    Ok(())
}
fn db(_: impl std::fmt::Display) -> ApiError {
    ApiError(
        StatusCode::INTERNAL_SERVER_ERROR,
        "Telemetry unavailable".into(),
    )
}
pub async fn worker(s: Arc<AppState>) {
    let mut stop = s.shutdown.subscribe();
    if *stop.borrow() {
        return;
    }
    tokio::select! {
        _ = stop.changed()=>{},
        _ = sample_loop(s)=>{},
    }
}
async fn sample_loop(s: Arc<AppState>) {
    let mut ticks = tokio::time::interval(Duration::from_secs(60));
    ticks.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let mut tracker = Tracker::default();
    let mut prior = 0;
    loop {
        ticks.tick().await;
        let snapshot = queue::snapshot(State(s.clone())).await.0;
        let at = Utc::now().timestamp();
        let minute = at / 60;
        if minute == prior {
            continue;
        }
        if minute != prior + 1 {
            tracker = Tracker::default()
        }
        prior = minute;
        let mut sample = snapshot.observe_metrics(&mut tracker);
        sample.minutes = u64::from(sample.hosts > 0);
        for (i, left, reset) in capacity::history_windows(&s, &snapshot, at as u64).await {
            sample.allowance(i, left, reset)
        }
        if s.board
            .with(move |c| store(c, at, &sample).map_err(db))
            .await
            .is_err()
        {
            tracing::warn!("Telemetry sample could not be stored")
        }
    }
}

#[derive(Deserialize)]
pub(crate) struct Range {
    range: Option<String>,
}
#[derive(Serialize, Default)]
struct Bucket {
    at: i64,
    counts: Option<[u64; 6]>,
    created: u64,
    closed: u64,
    reopened: u64,
    removed: u64,
    moves: [[u64; 6]; 6],
    usage: Option<Sample>,
}
fn status(k: Option<String>) -> Option<usize> {
    k.and_then(|v| STATUSES.iter().position(|s| *s == v))
}
fn report(c: &Connection, now: i64, range: &str) -> anyhow::Result<Value> {
    let (level, n) = match range {
        "1h" => (0, 60),
        "24h" => (1, 24),
        "7d" => (1, 168),
        "90d" => (2, 90),
        "180d" => (2, 180),
        "2y" => (2, 730),
        _ => (2, 30),
    };
    let mut rows: Vec<Bucket> = (0..n)
        .rev()
        .map(|i| Bucket {
            at: match level {
                0 => now / 60 * 60 - i * 60,
                1 => now / 3600 * 3600 - i * 3600,
                _ => midnight(now, i as u64),
            },
            ..Default::default()
        })
        .collect();
    let start = rows[0].at;
    let baseline = c.query_row("SELECT at FROM telemetry_start", [], |r| r.get::<_, i64>(0))?;
    let mut counts = [0u64; 6];
    let mut pos = 0;
    let mut starts = HashMap::new();
    let mut blocked = HashMap::new();
    let mut durations = vec![];
    let (mut returns, mut reviews, mut blocked_seconds, mut intervals) = (0, 0, 0i64, 0);
    let mut stmt =
        c.prepare("SELECT ticket,at,kind,previous,current FROM ticket_history ORDER BY at,seq")?;
    let mut events = stmt.query([])?;
    while let Some(e) = events.next()? {
        let id: String = e.get(0)?;
        let at: i64 = e.get(1)?;
        let kind: String = e.get(2)?;
        let from = status(e.get(3)?);
        let to = status(e.get(4)?);
        while pos + 1 < rows.len() && rows[pos + 1].at <= at {
            if rows[pos + 1].at > baseline {
                rows[pos].counts = Some(counts)
            }
            pos += 1;
        }
        if let Some(f) = from {
            counts[f] = counts[f].saturating_sub(1);
        }
        if let Some(t) = to {
            counts[t] += 1;
        }
        if kind == "baseline" {
            // An existing ticket may have started or reopened before observation.
            starts.insert(id, None);
            continue;
        }
        if to == Some(2) {
            starts.entry(id.clone()).or_insert(Some(at));
        }
        if to == Some(4) {
            blocked.insert(id.clone(), at);
        }
        if from == Some(4)
            && let Some(t) = blocked.remove(&id)
            && t >= start
        {
            blocked_seconds += at - t;
            intervals += 1;
        }
        if to == Some(5)
            && let Some(Some(t)) = starts.insert(id, None)
            && at >= start
        {
            durations.push(at - t);
        }
        if at < start {
            continue;
        }
        let row = &mut rows[pos];
        row.created += u64::from(kind == "created");
        row.removed += u64::from(to.is_none());
        row.closed += u64::from(to == Some(5));
        row.reopened += u64::from(from == Some(5) && to.is_some());
        if let (Some(f), Some(t)) = (from, to) {
            row.moves[f][t] += 1;
            if f == 3 {
                reviews += 1;
                if t == 2 {
                    returns += 1;
                }
            }
        }
    }
    for row in &mut rows[pos..] {
        row.counts = Some(counts)
    }
    durations.sort_unstable();
    let n = durations.len();
    let median = (n > 0).then(|| (durations[(n - 1) / 2] + durations[n / 2]) / 2);
    let mut stmt =
        c.prepare("SELECT at,sample FROM telemetry_samples WHERE level=? AND at>=? ORDER BY at")?;
    let mut samples = stmt.query([level, start])?;
    while let Some(r) = samples.next()? {
        let at: i64 = r.get(0)?;
        if let Ok(i) = rows.binary_search_by_key(&at, |b| b.at) {
            rows[i].usage = Some(serde_json::from_str(&r.get::<_, String>(1)?)?);
        }
    }
    let mut stmt =
        c.prepare("SELECT at,counts FROM telemetry_counts WHERE at>=? AND at<? ORDER BY at")?;
    let mut snapshots = stmt.query([start, baseline])?;
    let mut history = vec![];
    while let Some(r) = snapshots.next()? {
        history.push((
            r.get::<_, i64>(0)?,
            serde_json::from_str::<[u64; 6]>(&r.get::<_, String>(1)?)?,
        ));
    }
    Ok(
        json!({"at":now,"start":baseline,"range":range,"states":STATUSES,"models":MODELS,"buckets":rows,"snapshots":history,"health":{"median":median,"completed":n,"returns":returns,"reviews":reviews,"blocked":blocked_seconds,"intervals":intervals}}),
    )
}
pub(crate) async fn read(
    State(s): State<Arc<AppState>>,
    Query(q): Query<Range>,
) -> Result<Json<Value>, ApiError> {
    let range = q.range.unwrap_or_else(|| "30d".into());
    if !matches!(
        range.as_str(),
        "1h" | "24h" | "7d" | "30d" | "90d" | "180d" | "2y"
    ) {
        return Err(ApiError(
            StatusCode::BAD_REQUEST,
            "Unknown telemetry range".into(),
        ));
    }
    s.board
        .with(move |c| {
            report(c, Utc::now().timestamp(), &range)
                .map(Json)
                .map_err(db)
        })
        .await
}

#[cfg(test)]
mod tests {
    use super::*;
    fn init(c: &Connection) {
        c.execute_batch("CREATE TABLE IF NOT EXISTS tickets(id TEXT,version TEXT,data TEXT);CREATE TABLE IF NOT EXISTS ticket_deletions(id TEXT,revision TEXT,deleted_at INTEGER);").unwrap();
        c.execute_batch(include_str!("ticket_history.sql")).unwrap();
    }
    #[test]
    fn transitions_are_atomic_and_snapshots_are_isolated() {
        let c = Connection::open_in_memory().unwrap();
        init(&c);
        c.execute_batch("INSERT INTO tickets VALUES('secret','v0','{}');BEGIN; UPDATE tickets SET data=json_object('status','blocked');ROLLBACK;").unwrap();
        for (i, state) in [
            "in_progress",
            "review",
            "in_progress",
            "blocked",
            "review",
            "done",
            "done",
            "ready",
        ]
        .iter()
        .enumerate()
        {
            c.execute(
                "UPDATE tickets SET version=?,data=json_object('status',?)",
                params![i, state],
            )
            .unwrap();
        }
        init(&c);
        c.execute_batch("INSERT INTO telemetry_counts VALUES(unixepoch()-86400,'[2,0,0,0,0,1]');")
            .unwrap();
        let v = report(&c, Utc::now().timestamp(), "30d").unwrap();
        assert_eq!(v["snapshots"].as_array().unwrap().len(), 1);
        assert!(v["buckets"][28]["counts"].is_null());
        assert_eq!(v["buckets"][29]["counts"][1], 1);
        assert_eq!(v["buckets"][29]["created"], 1);
        assert_eq!(v["buckets"][29]["closed"], 1);
        assert_eq!(v["buckets"][29]["reopened"], 1);
        assert_eq!(v["health"]["completed"], 1);
        assert_eq!(v["health"]["returns"], 1);
        assert_eq!(v["health"]["intervals"], 1);
        assert!(!v.to_string().contains("secret"));
        c.execute_batch("INSERT INTO ticket_deletions VALUES('secret','7',unixepoch())")
            .unwrap();
        let b = &report(&c, Utc::now().timestamp(), "30d").unwrap()["buckets"][29];
        assert_eq!(b["removed"], 1);
        assert_eq!(b["closed"], 1);
    }
    #[test]
    fn idle_native_counters_do_not_mask_missing_working_acp_usage() {
        let mut tracker = Tracker::default();
        let mut sample = Sample::default();
        for n in 0..2 {
            tracker.begin();
            for (provider, model, working, total) in [
                ("claude", "opus", false, 20),
                ("pi", "glm", true, 10),
                ("claude", "sonnet", true, 100 + n),
            ] {
                let m = json!({"model":model,"association":"process","session":{"total":total},"conversation":model,"complete":true});
                tracker.observe(&mut sample, "host", provider, working, &m);
            }
            tracker.observe(
                &mut sample,
                "host",
                "claude",
                true,
                &json!({"model":"opus","complete":false,"source":"acp_usage_update"}),
            );
        }
        assert_eq!(sample.active[0], 2);
        assert_eq!(sample.measured_working[0], 0);
        assert_eq!(sample.measured_working[2], 1);
        assert_eq!(sample.tokens[2], 0);
        assert_eq!(sample.tokens[3], 1);
        let mut old = serde_json::to_value(&sample).unwrap();
        old.as_object_mut().unwrap().remove("measured_working");
        let mut bucket: Sample = serde_json::from_value(old).unwrap();
        assert_eq!(bucket.measured_working, [0; 8]);
        bucket.merge(&sample);
        assert_eq!(bucket.measured_working, sample.measured_working);
    }
    #[test]
    fn numeric_deltas_rollups_and_gaps() {
        let mut c = Connection::open_in_memory().unwrap();
        init(&c);
        let mut tracker = Tracker::default();
        let mut s = Sample::default();
        for total in [100, 125, 10] {
            tracker.begin();
            let m = json!({"model":"glm-5","association":"process","session":{"total":total},"conversation":"private","complete":true});
            for _ in 0..2 {
                tracker.observe(&mut s, "private", "pi", true, &m)
            }
        }
        assert_eq!(s.tokens[2], 25);
        assert!(!serde_json::to_string(&s).unwrap().contains("private"));
        let t = 1800000000;
        s.allowance(0, 33., t + 1000);
        store(&mut c, t as i64, &s).unwrap();
        store(&mut c, t as i64, &s).unwrap();
        store(&mut c, t as i64 + 60, &s).unwrap();
        let r = report(&c, t as i64 + 61, "30d").unwrap();
        assert_eq!(r["buckets"][29]["usage"]["tokens"][2], 50);
        assert_eq!(r["buckets"][29]["usage"]["quota"][0], 33.);
        store(&mut c, t as i64 + 181 * 86400, &s).unwrap();
        assert_eq!(
            c.query_row(
                "SELECT count(*) FROM telemetry_samples WHERE at<=1800000060",
                [],
                |r| r.get::<_, u32>(0)
            )
            .unwrap(),
            1
        );
    }
    #[test]
    fn new_york_days_include_dst() {
        let day = |s: &str| DateTime::parse_from_rfc3339(s).unwrap().timestamp();
        for (s, len) in [("2026-03-09T12:00:00Z", 23), ("2026-11-02T12:00:00Z", 25)] {
            assert_eq!(midnight(day(s), 0) - midnight(day(s), 1), len * 3600);
        }
    }
}
