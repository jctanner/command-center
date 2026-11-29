//! Shared operational memory. Catalog entries are assertions, never live probes.
use crate::{ApiError, AppState};
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    routing::get,
};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::{
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};
use uuid::Uuid;

pub(crate) fn init(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch("
        CREATE TABLE IF NOT EXISTS memory_entries(id TEXT PRIMARY KEY, revision INTEGER NOT NULL, data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS memory_history(id TEXT NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(id,revision));
        CREATE VIRTUAL TABLE IF NOT EXISTS memory_search USING fts5(id UNINDEXED, title, aliases, tags, body);
    ")
}
pub(crate) fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/v1/memory", get(search).post(save))
        .route("/api/v1/memory/{id}", get(detail))
        .route("/api/v1/memory/{id}/history", get(history))
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Relationship {
    kind: String,
    target: String,
    source: String,
    effective_at: Option<u64>,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Observation {
    summary: String,
    source: String,
    observed_at: u64,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Fields {
    #[serde(rename = "type")]
    kind: String,
    title: String,
    #[serde(default)]
    aliases: Vec<String>,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    body: String,
    #[serde(default)]
    sources: Vec<String>,
    #[serde(default)]
    relationships: Vec<Relationship>,
    #[serde(default)]
    archived: bool,
    observation: Option<Observation>,
}
#[derive(Clone, Deserialize, Serialize)]
struct Entry {
    id: String,
    revision: u64,
    recorded_at: u64,
    #[serde(flatten)]
    fields: Fields,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Write {
    id: String,
    revision: Option<u64>,
    entry: Fields,
}
fn bad(s: &str) -> ApiError {
    ApiError(StatusCode::BAD_REQUEST, s.into())
}
fn db_error(_: impl std::fmt::Display) -> ApiError {
    ApiError(
        StatusCode::INTERNAL_SERVER_ERROR,
        "Memory storage unavailable".into(),
    )
}
fn missing() -> ApiError {
    ApiError(StatusCode::NOT_FOUND, "Memory record not found".into())
}
fn valid_id(id: &str) -> bool {
    Uuid::parse_str(id).is_ok_and(|u| u.to_string() == id)
}
fn short(s: &str, max: usize) -> bool {
    !s.trim().is_empty() && s.len() <= max && !s.chars().any(char::is_control)
}
fn validate(write: &Write) -> Result<(), ApiError> {
    let f = &write.entry;
    if !valid_id(&write.id)
        || !matches!(f.kind.as_str(), "host" | "vm" | "service" | "note")
        || !short(&f.title, 240)
        || f.body.len() > 24000
        || f.aliases.len() > 20
        || f.tags.len() > 20
        || f.sources.len() > 20
        || f.relationships.len() > 32
        || f.aliases.iter().chain(&f.tags).any(|s| !short(s, 120))
        || f.sources.iter().any(|s| !short(s, 500))
        || f.observation.as_ref().is_some_and(|o| {
            !short(&o.summary, 1000)
                || !short(&o.source, 500)
                || o.observed_at == 0
                || o.observed_at > now()
        })
        || f.relationships.iter().any(|r| {
            !matches!(
                r.kind.as_str(),
                "hosted_on" | "runs_on" | "backed_up_to" | "related_to"
            ) || !valid_id(&r.target)
                || r.target == write.id
                || !short(&r.source, 500)
                || r.effective_at.is_some_and(|t| t > 253402300799)
        })
    {
        return Err(bad("Invalid memory record, source, or relationship"));
    }
    Ok(())
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
fn persist(db: &mut Connection, write: Write) -> Result<Entry, ApiError> {
    validate(&write)?;
    let tx = db.transaction().map_err(db_error)?;
    let current: Option<u64> = tx
        .query_row(
            "SELECT revision FROM memory_entries WHERE id=?1",
            [&write.id],
            |r| r.get(0),
        )
        .optional()
        .map_err(db_error)?;
    if current != write.revision {
        return Err(ApiError(
            StatusCode::CONFLICT,
            "Memory revision changed. Reload and reconcile your draft.".into(),
        ));
    }
    for r in &write.entry.relationships {
        if !tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM memory_entries WHERE id=?1)",
                [&r.target],
                |row| row.get::<_, bool>(0),
            )
            .map_err(db_error)?
        {
            return Err(bad("Relationship target does not exist"));
        }
    }
    let entry = Entry {
        id: write.id,
        revision: current.unwrap_or(0) + 1,
        recorded_at: now(),
        fields: write.entry,
    };
    let json = serde_json::to_string(&entry).map_err(db_error)?;
    tx.execute("INSERT INTO memory_entries VALUES(?1,?2,?3) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,data=excluded.data",params![entry.id,entry.revision,json]).map_err(db_error)?;
    tx.execute(
        "INSERT INTO memory_history VALUES(?1,?2,?3)",
        params![entry.id, entry.revision, json],
    )
    .map_err(db_error)?;
    tx.execute("DELETE FROM memory_search WHERE id=?1", [&entry.id])
        .map_err(db_error)?;
    if !entry.fields.archived {
        tx.execute(
            "INSERT INTO memory_search VALUES(?1,?2,?3,?4,?5)",
            params![
                entry.id,
                entry.fields.title,
                entry.fields.aliases.join(" "),
                entry.fields.tags.join(" "),
                format!("{} {}", entry.fields.body, entry.fields.sources.join(" "))
            ],
        )
        .map_err(db_error)?;
    }
    tx.commit().map_err(db_error)?;
    Ok(entry)
}
async fn save(
    State(s): State<Arc<AppState>>,
    Json(write): Json<Write>,
) -> Result<Json<Entry>, ApiError> {
    Ok(Json(s.board.with(move |db| persist(db, write)).await?))
}
#[derive(Deserialize)]
struct Search {
    #[serde(default)]
    q: String,
}
fn find(db: &Connection, q: &str) -> Result<Vec<Entry>, ApiError> {
    if q.len() > 240 {
        return Err(bad("Memory search exceeds 240 bytes"));
    }
    let terms = q
        .split(|c: char| !c.is_alphanumeric() && c != '_')
        .filter(|s| !s.is_empty())
        .take(16)
        .map(|s| format!("\"{s}\"*"))
        .collect::<Vec<_>>()
        .join(" AND ");
    let (sql, value) = if q.trim().is_empty() {
        (
            "SELECT data FROM memory_entries WHERE json_extract(data,'$.archived')=0 AND ?1='' ORDER BY json_extract(data,'$.title') COLLATE NOCASE LIMIT 50",
            "",
        )
    } else if terms.is_empty() {
        return Ok(vec![]);
    } else {
        (
            "SELECT e.data FROM memory_search JOIN memory_entries e ON e.id=memory_search.id WHERE memory_search MATCH ?1 ORDER BY bm25(memory_search,0,8,5,3,1),e.id LIMIT 50",
            terms.as_str(),
        )
    };
    rows(db, sql, value)
}
fn rows(db: &Connection, sql: &str, value: &str) -> Result<Vec<Entry>, ApiError> {
    let mut stmt = db.prepare(sql).map_err(db_error)?;
    stmt.query_map([value], |r| r.get::<_, String>(0))
        .map_err(db_error)?
        .map(|r| serde_json::from_str(&r.map_err(db_error)?).map_err(db_error))
        .collect()
}
async fn search(
    State(s): State<Arc<AppState>>,
    Query(q): Query<Search>,
) -> Result<Json<Vec<Entry>>, ApiError> {
    Ok(Json(s.board.with(move |db| find(db, &q.q)).await?))
}
#[derive(Serialize)]
struct Detail {
    entry: Entry,
    incoming: Vec<Entry>,
}
async fn detail(
    State(s): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<Detail>, ApiError> {
    Ok(Json(s.board.with(move|db|{
        let raw:Option<String>=db.query_row("SELECT data FROM memory_entries WHERE id=?1",[&id],|r|r.get(0)).optional().map_err(db_error)?;
        let entry=serde_json::from_str(&raw.ok_or_else(missing)?).map_err(db_error)?;
        let incoming=rows(db,"SELECT data FROM memory_entries WHERE json_extract(data,'$.archived')=0 AND EXISTS(SELECT 1 FROM json_each(data,'$.relationships') WHERE json_extract(value,'$.target')=?1) ORDER BY json_extract(data,'$.title') LIMIT 50",&id)?;
        Ok(Detail{entry,incoming})
    }).await?))
}
async fn history(
    State(s): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<Vec<Entry>>, ApiError> {
    Ok(Json(
        s.board
            .with(move |db| {
                let entries = rows(
                    db,
                    "SELECT data FROM memory_history WHERE id=?1 ORDER BY revision DESC LIMIT 50",
                    &id,
                )?;
                if entries.is_empty() {
                    return Err(missing());
                }
                Ok(entries)
            })
            .await?,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn catalog_recovers_vm_context_and_preserves_moves() {
        let path = tempfile::NamedTempFile::new().unwrap();
        let mut db = Connection::open(path.path()).unwrap();
        init(&db).unwrap();
        let host = Uuid::new_v4().to_string();
        let new_host = Uuid::new_v4().to_string();
        let vm = Uuid::new_v4().to_string();
        let other_vm = Uuid::new_v4().to_string();
        let mut put = |value| persist(&mut db, serde_json::from_value(value).unwrap());
        put(json!({"id":host,"entry":{"type":"host","title":"m720q","aliases":["tiny server"]}}))
            .unwrap();
        put(json!({"id":new_host,"entry":{"type":"host","title":"other host"}})).unwrap();
        for (id, title) in [(&vm, "hooksink-ops"), (&other_vm, "markovd-ops")] {
            put(json!({"id":id,"entry":{"type":"vm","title":title,"relationships":[{"kind":"hosted_on","target":host,"source":"CC-71","effective_at":1794835200}]}})).unwrap();
        }
        let changed = json!({"id":vm,"revision":1,"entry":{"type":"vm","title":"hooksink-ops","relationships":[{"kind":"hosted_on","target":new_host,"source":"Migration runbook","effective_at":1795800000}]}});
        put(changed.clone()).unwrap();
        assert_eq!(put(changed).err().unwrap().0, StatusCode::CONFLICT);
        drop(db);
        let db = Connection::open(path.path()).unwrap();
        assert_eq!(find(&db, "tiny server").unwrap()[0].id, host);
        assert_eq!(find(&db, "hooksink-ops").unwrap()[0].id, vm);
        let history = rows(
            &db,
            "SELECT data FROM memory_history WHERE id=?1 ORDER BY revision DESC",
            &vm,
        )
        .unwrap();
        assert_eq!(history.len(), 2);
        assert_eq!(history[0].fields.relationships[0].target, new_host);
        assert_eq!(history[1].fields.relationships[0].target, host);
        assert_eq!(history[1].fields.relationships[0].source, "CC-71");
        assert!(history[0].fields.observation.is_none());
    }
}
