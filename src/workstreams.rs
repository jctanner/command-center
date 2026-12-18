//! Shared display metadata. Membership has no effect on agents or ticket ownership.
use crate::{ApiError, AppState};
use axum::{Json, extract::State, http::StatusCode};
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{collections::HashSet, sync::Arc};
use uuid::Uuid;

#[derive(Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Groups {
    revision: u64,
    groups: Vec<Group>,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Group {
    id: Uuid,
    name: String,
    ticket: Option<u32>,
    status: String,
    members: Vec<String>,
}
fn storage(_: impl std::fmt::Display) -> ApiError {
    ApiError(
        StatusCode::INTERNAL_SERVER_ERROR,
        "Workstream storage unavailable".into(),
    )
}
pub(crate) fn init(c: &Connection) -> rusqlite::Result<()> {
    c.execute_batch("CREATE TABLE IF NOT EXISTS workstreams(id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL);")
}
fn read(c: &Connection) -> Result<Groups, ApiError> {
    let data: Option<String> = c
        .query_row("SELECT data FROM workstreams WHERE id=1", [], |r| r.get(0))
        .optional()
        .map_err(storage)?;
    Ok(data
        .map(|v| serde_json::from_str(&v).map_err(storage))
        .transpose()?
        .unwrap_or_default())
}
fn write(c: &Connection, g: &mut Groups) -> Result<(), ApiError> {
    g.revision += 1;
    c.execute(
        "INSERT OR REPLACE INTO workstreams VALUES(1,?)",
        [serde_json::to_string(g).map_err(storage)?],
    )
    .map_err(storage)?;
    Ok(())
}
pub(crate) fn transfer(c: &Connection, old: &str, new: &str) -> Result<(), ApiError> {
    let mut g = read(c)?;
    if g.groups.iter().any(|v| v.members.iter().any(|m| m == new)) {
        return Ok(());
    }
    if let Some(slot) = g
        .groups
        .iter_mut()
        .flat_map(|v| &mut v.members)
        .find(|m| *m == old)
    {
        *slot = new.into();
        write(c, &mut g)?;
    }
    Ok(())
}
fn change(c: &mut Connection, mut next: Groups) -> Result<Groups, ApiError> {
    let tx = c.transaction().map_err(storage)?;
    let prior = read(&tx)?;
    if next.revision != prior.revision {
        return Err(ApiError(
            StatusCode::CONFLICT,
            "Workstreams changed. Refresh before editing.".into(),
        ));
    }
    let mut ids = HashSet::new();
    let mut keys = HashSet::new();
    let mut names = HashSet::new();
    let invalid = || {
        ApiError(
            StatusCode::BAD_REQUEST,
            "Check group names, status, ticket numbers and unique card keys.".into(),
        )
    };
    if next.groups.len() > 64 {
        return Err(invalid());
    }
    for g in &next.groups {
        if g.id.is_nil()
            || !ids.insert(g.id)
            || g.name.trim().is_empty()
            || !names.insert(g.name.trim().to_lowercase())
            || g.name.chars().count() > 80
            || g.status.chars().count() > 240
            || g.name.chars().chain(g.status.chars()).any(char::is_control)
            || g.members.len() > 64
            || g.members.iter().any(|k| {
                k.len() != 64
                    || !k
                        .bytes()
                        .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
                    || !keys.insert(k)
            })
        {
            return Err(invalid());
        }
        if let Some(n) = g.ticket
            && !prior
                .groups
                .iter()
                .any(|v| v.id == g.id && v.ticket == g.ticket)
        {
            let exists=tx.query_row("SELECT EXISTS(SELECT 1 FROM tickets WHERE json_extract(data,'$.number')=? AND id NOT IN(SELECT id FROM ticket_deletions))",[n],|r|r.get::<_,bool>(0)).map_err(storage)?;
            if n == 0 || !exists {
                return Err(invalid());
            }
        }
    }
    write(&tx, &mut next)?;
    tx.commit().map_err(storage)?;
    Ok(next)
}
fn snapshot(c: &Connection) -> Result<Value, ApiError> {
    let g = read(c)?;
    let mut open = Vec::new();
    if g.groups.iter().any(|v| v.ticket.is_some()) {
        let mut stmt=c.prepare("SELECT topic,json_extract(data,'$.brief.question'),id FROM command_decisions
            WHERE json_extract(data,'$.status')='open' OR (json_extract(data,'$.status')='snoozed' AND json_extract(data,'$.until')<=unixepoch())
            ORDER BY json_extract(data,'$.updated_at') DESC").map_err(storage)?;
        let mut rows = stmt.query([]).map_err(storage)?;
        while let Some(row) = rows.next().map_err(storage)? {
            let topic: String = row.get(0).map_err(storage)?;
            let Some(n) = topic.split('.').next().and_then(|s| {
                s.to_ascii_lowercase()
                    .strip_prefix("cc-")?
                    .parse::<u32>()
                    .ok()
            }) else {
                continue;
            };
            if g.groups.iter().any(|v| v.ticket == Some(n)) {
                let question: String = row.get(1).map_err(storage)?;
                let id: String = row.get(2).map_err(storage)?;
                open.push(json!({"id":id,"question":question,"ticket":n}));
            }
        }
    }
    Ok(json!({"revision":g.revision,"groups":g.groups,"decisions":open}))
}
pub(crate) async fn view(State(s): State<Arc<AppState>>) -> Result<Json<Value>, ApiError> {
    s.board.with(|c| snapshot(c)).await.map(Json)
}
pub(crate) async fn save(
    State(s): State<Arc<AppState>>,
    Json(body): Json<Groups>,
) -> Result<Json<Groups>, ApiError> {
    s.board.with(move |c| change(c, body)).await.map(Json)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn metadata_only_and_revision_guard() {
        let mut c = Connection::open_in_memory().unwrap();
        init(&c).unwrap();
        c.execute_batch("CREATE TABLE tickets(id TEXT,data TEXT);CREATE TABLE ticket_deletions(id TEXT);INSERT INTO tickets VALUES('ticket',json_object('number',21));CREATE TABLE command_decisions(id TEXT,topic TEXT,data TEXT);INSERT INTO command_decisions SELECT 'd', 'cc-21.ask',json_object('status','open','brief',json_object('question','Go?'));INSERT INTO command_decisions SELECT 'e','cc-210.ask',data FROM command_decisions;").unwrap();
        let key = "a".repeat(64);
        let mut body = json!({"revision":0,"groups":[{"id":Uuid::new_v4(),"name":"Review","ticket":21,"status":"Waiting on review","members":[key]}]});
        let save = |c: &mut Connection, b: Value| change(c, serde_json::from_value(b).unwrap());
        save(&mut c, body.clone()).unwrap();
        assert_eq!(
            snapshot(&c).unwrap()["decisions"].as_array().unwrap().len(),
            1
        );
        assert!(save(&mut c, body.clone()).is_err());
        body["revision"] = json!(1);
        body["groups"][0]["members"] = json!([key, key]);
        assert!(save(&mut c, body).is_err());
        transfer(&c, &key, &"b".repeat(64)).unwrap();
        assert_eq!(read(&c).unwrap().groups[0].members[0], "b".repeat(64));
        save(&mut c, json!({"revision":2,"groups":[]})).unwrap();
        assert_eq!(
            c.query_row("SELECT count(*) FROM tickets", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            1
        );
    }
}
