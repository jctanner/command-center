//! Durable schedule occurrences. Claim before launch, never replay a claimed occurrence.
mod lifecycle;
mod workflow;
pub(crate) use workflow::shadow;
pub mod workflow_output;
use crate::{ApiError, AppState, launch};
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    routing::{get, post},
};
use chrono::{LocalResult, NaiveDateTime, TimeZone, Utc};
use chrono_tz::Tz;
use croner::Cron;
pub(crate) use lifecycle::{Closing, RunGroup, groups};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{sync::Arc, time::Duration};
pub use workflow::replay_pr_watch;

pub(crate) fn init(c: &Connection) -> rusqlite::Result<()> {
    shadow::jobs::init(c)?;
    c.execute_batch("CREATE TABLE IF NOT EXISTS schedules(id TEXT PRIMARY KEY, revision INTEGER NOT NULL, next_at INTEGER, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS watch_receipts(operation TEXT PRIMARY KEY, schedule TEXT NOT NULL, fingerprint TEXT NOT NULL, data TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS watch_history ON watch_receipts(schedule);
    CREATE TABLE IF NOT EXISTS workflow_lists(schedule TEXT PRIMARY KEY, policy TEXT NOT NULL, active TEXT NOT NULL, previous TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS workflow_baseline(schedule TEXT PRIMARY KEY, slot INTEGER NOT NULL, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS workflow_console(schedule TEXT PRIMARY KEY, run TEXT UNIQUE NOT NULL, output TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS schedule_runs(id TEXT NOT NULL, due INTEGER NOT NULL, phase TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(id,due));
    CREATE INDEX IF NOT EXISTS schedule_launch_lookup ON schedule_runs(json_extract(data,'$.launch_id'));
    CREATE INDEX IF NOT EXISTS schedule_runs_by_time ON schedule_runs(id,CAST(json_extract(data,'$.due') AS INTEGER) DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS schedule_runs_manual_id ON schedule_runs(json_extract(data,'$.manual_id')) WHERE json_extract(data,'$.manual_id') IS NOT NULL;")
}
pub(crate) fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .merge(shadow::jobs::routes())
        .route("/api/v1/schedules", get(list).post(save))
        .route("/api/v1/schedules/preview", post(preview))
        .route(
            "/api/v1/schedules/{id}/workflow",
            get(shadow::definition::view).post(shadow::definition::edit),
        )
        .route(
            "/api/v1/schedules/{id}/workflow/targets",
            post(shadow::definition::targets),
        )
        .route(
            "/api/v1/schedules/{id}/workflow/watch",
            get(shadow::definition::watch::list).post(shadow::definition::watch::mutate),
        )
        .route("/api/v1/schedules/{id}/runs", get(history).post(run_now))
        .route("/api/v1/schedules/{id}/runs/{run_id}", get(manual_receipt))
        .route(
            "/api/v1/schedules/{id}/runs/{run_id}/output",
            get(shadow::output),
        )
        .route("/api/v1/schedules/{id}/retire", post(retire))
        .route("/api/v1/schedules/{id}/pause", post(pause))
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
enum Timing {
    Once {
        local: String,
        timezone: String,
    },
    Cron {
        expression: String,
        timezone: String,
    },
}
impl Timing {
    fn next(&self, after: i64) -> Result<Option<i64>, ApiError> {
        let zone = match self {
            Self::Once { timezone, .. } | Self::Cron { timezone, .. } => timezone,
        };
        let tz: Tz = zone
            .parse()
            .map_err(|_| bad("Choose an IANA timezone, for example America/New_York"))?;
        match self {
            Self::Once { local, .. } => {
                let naive = NaiveDateTime::parse_from_str(local, "%Y-%m-%dT%H:%M")
                    .map_err(|_| bad("Enter a local date and time"))?;
                match tz.from_local_datetime(&naive) {
                    LocalResult::Single(at) => {
                        Ok((at.timestamp() > after).then_some(at.timestamp()))
                    }
                    _ => Err(bad(
                        "This local time is ambiguous or does not exist due to daylight saving. Choose another time.",
                    )),
                }
            }
            Self::Cron { expression, .. } => {
                if expression.len() > 120
                    || expression.split_whitespace().count() != 5
                    || !expression
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b" *,/-\t".contains(&b))
                {
                    return Err(bad("Enter five cron fields: minute hour day month weekday"));
                }
                let cron: Cron = expression
                    .parse()
                    .map_err(|_| bad("Invalid cron expression"))?;
                let cursor = tz
                    .timestamp_opt(after, 0)
                    .single()
                    .ok_or_else(|| bad("Invalid schedule time"))?;
                Ok(Some(
                    cron.find_next_occurrence(&cursor, false)
                        .map_err(|_| bad("Cron expression has no supported upcoming occurrence"))?
                        .timestamp(),
                ))
            }
        }
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Fields {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    execution: Option<workflow::Execution>,
    title: String,
    timing: Timing,
    enabled: bool,
    singleton: bool,
    #[serde(default)]
    close_when_done: bool,
    host: String,
    path: String,
    provider: String,
    model: Option<String>,
    python_venv: Option<String>,
    prompt: String,
}
#[derive(Clone, Serialize, Deserialize)]
struct Schedule {
    id: String,
    revision: i64,
    endpoint: String,
    #[serde(default)]
    retired: bool,
    #[serde(flatten)]
    fields: Fields,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Write {
    id: String,
    revision: Option<i64>,
    entry: Fields,
}
#[derive(Clone, Serialize, Deserialize)]
struct FinalReply {
    conversation: String,
    cursor: String,
    text: String,
    truncated: bool,
    captured_at: i64,
    native_session: Option<String>,
}
#[derive(Clone, Serialize, Deserialize)]
struct Run {
    #[serde(flatten)]
    progress: shadow::Progress,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    workflow: Option<workflow::Receipt>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    final_reply: Option<FinalReply>,
    #[serde(default)]
    close_when_done: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    close_status: Option<String>,
    due: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    manual_id: Option<String>,
    phase: String,
    note: String,
    host: String,
    endpoint: String,
    launch_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    instance: Option<String>,
    window: Option<String>,
    pane: Option<String>,
}
fn bad(s: &str) -> ApiError {
    ApiError(StatusCode::BAD_REQUEST, s.into())
}
fn db(_: impl std::fmt::Display) -> ApiError {
    ApiError(
        StatusCode::INTERNAL_SERVER_ERROR,
        "Schedule storage unavailable".into(),
    )
}
fn conflict(s: &str) -> ApiError {
    ApiError(StatusCode::CONFLICT, s.into())
}
fn now() -> i64 {
    Utc::now().timestamp()
}
fn decode<T: serde::de::DeserializeOwned>(s: String) -> Result<T, ApiError> {
    serde_json::from_str(&s).map_err(db)
}
fn checked<T: serde::Serialize>(v: &T) -> Result<String, ApiError> {
    serde_json::to_string(v).map_err(db)
}
fn read_rows<T: serde::de::DeserializeOwned>(
    c: &Connection,
    sql: &str,
    p: impl rusqlite::Params,
) -> Result<Vec<T>, ApiError> {
    let mut stmt = c.prepare(sql).map_err(db)?;
    stmt.query_map(p, |r| r.get::<_, String>(0))
        .map_err(db)?
        .map(|r| decode(r.map_err(db)?))
        .collect()
}
fn dates(t: &Timing, start: i64) -> Result<Vec<i64>, ApiError> {
    let mut out = vec![];
    let mut at = start;
    for _ in 0..5 {
        let Some(next) = t.next(at)? else { break };
        out.push(next);
        at = next;
    }
    Ok(out)
}
fn cadence(t: &Timing) -> Result<String, ApiError> {
    Ok(match t {
        Timing::Cron { expression, .. } => expression
            .parse::<Cron>()
            .map_err(|_| bad("Invalid cron expression"))?
            .describe(),
        Timing::Once { .. } => "Runs once at the selected local time.".into(),
    })
}
async fn preview(Json(t): Json<Timing>) -> Result<Json<Value>, ApiError> {
    let runs = dates(&t, now())?;
    Ok(Json(
        json!({"next_runs": runs, "description": cadence(&t)?}),
    ))
}
fn completed_singleton(c: &Connection, cfg: &Schedule) -> Result<bool, ApiError> {
    if !cfg.fields.singleton || !matches!(cfg.fields.timing, Timing::Once { .. }) {
        return Ok(false);
    }
    c.query_row(
        "SELECT EXISTS(SELECT 1 FROM schedule_runs WHERE id=? AND phase IN ('launched','finished'))",
        [&cfg.id], |r| r.get(0),
    ).map_err(db)
}
async fn list(State(s): State<Arc<AppState>>) -> Result<Json<Vec<Value>>, ApiError> {
    Ok(Json(s.board.with(|c|{
        let mut stmt=c.prepare("SELECT data,next_at FROM schedules ORDER BY json_extract(data,'$.title') COLLATE NOCASE").map_err(db)?;
        stmt.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,Option<i64>>(1)?))).map_err(db)?
            .map(|r|{let (raw,next)=r.map_err(db)?; let cfg:Schedule=decode(raw)?;
                  let completed=completed_singleton(c,&cfg)?;
                  let latest: Option<String>=c.query_row("SELECT data FROM schedule_runs WHERE id=? ORDER BY CAST(json_extract(data,'$.due') AS INTEGER) DESC,rowid DESC LIMIT 1", [&cfg.id], |r|r.get(0)).optional().map_err(db)?;
                  let latest=latest.map(decode::<Run>).transpose()?;
                  let description=cadence(&cfg.fields.timing)?;
                  let mut item=serde_json::to_value(cfg).map_err(db)?;
                  item["completed"]=json!(completed);
                  item["latest_run"]=json!(latest);
                  item["cadence"]=json!(description);
                  item["next_at"]=json!(next);
                  Ok(item)}).collect()
    }).await?))
}
#[derive(Deserialize)]
struct RunQuery {
    launch_id: Option<uuid::Uuid>,
}
async fn history(
    State(s): State<Arc<AppState>>,
    Path(id): Path<String>,
    Query(q): Query<RunQuery>,
) -> Result<Json<Vec<Run>>, ApiError> {
    Ok(Json(
        s.board
            .with(move |c| {
                if let Some(launch)=q.launch_id {
                    return read_rows(c,"SELECT data FROM schedule_runs WHERE id=? AND json_extract(data,'$.launch_id')=? LIMIT 1",params![id,launch.to_string()]);
                }
                read_rows(
                    c,
                    "SELECT data FROM schedule_runs WHERE id=? ORDER BY CAST(json_extract(data,'$.due') AS INTEGER) DESC, rowid DESC LIMIT 50",
                    [id],
                )
            })
            .await?,
    ))
}
fn validate(w: &Write) -> Result<(), ApiError> {
    let e = &w.entry;
    if e.execution.is_some() {
        return Err(bad("Workflow schedules cannot be saved through this API."));
    }
    if !uuid::Uuid::parse_str(&w.id).is_ok_and(|u| u.to_string() == w.id)
        || e.title.trim().is_empty()
        || e.title.len() > 120
        || e.title.chars().any(char::is_control)
        || !e.path.starts_with('/')
        || e.path.len() > 4096
        || e.path.chars().any(char::is_control)
        || !matches!(e.provider.as_str(), "codex" | "claude" | "pi" | "goose")
        || e.prompt.trim().is_empty()
        || e.prompt.len() > 24000
        || e.prompt
            .chars()
            .any(|c| c.is_control() && c != '\n' && c != '\t')
    {
        return Err(bad(
            "Schedule needs a title, absolute project directory, supported harness and nonempty prompt",
        ));
    }
    if e.model.as_ref().is_some_and(|s| {
        s.len() > 200
            || s.starts_with('-')
            || s.chars().any(|c| c.is_whitespace() || c.is_control())
    }) || e
        .python_venv
        .as_ref()
        .is_some_and(|s| s.len() > 4096 || s.chars().any(char::is_control))
    {
        return Err(bad("Invalid model or Python venv"));
    }
    Ok(())
}
async fn save(
    State(s): State<Arc<AppState>>,
    Json(w): Json<Write>,
) -> Result<Json<Value>, ApiError> {
    validate(&w)?;
    let reserved = s
        .shadow
        .as_ref()
        .and_then(|p| p.fallback)
        .is_some_and(|id| id.to_string() == w.id);
    if reserved && w.entry.enabled {
        return Err(conflict("Markov fallback must remain paused"));
    }
    let next = w.entry.timing.next(now())?;
    if w.entry.enabled && next.is_none() {
        return Err(bad("Enabled schedules need a future occurrence"));
    }
    let m = s.registry.get(&w.entry.host).await?;
    let endpoint = crate::attention::scope(&m.config, "", "", "").0;
    let out=s.board.with(move|c|{
        let tx=c.transaction().map_err(db)?;
        let current:Option<i64>=tx.query_row("SELECT revision FROM schedules WHERE id=? AND coalesce(json_extract(data,'$.retired'),0)=0",[&w.id],|r|r.get(0)).optional().map_err(db)?;
        if current.is_none() && tx.query_row("SELECT EXISTS(SELECT 1 FROM schedules WHERE id=?)",[&w.id],|r|r.get::<_,bool>(0)).map_err(db)? {return Err(conflict("Retired schedules cannot be edited"));}
        if current.is_some() && read_schedule(&tx,&w.id)?.fields.execution.is_some(){return Err(conflict("Operator-owned workflow"));}
        if reserved {
            let old=read_schedule(&tx,&w.id)?;
            if old.fields.enabled || old.fields.host!=w.entry.host || old.endpoint!=endpoint {
                return Err(conflict("Keep the paused fallback on its reserved machine"));
            }
        }
        if current!=w.revision{return Err(conflict("Schedule changed. Refresh before saving."));}
        if current.is_none() && tx.query_row("SELECT count(*)>=100 FROM schedules",[],|r|r.get::<_,bool>(0)).map_err(db)? {return Err(conflict("Schedule limit reached"));}
        let v=Schedule{id:w.id,revision:current.unwrap_or(0)+1,endpoint,retired:false,fields:w.entry};
        let next=next.filter(|_|v.fields.enabled);
        tx.execute("INSERT INTO schedules VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,next_at=excluded.next_at,data=excluded.data",params![v.id,v.revision,next,checked(&v)?]).map_err(db)?;
        tx.commit().map_err(db)?;
        let mut out=serde_json::to_value(v).map_err(db)?;out["next_at"]=json!(next);Ok(out)
    }).await?;
    Ok(Json(out))
}
fn claim(c: &mut Connection, at: i64) -> Result<Option<(Schedule, Run)>, ApiError> {
    // Recurring operator workflows have their own bounded worker.

    let tx = c.transaction().map_err(db)?;
    let row: Option<(String, i64)> = tx
        .query_row(
            "SELECT data,next_at FROM schedules WHERE next_at<=? AND id NOT IN (SELECT id FROM managed_jobs) AND json_extract(data,'$.execution.fallback') IS NULL ORDER BY next_at,id LIMIT 1",
            [at],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(db)?;
    let Some((raw, due)) = row else {
        return Ok(None);
    };
    claim_occurrence(tx, decode(raw)?, due, at, None)
}
fn claim_occurrence(
    tx: rusqlite::Transaction<'_>,
    mut config: Schedule,
    due: i64,
    at: i64,
    pins: Option<Value>,
) -> Result<Option<(Schedule, Run)>, ApiError> {
    // No catch-up storm. A delayed occurrence is recorded but never launched.
    let missed = at.saturating_sub(due) > 90;
    let next = config.fields.timing.next(at).unwrap_or(None);
    if next.is_none() {
        config.fields.enabled = false;
        config.revision += 1;
    }
    let run = Run {
        progress: Default::default(),
        workflow: config.fields.execution.as_ref().map(|execution| {
            let mut receipt = workflow::Receipt::claimed(config.revision, execution);
            receipt.pins = pins;
            receipt
        }),
        close_when_done: config.fields.close_when_done,
        close_status: None,
        final_reply: None,
        due,
        manual_id: None,
        phase: if missed { "missed" } else { "claimed" }.into(),
        note: if missed {
            "Outside the 90-second dispatch window; no launch."
        } else {
            "Occurrence claimed; not replayable."
        }
        .into(),
        host: config.fields.host.clone(),
        endpoint: config.endpoint.clone(),
        launch_id: None,
        instance: None,
        window: None,
        pane: None,
    };
    tx.execute(
        "UPDATE schedules SET next_at=?,revision=?,data=? WHERE id=?",
        params![next, config.revision, checked(&config)?, config.id],
    )
    .map_err(db)?;
    let inserted = tx
        .execute(
            "INSERT OR IGNORE INTO schedule_runs VALUES(?,?,?,?)",
            params![config.id, run.due, run.phase, checked(&run)?],
        )
        .map_err(db)?;
    tx.commit().map_err(db)?;
    Ok((inserted == 1 && !missed).then_some((config, run)))
}
async fn record(s: &AppState, id: String, r: Run) -> Result<(), ApiError> {
    s.board
        .with(move |c| {
            c.execute(
                "UPDATE schedule_runs SET phase=?,data=? WHERE id=? AND ((? IS NULL AND due=?) OR json_extract(data,'$.manual_id')=?)",
                params![r.phase, checked(&r)?, id, r.manual_id, r.due, r.manual_id],
            )
            .map_err(db)?;
            Ok(())
        })
        .await
}
async fn dispatch(s: &Arc<AppState>, cfg: &Schedule, run: &mut Run) -> Result<(), ApiError> {
    // Never fall through to a native agent on an unsupported workflow.
    if cfg.fields.execution.is_some() || run.workflow.is_some() {
        return Err(conflict("Workflow dispatch is disabled"));
    }
    let schedule = cfg.clone();
    if s.board
        .with(move |c| completed_singleton(c, &schedule))
        .await?
    {
        run.phase = "skipped".into();
        run.note = "One-time singleton already launched.".into();
        return Ok(());
    }
    let m = s.registry.get(&run.host).await?;
    if crate::attention::scope(&m.config, "", "", "").0 != run.endpoint {
        return Err(conflict(
            "Machine connection changed; review and save the schedule again",
        ));
    }
    if cfg.fields.singleton {
        let id = cfg.id.clone();
        let prior:Vec<Run>=s.board.with(move|c|read_rows(c,"SELECT data FROM schedule_runs WHERE id=? AND phase IN ('attempted','uncertain','launched') LIMIT 101",[id])).await?;
        if prior.len() > 100 {
            return Err(conflict(
                "Too many unresolved runs to verify singleton safety",
            ));
        }
        for mut old in prior {
            let launch_id = old
                .launch_id
                .clone()
                .ok_or_else(|| conflict("Previous launch identity unavailable"))?;
            let Json(v) = launch::status(
                State(s.clone()),
                Path(old.host.clone()),
                axum::extract::Query(launch::Recovery {
                    connection_revision: None,
                    endpoint: Some(old.endpoint.clone()),
                    launch_id,
                }),
            )
            .await?;
            let gone = if v["found"] == false && old.phase == "launched" {
                if let Some(window) = &old.window {
                    let machine = s.registry.get(&old.host).await?;
                    let inventory = crate::tmux::inventory(&machine.transport).await?;
                    crate::attention::scope(&machine.config, "", "", "").0 == old.endpoint
                        && !inventory
                            .sessions
                            .iter()
                            .any(|ss| ss.windows.iter().any(|w| &w.id == window))
                } else {
                    false
                }
            } else {
                false
            };
            if v["exited"] == true || gone {
                old.phase = "finished".into();
                old.note = "Previous launch is no longer active.".into();
                record(s, cfg.id.clone(), old).await?;
            } else {
                run.phase = "skipped".into();
                run.note =
                    "Singleton: previous run is active or could not be proven finished.".into();
                return Ok(());
            }
        }
    }
    let e = &cfg.fields;
    let Json(p) = launch::prepare(
        State(s.clone()),
        Path(run.host.clone()),
        axum::extract::Query(launch::Prepare {
            pre_trust: false,
            python_venv: e.python_venv.clone(),
            connection_revision: m.connection_revision.clone(),
            path: e.path.clone(),
            provider: e.provider.clone(),
            model: e.model.clone(),
            approval_policy: None,
            target_session: None,
            target_session_name: None,
            window_name: Some(e.title.clone()),
            card_name: None,
        }),
    )
    .await?;
    if p["endpoint"].as_str() != Some(&run.endpoint) {
        return Err(conflict("Endpoint changed during preparation"));
    }
    let token = p["token"]
        .as_str()
        .ok_or_else(|| db("Missing token"))?
        .to_owned();
    run.launch_id = Some(
        p["launch_id"]
            .as_str()
            .ok_or_else(|| db("Missing launch ID"))?
            .to_owned(),
    );
    run.phase = "attempted".into();
    run.note = "Launch attempted once; verify the original receipt if uncertain.".into();
    let id = cfg.id.clone();
    let revision = cfg.revision;
    let attempt = run.clone();
    let marked=s.board.with(move|c|Ok(c.execute("UPDATE schedule_runs SET phase=?,data=? WHERE id=? AND ((? IS NULL AND due=?) OR json_extract(data,'$.manual_id')=?) AND EXISTS(SELECT 1 FROM schedules WHERE id=? AND revision=?)",
        params![attempt.phase,checked(&attempt)?,id,attempt.manual_id,attempt.due,attempt.manual_id,id,revision]).map_err(db)?==1)).await?;
    if !marked || *s.shutdown.borrow() {
        run.phase = "skipped".into();
        run.note = "Schedule changed or CC stopped before launch.".into();
        return Ok(());
    }
    // Freeze only the prompt digest at dispatch. Later schedule edits cannot
    // reclassify a run, and only a verified original launch can use this proof.
    if let Some(launch) = run.launch_id.clone() {
        let host = run.host.clone();
        let proof = crate::outbox::digest(&e.prompt);
        let _=s.board.with(move|c|c.execute("INSERT OR IGNORE INTO wake_origins(kind,host,instance,proof) VALUES('schedule',?,?,?)",params![host,launch,proof]).map_err(db)).await;
    }
    let Json(v) = launch::start(
        State(s.clone()),
        Path(run.host.clone()),
        Json(launch::Start {
            token,
            conversation: None,
            initial_prompt: Some(e.prompt.clone()),
        }),
    )
    .await?;
    run.instance = v["identity"].as_str().map(str::to_owned);
    run.window = v["window"].as_str().map(str::to_owned);
    run.pane = v["pane"].as_str().map(str::to_owned);
    run.phase = "launched".into();
    run.note = if run.close_when_done && !v["folder_trust"].is_object() {
        "Waiting for a verified final reply and coordinator acknowledgement."
    } else if v["folder_trust"].is_object() {
        "Agent needs human folder trust."
    } else {
        "Launch accepted. See Agents for live state."
    }
    .into();
    Ok(())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RunNow {
    revision: i64,
    id: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Retire {
    revision: i64,
}
fn read_schedule(c: &Connection, id: &str) -> Result<Schedule, ApiError> {
    let raw: Option<String> = c
        .query_row("SELECT data FROM schedules WHERE id=?", [id], |row| {
            row.get(0)
        })
        .optional()
        .map_err(db)?;
    let raw = raw.ok_or_else(|| ApiError(StatusCode::NOT_FOUND, "Schedule not found".into()))?;
    decode(raw)
}
fn read_manual(c: &Connection, id: &str, run_id: &str) -> Result<Option<Run>, ApiError> {
    let raw: Option<String> = c
        .query_row(
            "SELECT data FROM schedule_runs WHERE id=? AND json_extract(data,'$.manual_id')=?",
            [id, run_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(db)?;
    raw.map(decode).transpose()
}
async fn manual_receipt(
    State(s): State<Arc<AppState>>,
    Path((id, run_id)): Path<(String, String)>,
) -> Result<Json<Run>, ApiError> {
    Ok(Json(
        s.board
            .with(move |c| {
                read_manual(c, &id, &run_id)?.ok_or_else(|| {
                    ApiError(StatusCode::NOT_FOUND, "Manual run receipt not found".into())
                })
            })
            .await?,
    ))
}
async fn retire(
    State(s): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(b): Json<Retire>,
) -> Result<Json<Value>, ApiError> {
    disable_schedule(s, id, b.revision, true).await
}
async fn pause(
    State(s): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(b): Json<Retire>,
) -> Result<Json<Value>, ApiError> {
    disable_schedule(s, id, b.revision, false).await
}
async fn disable_schedule(
    s: Arc<AppState>,
    id: String,
    revision: i64,
    retire: bool,
) -> Result<Json<Value>, ApiError> {
    guard_fallback(&s, &id)?;
    let v = s
        .board
        .with(move |c| {
            let tx = c.transaction().map_err(db)?;
            let mut cfg = read_schedule(&tx, &id)?;
            if cfg.revision != revision || cfg.retired {
                return Err(conflict(
                    "Schedule changed or is retired; refresh before continuing",
                ));
            }
            if completed_singleton(&tx, &cfg)? {
                return Err(conflict("This one-time singleton is already complete"));
            }
            if cfg.fields.execution.is_some() {
                return Err(conflict("Operator-owned workflow"));
            }
            cfg.retired = retire;
            cfg.fields.enabled = false;
            cfg.revision += 1;
            tx.execute(
                "UPDATE schedules SET data=?,revision=?,next_at=NULL WHERE id=?",
                params![checked(&cfg)?, cfg.revision, id],
            )
            .map_err(db)?;
            tx.commit().map_err(db)?;
            let mut v = serde_json::to_value(cfg).map_err(db)?;
            v["next_at"] = Value::Null;
            Ok(v)
        })
        .await?;
    Ok(Json(v))
}
fn guard_fallback(s: &AppState, id: &str) -> Result<(), ApiError> {
    if s.shadow
        .as_ref()
        .and_then(|p| p.fallback)
        .is_some_and(|v| v.to_string() == id)
    {
        return Err(conflict(
            "Agent fallback reserved by Markov. Disable the operator watch before enabling or launching it.",
        ));
    }
    Ok(())
}
async fn run_now(
    State(s): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(b): Json<RunNow>,
) -> Result<Json<Run>, ApiError> {
    if !uuid::Uuid::parse_str(&b.id).is_ok_and(|id| id.to_string() == b.id) {
        return Err(bad("Use a new manual run UUID"));
    }
    // Serialize native start with the due worker so both check the same
    // singleton evidence and neither can pass the check concurrently.
    guard_fallback(&s, &id)?;
    let _guard = s.schedule_dispatch.try_lock().map_err(|_| {
        conflict("A schedule is dispatching; check the original receipt or refresh")
    })?;
    let (cfg, run, claimed) = s
        .board
        .with(move |c| {
            let tx = c.transaction().map_err(db)?;
            let cfg = read_schedule(&tx, &id)?;
            if let Some(r) = read_manual(&tx, &id, &b.id)? {
                return Ok((cfg, r, false));
            }
            if cfg.revision != b.revision || cfg.retired {
                return Err(conflict(
                    "Schedule changed or is retired; refresh before running",
                ));
            }
            if completed_singleton(&tx, &cfg)? {
                return Err(conflict("This one-time singleton is already complete"));
            }
            if cfg.fields.execution.is_some() {
                return Err(conflict("Workflow dispatch is disabled"));
            }
            let run = Run {
                progress: Default::default(),
                workflow: None,
                close_when_done: false,
                close_status: None,
                final_reply: None,
                due: now(),
                manual_id: Some(b.id),
                phase: "claimed".into(),
                note: "Manual run claimed; not replayable.".into(),
                host: cfg.fields.host.clone(),
                endpoint: cfg.endpoint.clone(),
                launch_id: None,
                instance: None,
                window: None,
                pane: None,
            };
            // Positive slots are reserved for cron. Manual receipts sort by
            // their stored timestamp, independent of the internal negative key.
            let slot: i64 = tx
                .query_row(
                    "SELECT coalesce(min(due),0)-1 FROM schedule_runs WHERE id=? AND due<0",
                    [&id],
                    |row| row.get(0),
                )
                .map_err(db)?;
            let inserted = tx
                .execute(
                    "INSERT OR IGNORE INTO schedule_runs VALUES(?,?,?,?)",
                    params![id, slot, run.phase, checked(&run)?],
                )
                .map_err(db)?;
            if inserted != 1 {
                return Err(conflict("Manual run UUID already used"));
            }
            tx.commit().map_err(db)?;
            Ok((cfg, run, true))
        })
        .await?;
    Ok(Json(if claimed {
        finish(&s, cfg, run).await?
    } else {
        run
    }))
}
async fn finish(s: &Arc<AppState>, cfg: Schedule, mut run: Run) -> Result<Run, ApiError> {
    if let Err(err) = dispatch(s, &cfg, &mut run).await {
        run.phase = if run.phase == "attempted" {
            "uncertain"
        } else {
            "failed"
        }
        .into();
        run.note = err.1.chars().take(500).collect();
    }
    record(s, cfg.id, run.clone()).await?;
    Ok(run)
}
pub(crate) fn worker(s: Arc<AppState>) -> tokio::task::JoinHandle<()> {
    let mut stop = s.shutdown.subscribe();
    tokio::spawn(async move {
        if s.board.with(shadow::recover).await.is_ok() {
            tokio::spawn(shadow::jobs::worker(s.clone()));
            if let Some(policy) = s.shadow.clone() {
                tokio::spawn(shadow::worker(s.clone(), policy));
            }
        }
        loop {
            if *stop.borrow() {
                break;
            }
            if let Ok(_guard) = s.schedule_dispatch.try_lock() {
                match s.board.with(|c| claim(c, now())).await {
                    Ok(Some((cfg, run))) => {
                        if finish(&s, cfg, run).await.is_err() {
                            tracing::warn!("Could not record scheduled launch outcome");
                        }
                    }
                    Ok(None) => {}
                    Err(_) => tracing::warn!("Could not claim scheduled occurrence"),
                }
            }
            tokio::select! {_=stop.changed()=>break,_=tokio::time::sleep(Duration::from_secs(5))=>{}}
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn utc(s: &str) -> i64 {
        chrono::DateTime::parse_from_rfc3339(s).unwrap().timestamp()
    }

    #[test]
    fn cron_preview_preserves_local_hour_across_dst_and_rejects_extra_fields() {
        let mut timing = Timing::Cron {
            expression: "0 9 * * 1-5".into(),
            timezone: "America/New_York".into(),
        };
        let next = dates(&timing, utc("2026-03-06T00:00:00Z")).unwrap();
        assert_eq!(next.len(), 5);
        assert_eq!(next[0], utc("2026-03-06T14:00:00Z"));
        assert_eq!(next[1], utc("2026-03-09T13:00:00Z"));
        if let Timing::Cron { expression, .. } = &mut timing {
            *expression = "0 0 9 * * 1-5".into();
        }
        assert!(dates(&timing, 0).is_err());
    }

    #[test]
    fn once_rejects_ambiguous_and_nonexistent_local_times() {
        for local in ["2026-03-08T02:30", "2026-11-01T01:30"] {
            let timing = Timing::Once {
                local: local.into(),
                timezone: "America/New_York".into(),
            };
            assert!(timing.next(0).is_err());
        }
    }

    #[test]
    fn occurrence_is_durable_and_missed_once_is_not_dispatched() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("board.sqlite");
        let mut conn = Connection::open(&file).unwrap();
        init(&conn).unwrap();
        let due = utc("2026-03-06T14:00:00Z");
        for (id, late) in [("on-time", 0), ("late", 91)] {
            let config = Schedule {
                id: id.into(),
                revision: 1,
                endpoint: "local".into(),
                retired: false,
                fields: Fields {
                    execution: None,
                    title: id.into(),
                    timing: Timing::Once {
                        local: "2026-03-06T14:00".into(),
                        timezone: "UTC".into(),
                    },
                    enabled: true,
                    singleton: true,
                    close_when_done: false,
                    host: "local".into(),
                    path: "/tmp".into(),
                    provider: "codex".into(),
                    model: None,
                    python_venv: None,
                    prompt: "Test".into(),
                },
            };
            conn.execute(
                "INSERT INTO schedules VALUES(?,?,?,?)",
                params![id, 1, due, checked(&config).unwrap()],
            )
            .unwrap();
            if late == 0 {
                let (claimed, run) = claim(&mut conn, due).unwrap().unwrap();
                assert_eq!(claimed.revision, 2);
                assert!(!claimed.fields.enabled);
                assert_eq!(run.phase, "claimed");
            } else {
                assert!(claim(&mut conn, due + late).unwrap().is_none());
            }
        }
        drop(conn);
        let mut conn = Connection::open(&file).unwrap();
        assert!(claim(&mut conn, due + 300).unwrap().is_none());
        let phases: Vec<String> = conn
            .prepare("SELECT phase FROM schedule_runs ORDER BY id")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        assert_eq!(phases, ["missed", "claimed"]);
    }
}
