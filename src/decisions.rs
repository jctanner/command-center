//! Human decisions survive provider changes. Recording a choice never performs an action.
use crate::{ApiError, AppState};
use axum::{
    Json, Router,
    extract::{Path, State},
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
#[path = "decision_images.rs"]
mod images;

pub(crate) fn init(db: &Connection) -> rusqlite::Result<()> {
    crate::wakes::init(db)?;
    crate::capacity::init(db)?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS command_decisions(
 id TEXT PRIMARY KEY, topic TEXT UNIQUE NOT NULL, data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS command_images(decision TEXT NOT NULL,sha256 TEXT NOT NULL,png BLOB NOT NULL,thumb BLOB NOT NULL,PRIMARY KEY(decision,sha256));
 CREATE TABLE IF NOT EXISTS command_history(id TEXT NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(id,revision));")
}
pub(crate) fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/v1/decisions", get(list).post(save))
        .route("/api/v1/decisions/{id}/history", get(history))
        .route("/api/v1/decisions/{id}/images/{sha256}", get(images::get))
}
#[derive(Serialize, Deserialize, PartialEq, Debug)]
#[serde(rename_all = "snake_case")]
enum Status {
    Open,
    Snoozed,
    Answered,
    Applied,
    Superseded,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Kind {
    Decision,
    Review,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Comparison {
    label: String,
    values: Vec<String>,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Reference {
    title: String,
    url: String,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Brief {
    // Absent only on historical decisions. Validation runs on create/revise.
    #[serde(skip_serializing_if = "Option::is_none")]
    about: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    if_deferred: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    consequences: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    references: Vec<Reference>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    images: Vec<images::Preview>,
    #[serde(skip_serializing_if = "Option::is_none")]
    request: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    recommended_index: Option<usize>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    comparison: Vec<Comparison>,
    kind: Kind,
    question: String,
    context: String,
    source: String,
    options: Vec<String>,
    recommendation: String,
}
#[derive(Serialize, Deserialize)]
struct Item {
    id: Uuid,
    topic: String,
    revision: u64,
    updated_at: u64,
    actor: String,
    status: Status,
    brief: Brief,
    until: Option<u64>,
    answer: Option<String>,
    evidence: Option<String>,
}
#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
enum Action {
    Create { topic: String, brief: Brief },
    Revise { brief: Brief },
    Snooze { until: u64 },
    Reopen,
    Answer { answer: String },
    Apply { evidence: String },
    Supersede { evidence: String },
}
#[derive(Deserialize)]
struct Write {
    id: Uuid,
    revision: u64,
    actor: String,
    #[serde(flatten)]
    action: Action,
}
fn bad(s: &str) -> ApiError {
    ApiError(StatusCode::BAD_REQUEST, s.into())
}
fn conflict() -> ApiError {
    ApiError(
        StatusCode::CONFLICT,
        "Decision changed or topic already exists. Refresh before continuing.".into(),
    )
}
fn error(_: impl std::fmt::Display) -> ApiError {
    ApiError(
        StatusCode::INTERNAL_SERVER_ERROR,
        "Decision storage unavailable".into(),
    )
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
fn check(s: &str, max: usize) -> Result<(), ApiError> {
    if s.trim().is_empty() || s.len() > max || s.contains('\0') {
        return Err(bad("Missing or oversized decision field"));
    }
    Ok(())
}
impl Brief {
    fn validate(&self) -> Result<(), ApiError> {
        let about = self.about.as_deref().unwrap_or_default().trim();
        if check(about, 600).is_err()
            || about.split_whitespace().count() < 4
            || about == self.question.trim()
            || about == self.context.trim()
        {
            return Err(bad(
                "brief.about must explain the project and purpose in plain language (up to 600 bytes)",
            ));
        }
        if check(self.if_deferred.as_deref().unwrap_or_default(), 400).is_err() {
            return Err(bad(
                "Explain what happens if you wait in brief.if_deferred (up to 400 bytes)",
            ));
        }
        if !self.consequences.as_ref().is_some_and(|values| {
            values.len() == self.options.len()
                && values
                    .iter()
                    .zip(&self.options)
                    .all(|(v, o)| check(v, 400).is_ok() && v.trim() != o.trim())
        }) {
            return Err(bad(
                "Supply brief.consequences with one distinct explanation per option in order (up to 400 bytes each)",
            ));
        }
        images::validate(&self.images)?;
        if self.references.len() > 5 {
            return Err(bad("At most five titled references"));
        }
        for reference in &self.references {
            check(&reference.title, 200)?;
            check(&reference.url, 1024)?;
            let url = reference
                .url
                .parse::<axum::http::Uri>()
                .map_err(|_| bad("Invalid reference URL"))?;
            if !matches!(url.scheme_str(), Some("https" | "http"))
                || url.host().is_none_or(str::is_empty)
                || url.authority().is_some_and(|a| a.as_str().contains('@'))
                || reference.url.contains('\\')
            {
                return Err(bad("Use an absolute HTTP(S) reference without credentials"));
            }
        }
        check(&self.question, 200)?;
        check(&self.context, 1200)?;
        check(&self.source, 512)?;
        check(&self.recommendation, 500)?;
        if let Some(request) = &self.request {
            check(request, 600)?;
        }
        if self
            .recommended_index
            .is_some_and(|i| i >= self.options.len())
        {
            return Err(bad("Recommended choice is out of range"));
        }
        if self.comparison.len() > 4 {
            return Err(bad("At most four comparisons"));
        }
        for row in &self.comparison {
            check(&row.label, 60)?;
            if row.values.len() != self.options.len() || self.options.is_empty() {
                return Err(bad("Supply one comparison value per option"));
            }
            for value in &row.values {
                check(value, 160)?;
            }
        }
        if self.options.len() > 5 {
            return Err(bad("At most five choices"));
        }
        for o in &self.options {
            check(o, 200)?
        }
        Ok(())
    }
}
impl Item {
    fn wake(&mut self, time: u64) {
        if self.status == Status::Snoozed && self.until.is_some_and(|t| t <= time) {
            self.status = Status::Open;
            self.until = None;
        }
    }
}
fn persist(db: &mut Connection, w: Write, time: u64) -> Result<Item, ApiError> {
    let tx = db.transaction().map_err(error)?;
    let item = persist_tx(&tx, w, time)?;
    tx.commit().map_err(error)?;
    Ok(item)
}
fn persist_tx(tx: &Connection, w: Write, time: u64) -> Result<Item, ApiError> {
    check(&w.actor, 100)?;
    let id = w.id.to_string();
    let existing: Option<String> = tx
        .query_row(
            "SELECT data FROM command_decisions WHERE id=?1",
            [&id],
            |row| row.get(0),
        )
        .optional()
        .map_err(error)?;
    let item = match existing {
        None => {
            let Action::Create { topic, brief } = w.action else {
                return Err(conflict());
            };
            if w.revision != 0 {
                return Err(conflict());
            }
            check(&topic, 160)?;
            if !topic
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"-_.".contains(&b))
            {
                return Err(bad("Use a lowercase topic slug"));
            }
            brief.validate()?;
            Item {
                id: w.id,
                topic,
                revision: 1,
                actor: w.actor,
                updated_at: time,
                status: Status::Open,
                brief,
                until: None,
                answer: None,
                evidence: None,
            }
        }
        Some(raw) => {
            let mut d: Item = serde_json::from_str(&raw).map_err(error)?;
            if d.revision != w.revision {
                return Err(conflict());
            }
            d.wake(time);
            let pending = matches!(d.status, Status::Open | Status::Snoozed);
            match w.action {
                Action::Revise { brief } if pending && !d.topic.starts_with("jobs.enable.") => {
                    brief.validate()?;
                    d.brief = brief;
                }
                Action::Snooze { until } if pending => {
                    if until <= time || until > time + 366 * 86400 {
                        return Err(bad("Snooze within the next year"));
                    }
                    d.until = Some(until);
                    d.status = Status::Snoozed;
                }
                Action::Reopen if d.status == Status::Snoozed => {
                    d.status = Status::Open;
                    d.until = None;
                }
                Action::Answer { answer } if pending => {
                    check(&answer, 2000)?;
                    d.answer = Some(answer);
                    d.status = Status::Answered;
                    d.until = None;
                }
                Action::Apply { evidence } if d.status == Status::Answered => {
                    check(&evidence, 1000)?;
                    d.evidence = Some(evidence);
                    d.status = Status::Applied;
                }
                Action::Supersede { evidence } if pending || d.status == Status::Answered => {
                    check(&evidence, 1000)?;
                    d.evidence = Some(evidence);
                    d.status = Status::Superseded;
                    d.until = None;
                }
                _ => return Err(conflict()),
            }
            d.updated_at = time;
            d.actor = w.actor;
            d.revision += 1;
            d
        }
    };
    images::store(tx, &id, &item.brief.images)?;
    let data = serde_json::to_string(&item).map_err(error)?;
    let changed = tx
        .execute(
            "INSERT INTO command_decisions VALUES(?1,?2,?3)
         ON CONFLICT(id) DO UPDATE SET data=excluded.data
         ON CONFLICT(topic) DO NOTHING",
            params![id, item.topic, data],
        )
        .map_err(error)?;
    if changed == 0 {
        return Err(conflict());
    }
    tx.execute(
        "INSERT INTO command_history VALUES(?1,?2,?3)",
        params![id, item.revision, data],
    )
    .map_err(error)?;
    if item.status == Status::Answered && item.actor == "human" {
        crate::wakes::answer(tx, &id, item.revision, time)?;
    }
    Ok(item)
}
async fn save(
    State(s): State<Arc<AppState>>,
    Json(mut w): Json<Write>,
) -> Result<Json<Item>, ApiError> {
    images::prepare(&s, &mut w).await?;
    Ok(Json(s.board.with(move |db| persist(db, w, now())).await?))
}
fn read(db: &Connection, id: Option<String>) -> Result<Vec<Item>, ApiError> {
    let sql = if id.is_some() {
        "SELECT data FROM command_history WHERE id=?1 ORDER BY revision DESC LIMIT 100"
    } else {
        "SELECT data FROM command_decisions WHERE ?1 IS NULL
         ORDER BY json_extract(data,'$.updated_at') DESC,id"
    };
    let mut stmt = db.prepare(sql).map_err(error)?;
    let time = now();
    stmt.query_map([&id], |row| row.get::<_, String>(0))
        .map_err(error)?
        .map(|raw| {
            let mut d: Item = serde_json::from_str(&raw.map_err(error)?).map_err(error)?;
            if id.is_none() {
                d.wake(time)
            }
            Ok(d)
        })
        .collect()
}
async fn list(State(s): State<Arc<AppState>>) -> Result<Json<Vec<Item>>, ApiError> {
    Ok(Json(s.board.with(|db| read(db, None)).await?))
}
async fn history(
    State(s): State<Arc<AppState>>,
    Path(id): Path<Uuid>,
) -> Result<Json<Vec<Item>>, ApiError> {
    Ok(Json(
        s.board
            .with(move |db| read(db, Some(id.to_string())))
            .await?,
    ))
}
pub(crate) fn job_card(
    operation: &str,
    tx: &Connection,
    id: Uuid,
    context: String,
    at: u64,
) -> Result<(), ApiError> {
    let mut data = serde_json::json!({
        "kind":"decision","question":"Enable recurring Observatory collection?",
        "about":"Observatory collects pipeline activity on the work laptop. This schedule asks that service to refresh automatically, without starting an AI agent.",
        "context":context,"source":"Command Center Schedules · reviewed operation",
        "options":["Enable this schedule","Keep paused"],
        "consequences":["The coordinator can activate this exact revision once. It will trigger collection when idle. Pause stops future starts.","The job stays paused and makes no calls."],
        "if_deferred":"No scheduled requests will run. The request expires after 24 hours.",
        "recommendation":"Check the destination and local times before enabling."
    });
    if operation == "harness-update.v1" {
        data["question"] = serde_json::json!("Enable recurring Claude Code, Codex and pi updates?");
        data["about"] = serde_json::json!(
            "This machine may download and install new harness packages and a managed pi Node runtime on every scheduled run."
        );
        data["consequences"][0] = serde_json::json!(
            "The coordinator can enable this exact revision once. No agent restarts or sudo. Pausing stops future starts."
        );
    } else if operation == "ensure-pi-node.v1" {
        data["question"] = serde_json::json!("Enable recurring Node installation for managed pi?");
        data["about"] = serde_json::json!(
            "On this machine, Command Center can download and install Node for managed pi without another prompt on each scheduled run."
        );
        data["consequences"][0] = serde_json::json!(
            "The coordinator can enable this exact revision once. Future runs may write to ~/.local/share/pi-node. Pause prevents future starts."
        );
    }
    let brief = serde_json::from_value(data).map_err(error)?;
    persist_tx(
        tx,
        Write {
            id,
            revision: 0,
            actor: "Command Center".into(),
            action: Action::Create {
                topic: format!("jobs.enable.{id}"),
                brief,
            },
        },
        at,
    )?;
    Ok(())
}
pub(crate) fn withdraw_job_card(tx: &Connection, id: Uuid, at: u64) -> Result<(), ApiError> {
    let item: Item = serde_json::from_str(
        &tx.query_row(
            "SELECT data FROM command_decisions WHERE id=?",
            [id.to_string()],
            |r| r.get::<_, String>(0),
        )
        .map_err(error)?,
    )
    .map_err(error)?;
    if item.topic == format!("jobs.enable.{id}")
        && matches!(
            item.status,
            Status::Open | Status::Snoozed | Status::Answered
        )
    {
        persist_tx(
            tx,
            Write {
                id,
                revision: item.revision,
                actor: "Command Center".into(),
                action: Action::Supersede {
                    evidence: "Enable request replaced or schedule changed.".into(),
                },
            },
            at,
        )?;
    }
    Ok(())
}
pub(crate) fn use_job_card(tx: &Connection, id: Uuid, at: u64) -> Result<(), ApiError> {
    let item: Item = serde_json::from_str(
        &tx.query_row(
            "SELECT data FROM command_decisions WHERE id=?",
            [id.to_string()],
            |r| r.get::<_, String>(0),
        )
        .map_err(error)?,
    )
    .map_err(error)?;
    if item.topic != format!("jobs.enable.{id}")
        || item.status != Status::Answered
        || item.actor != "human"
        || item.answer.as_deref() != Some("Enable this schedule")
    {
        return Err(ApiError(
            StatusCode::CONFLICT,
            "Requires the exact human enable choice on this job card".into(),
        ));
    }
    persist_tx(
        tx,
        Write {
            id,
            revision: item.revision,
            actor: "Command Center".into(),
            action: Action::Apply {
                evidence: "Enabled the reviewed schedule revision.".into(),
            },
        },
        at,
    )?;
    Ok(())
}

#[cfg(test)]
pub(crate) fn test_job_answer(c: &mut Connection, id: Uuid, answer: &str) {
    persist(
        c,
        Write {
            id,
            revision: 1,
            actor: "human".into(),
            action: Action::Answer {
                answer: answer.into(),
            },
        },
        now(),
    )
    .unwrap();
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn old_briefs_are_readable_but_new_writes_need_context() {
        let mut brief: Brief = serde_json::from_value(serde_json::json!({
            "kind":"decision","question":"Replace the published branch?","source":"Review",
            "options":["Replace","Wait"],"context":"Review is paused.","recommendation":"Wait"
        }))
        .unwrap();
        assert!(brief.validate().is_err());
        assert!(serde_json::to_value(&brief).unwrap().get("about").is_none());
        brief.about = Some("The installer needs a fix for offline users.".into());
        assert!(brief.validate().is_err());
        brief.if_deferred = Some("Review remains paused.".into());
        brief.consequences = Some(vec!["Update reviewers".into()]);
        assert!(brief.validate().is_err());
        brief
            .consequences
            .as_mut()
            .unwrap()
            .push("Keep the current version".into());
        assert!(brief.validate().is_ok());
        brief.references.push(Reference {
            title: "Installer fix".into(),
            url: "javascript:alert(1)".into(),
        });
        assert!(brief.validate().is_err());
        brief.references[0].url = "https://example.org/review/34#discussion".into();
        assert!(brief.validate().is_ok());
    }
    #[test]
    fn comparison_columns_must_match_choices() {
        let mut brief: Brief = serde_json::from_value(serde_json::json!({
         "kind":"decision","source":"test","question":"Pick?","options":["A","B"],
         "context":"Two options","recommendation":"A","about":"The sample project needs a release date.",
         "if_deferred":"The release stays on hold.","consequences":["Ship now","Wait a week"]
        }))
        .unwrap();
        assert!(brief.validate().is_ok());
        brief.comparison.push(Comparison {
            label: "Time".into(),
            values: vec!["1h".into()],
        });
        assert!(brief.validate().is_err());
        brief.comparison[0].values.push("2h".into());
        brief.recommended_index = Some(2);
        assert!(brief.validate().is_err());
        brief.recommended_index = Some(0);
        assert!(brief.validate().is_ok());
    }
    #[test]
    fn decisions_preserve_answers_and_reject_stale_or_duplicate_work() {
        let mut db = Connection::open_in_memory().unwrap();
        init(&db).unwrap();
        let id = Uuid::new_v4();
        let write = |revision, action| Write {
            id,
            revision,
            actor: "tester".into(),
            action,
        };
        let create = || {
            write(
                0,
                Action::Create {
                    topic: "demo".into(),
                    brief: Brief {
                        about: Some("A new recording explains setup.".into()),
                        if_deferred: Some("Publication waits.".into()),
                        consequences: Some(vec![]),
                        references: vec![],
                        images: vec![],
                        request: None,
                        comparison: vec![],
                        recommended_index: None,
                        kind: Kind::Review,
                        question: "Which?".into(),
                        context: "Two demos".into(),
                        source: "CC-186".into(),
                        recommendation: "A".into(),
                        options: vec![],
                    },
                },
            )
        };
        persist(&mut db, create(), 1).unwrap();
        assert!(
            persist(
                &mut db,
                Write {
                    id: Uuid::new_v4(),
                    ..create()
                },
                2
            )
            .is_err()
        );
        let mut d = persist(&mut db, write(1, Action::Snooze { until: 10 }), 2).unwrap();
        d.wake(9);
        assert_eq!(d.status, Status::Snoozed);
        d.wake(10);
        assert_eq!(d.status, Status::Open);
        let answer = || Action::Answer { answer: "A".into() };
        assert!(persist(&mut db, write(1, answer()), 11).is_err());
        assert!(
            persist(
                &mut db,
                write(
                    2,
                    Action::Apply {
                        evidence: "No".into()
                    }
                ),
                11
            )
            .is_err()
        );
        persist(&mut db, write(2, answer()), 11).unwrap();
        assert!(persist(&mut db, write(3, answer()), 11).is_err());
        persist(
            &mut db,
            write(
                3,
                Action::Apply {
                    evidence: "Verified".into(),
                },
            ),
            12,
        )
        .unwrap();
        let rows = read(&db, Some(id.to_string())).unwrap();
        assert_eq!(rows.len(), 4);
        assert_eq!(rows[0].answer.as_deref(), Some("A"));
        assert_eq!(rows[1].status, Status::Answered);
    }
}
