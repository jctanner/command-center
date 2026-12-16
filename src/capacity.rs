//! Read-only provider observations. No scheduling, permissions or model routing.
use crate::{ApiError, AppState, queue};
use axum::{Json, Router, extract::State, http::StatusCode, routing::get};
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, HashMap},
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};
use tokio::sync::Mutex;

#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct Window {
    pub pool: String,
    minutes: u64,
    used_percent: f64,
    resets_at: Option<u64>,
    at: u64,
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
impl Window {
    pub fn valid(&self) -> bool {
        matches!(
            self.pool.as_str(),
            "codex"
                | "five_hour"
                | "seven_day"
                | "seven_day_opus"
                | "seven_day_sonnet"
                | "seven_day_oauth_apps"
                | "seven_day_cowork"
                | "seven_day_omelette"
        ) && (1..=525600).contains(&self.minutes)
            && (0.0..=100.0).contains(&self.used_percent)
            && self.at > 0
            && self.at <= now() + 30
            && self.resets_at.is_none_or(|r| r < 253402300800)
    }
}
// Keep missing windows at their own observation time so they can age into stale.
pub(crate) fn merge_windows(current: &mut Vec<Window>, updates: Vec<Window>, codex: bool) -> bool {
    let mut observed = false;
    for w in updates
        .into_iter()
        .filter(|w| w.valid() && (w.pool == "codex") == codex)
    {
        observed = true;
        if let Some(old) = current
            .iter_mut()
            .find(|old| old.minutes == w.minutes && old.pool == w.pool)
        {
            if w.at >= old.at {
                *old = w;
            }
        } else {
            current.push(w);
        }
    }
    current.sort_by_key(|w| std::cmp::Reverse(w.at));
    current.truncate(if codex { 2 } else { 7 });
    observed
}

#[derive(Default)]
struct Sample {
    checked: u64,
    running: bool,
    windows: Vec<Window>,
    failed: bool,
}
#[derive(Default)]
pub struct Cache(Mutex<HashMap<String, Sample>>);
#[derive(Serialize, Default)]
struct Source {
    key: String,
    host: String,
    machine: String,
    provider: String,
    alias: String,
    revision: u64,
    agents: Vec<Value>,
    windows: Vec<Window>,
    checking: bool,
    failed: bool,
}
impl Source {
    fn add_codex_windows(&mut self, windows: Vec<Window>) {
        for w in windows
            .into_iter()
            .filter(|w| w.pool == "codex" && w.valid())
        {
            if let Some(old) = self.windows.iter_mut().find(|old| {
                (old.pool.as_str(), old.minutes, old.resets_at)
                    == (w.pool.as_str(), w.minutes, w.resets_at)
            }) {
                if (w.at, w.used_percent) > (old.at, old.used_percent) {
                    *old = w;
                }
            } else {
                self.windows.push(w);
            }
        }
    }
}
pub fn init(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS capacity_accounts(key TEXT PRIMARY KEY,alias TEXT NOT NULL,revision INTEGER NOT NULL);")
}
pub fn routes() -> Router<Arc<AppState>> {
    Router::new().route("/api/v1/command/capacity", get(read).post(edit))
}
fn db(_: rusqlite::Error) -> ApiError {
    ApiError(
        StatusCode::INTERNAL_SERVER_ERROR,
        "Provider settings unavailable".into(),
    )
}
async fn sources(s: &Arc<AppState>, probe: bool) -> BTreeMap<String, Source> {
    from_snapshot(s, probe, &queue::snapshot(State(s.clone())).await.0).await
}
pub(crate) async fn history_windows(
    s: &Arc<AppState>,
    snapshot: &queue::Snapshot,
    at: u64,
) -> Vec<(usize, f64, u64)> {
    let mut result = vec![];
    for source in from_snapshot(s, true, snapshot).await.into_values() {
        let mut latest = BTreeMap::new();
        for w in source.windows {
            let idx = match (w.pool.as_str(), w.minutes) {
                ("seven_day", 10080) => 0,
                ("codex", 10080) => 1,
                ("five_hour", 300) => 2,
                ("codex", 300) => 3,
                _ => continue,
            };
            if latest.get(&idx).is_none_or(|old: &Window| old.at < w.at) {
                latest.insert(idx, w);
            }
        }
        for (idx, w) in latest {
            if w.resets_at.is_none_or(|r| r > at)
                && at.saturating_sub(w.at) <= 3600.max(w.minutes * 6)
            {
                result.push((idx, 100. - w.used_percent, w.resets_at.unwrap_or(0)));
            }
        }
    }
    result
}
async fn from_snapshot(
    s: &Arc<AppState>,
    probe: bool,
    snapshot: &queue::Snapshot,
) -> BTreeMap<String, Source> {
    let mut sources = BTreeMap::new();
    for (host, machine, revision, provider, mut agent) in snapshot.capacity_agents() {
        let Ok(m) = s.registry.get(&host).await else {
            continue;
        };
        if m.connection_revision != revision {
            continue;
        }
        let key = format!(
            "{}/{}",
            crate::attention::scope(&m.config, "", "", "").0,
            provider
        );
        let row = sources.entry(key.clone()).or_insert_with(|| Source {
            host,
            machine,
            key: key.clone(),
            provider: provider.clone(),
            ..Default::default()
        });
        let limits = agent["windows"].take();
        if provider == "codex" {
            row.add_codex_windows(serde_json::from_value(limits).unwrap_or_default());
        }
        if probe && provider == "claude" && row.agents.is_empty() {
            let mut cache = s.capacity.0.lock().await;
            cache.retain(|_, v| v.running || now().saturating_sub(v.checked) < 3600);
            let sample = cache.entry(key.clone()).or_default();
            if !sample.running && now().saturating_sub(sample.checked) >= 300 {
                sample.running = true;
                let s = s.clone();
                tokio::spawn(async move {
                    let results = if let Ok(_slot) = s.file_slots.try_acquire() {
                        m.transport
                            .capacity_request()
                            .await
                            .ok()
                            .and_then(|v| serde_json::from_value::<Vec<Window>>(v).ok())
                            .unwrap_or_default()
                    } else {
                        vec![]
                    };
                    let mut cache = s.capacity.0.lock().await;
                    let sample = cache.entry(key).or_default();
                    sample.checked = now();
                    sample.running = false;
                    sample.failed = !merge_windows(&mut sample.windows, results, false);
                });
            }
            row.checking = sample.running;
            row.failed = sample.failed;
            row.windows.clone_from(&sample.windows);
        }
        row.agents.push(agent);
    }
    sources
}
async fn read(
    State(s): State<Arc<AppState>>,
) -> Result<impl axum::response::IntoResponse, ApiError> {
    let mut sources = sources(&s, true).await;
    let rows = s
        .board
        .with(move |c| {
            let mut stmt = c
                .prepare("SELECT key,alias,revision FROM capacity_accounts")
                .map_err(db)?;
            let mut rows = stmt.query([]).map_err(db)?;
            while let Some(r) = rows.next().map_err(db)? {
                if let Some(src) = sources.get_mut(&r.get::<_, String>(0).map_err(db)?) {
                    src.alias = r.get(1).map_err(db)?;
                    src.revision = r.get(2).map_err(db)?;
                }
            }
            Ok(sources.into_values().collect::<Vec<_>>())
        })
        .await?;
    Ok((
        [("Cache-Control", "private, no-store")],
        Json(json!({"at":now(),"sources":rows})),
    ))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Edit {
    key: String,
    alias: String,
    revision: u64,
}
fn conflict() -> ApiError {
    ApiError(
        StatusCode::CONFLICT,
        "Provider or label changed. Refresh settings.".into(),
    )
}
fn save(c: &mut Connection, e: Edit) -> Result<(), ApiError> {
    let alias = e.alias.trim();
    if alias.len() > 48
        || !alias
            .chars()
            .all(|ch| ch.is_alphanumeric() || " -_.".contains(ch))
    {
        return Err(ApiError(StatusCode::BAD_REQUEST,"Use a short account label (48 bytes, letters, digits, spaces, dash, underscore or dot)".into()));
    }
    let tx = c.transaction().map_err(db)?;
    tx.execute(
        "INSERT OR IGNORE INTO capacity_accounts VALUES(?,'',0)",
        [&e.key],
    )
    .map_err(db)?;
    if tx
        .execute(
            "UPDATE capacity_accounts SET alias=?,revision=revision+1 WHERE key=? AND revision=?",
            params![alias, e.key, e.revision],
        )
        .map_err(db)?
        != 1
    {
        return Err(conflict());
    }
    tx.commit().map_err(db)
}
async fn edit(
    State(s): State<Arc<AppState>>,
    Json(e): Json<Edit>,
) -> Result<Json<Value>, ApiError> {
    if !sources(&s, false).await.contains_key(&e.key) {
        return Err(conflict());
    }
    s.board.with(move |c| save(c, e)).await?;
    Ok(Json(json!({"saved":true})))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn partial_reports_keep_independent_window_timestamps() {
        for codex in [true, false] {
            let window = |minutes, at| Window {
                pool: if codex {
                    "codex"
                } else if minutes == 300 {
                    "five_hour"
                } else {
                    "seven_day"
                }
                .into(),
                minutes,
                at,
                used_percent: 50.,
                resets_at: None,
            };
            let mut sample = vec![window(300, 1), window(10080, 2)];
            assert!(merge_windows(
                &mut sample,
                vec![window(10080, 3), window(300, 1)],
                codex
            ));
            assert!(merge_windows(&mut sample, vec![window(10080, 4)], codex));
            assert!(!merge_windows(&mut sample, vec![], codex));
            assert_eq!(sample.len(), 2);
            assert_eq!((sample[0].at, sample[1].at), (4, 1));
        }
    }
    #[test]
    fn codex_source_keeps_newest_per_reset_independent_of_agent_order() {
        let window = |minutes, at, used_percent, reset| Window {
            pool: "codex".into(),
            minutes,
            at,
            used_percent,
            resets_at: Some(reset),
        };
        let mut row = Source::default();
        for (at, used) in [(103, 19.), (203, 20.), (100, 19.)] {
            row.add_codex_windows(vec![window(10080, at, used, 1797691607)]);
        }
        assert_eq!(row.windows.len(), 1);
        assert_eq!(row.windows[0].at, 203);
        assert_eq!(row.windows[0].used_percent, 20.);
        row.add_codex_windows(vec![
            window(300, 100, 33., 200),
            window(10080, 101, 4., 500),
        ]);
        assert_eq!(row.windows.len(), 3);
    }
    #[test]
    fn labels_are_guarded() {
        let mut c = Connection::open_in_memory().unwrap();
        init(&c).unwrap();
        let edit = |revision, alias: &str| Edit {
            key: "a".into(),
            revision,
            alias: alias.into(),
        };
        save(&mut c, edit(0, "Home")).unwrap();
        assert!(save(&mut c, edit(0, "Old")).is_err());
        assert!(save(&mut c, edit(1, "https://example")).is_err());
        save(&mut c, edit(1, "")).unwrap();
    }
}
