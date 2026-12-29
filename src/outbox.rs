//! Explicit durable human messages. Only queued intents may dispatch; terminal
//! submission is not provider acceptance, and uncertain input is never replayed.
use crate::{ApiError, AppState, agents, queue::AgentState};
use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::{get, post},
};
use futures_util::{StreamExt, stream};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::sync::{Mutex, Notify};

#[derive(Default)]
pub(crate) struct Outbox {
    started: AtomicBool,
    enqueue: Mutex<()>,
    locks: Mutex<HashMap<String, Arc<Mutex<()>>>>,
    wake: Notify,
}
#[derive(Clone, Serialize, Deserialize)]
struct Log {
    conversation: String,
    device: u64,
    inode: u64,
    size: u64,
}
#[derive(Clone, Serialize, Deserialize)]
struct Record {
    #[serde(default)]
    human: bool,
    #[serde(default)]
    sender: Option<crate::signals::Sender>,
    id: String,
    host: String,
    endpoint: String,
    scope: String,
    target: agents::Target,
    instance: String,
    conversation: Option<String>,
    text: String,
    digest: String,
    #[serde(default)]
    payload_digest: String,
    status: String,
    note: String,
    revision: u64,
    created_at: u64,
    updated_at: u64,
    baseline: Option<Log>,
    #[serde(default)]
    pending_pi_session: Option<String>,
    #[serde(default, alias = "pending_codex_session")]
    pending_native_session: Option<String>,
    #[serde(default, alias = "pending_codex_screen")]
    pending_native_screen: Option<String>,
    seen_message: Option<u64>,
    #[serde(default)]
    command_message: Option<u64>,
    #[serde(default)]
    native_status_command: bool,
    #[serde(default)]
    attachment: Option<crate::attachments::Attachment>,
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
pub(crate) fn digest(text: &str) -> String {
    format!(
        "{:x}",
        Sha256::digest(text.replace("\r\n", "\n").trim().as_bytes())
    )
}
fn storage(_: impl std::fmt::Display) -> ApiError {
    ApiError(
        StatusCode::INTERNAL_SERVER_ERROR,
        "Agent outbox storage unavailable; no automatic retry was made".into(),
    )
}
fn conflict(message: &str) -> ApiError {
    ApiError(StatusCode::CONFLICT, message.into())
}
fn unresolved(r: &Record) -> bool {
    matches!(
        r.status.as_str(),
        "queued" | "submitting" | "submitted" | "uncertain" | "blocked"
    )
}
// Definite submissions can wait in the native CLI while later intents follow.
// Uncertain/blocked input and legacy unanchored receipts remain FIFO barriers.
fn blocks_dispatch(r: &Record) -> bool {
    unresolved(r)
        && !(r.status == "submitted"
            && (r.baseline.is_some()
                || r.pending_pi_session.is_some()
                || r.pending_native_session.is_some()))
}
fn stored(c: &Connection, id: &str) -> Result<Option<Record>, ApiError> {
    c.query_row("SELECT data FROM agent_outbox WHERE id=?1", [id], |r| {
        r.get::<_, String>(0)
    })
    .optional()
    .map_err(storage)?
    .map(|v| serde_json::from_str(&v).map_err(storage))
    .transpose()
}
// These predicates also define the partial indexes. Historical receipts keep
// their UUIDs, payload proofs and log positions, but never occupy delivery slots.
const ACTIVE: &str = "phase IN ('queued','submitting','submitted','uncertain','blocked')";
const SETTLED: &str = "phase IN ('seen','command','cli_submitted','cancelled')";
const ATTACHED: &str = "json_extract(data,'$.attachment.state') IS NOT NULL";
const MAX_PENDING: u64 = 256;
const MAX_PENDING_BYTES: u64 = 4 * 1024 * 1024;

pub(crate) fn init(c: &Connection) -> rusqlite::Result<()> {
    c.execute_batch(&format!(
        "CREATE INDEX IF NOT EXISTS outbox_active ON agent_outbox(seq) WHERE {ACTIVE};
         CREATE INDEX IF NOT EXISTS outbox_settled ON agent_outbox(seq) WHERE {SETTLED};
         CREATE INDEX IF NOT EXISTS outbox_attachments ON agent_outbox(seq) WHERE {ATTACHED};"
    ))
}

fn read_records(
    c: &Connection,
    sql: &str,
    args: impl rusqlite::Params,
) -> Result<Vec<Record>, ApiError> {
    let mut q = c.prepare_cached(sql).map_err(storage)?;
    q.query_map(args, |r| r.get::<_, String>(0))
        .map_err(storage)?
        .map(|v| serde_json::from_str(&v.map_err(storage)?).map_err(storage))
        .collect()
}
fn records(c: &Connection, scope: Option<&str>) -> Result<Vec<Record>, ApiError> {
    match scope {
        // Exact-scope reconciliation needs archived positions and ambiguous
        // submissions too. A global bulk action can never affect those rows.
        Some(key) => read_records(
            c,
            "SELECT data FROM agent_outbox WHERE scope=? ORDER BY seq",
            [key],
        ),
        None => read_records(
            c,
            "SELECT data FROM agent_outbox WHERE phase!='archived' ORDER BY seq",
            [],
        ),
    }
}
fn pending(c: &Connection) -> Result<Vec<Record>, ApiError> {
    read_records(
        c,
        &format!("SELECT data FROM agent_outbox WHERE {ACTIVE} ORDER BY seq"),
        [],
    )
}
fn visible(c: &Connection) -> Result<Vec<Record>, ApiError> {
    read_records(c,&format!(
        "SELECT data FROM (
            SELECT seq,data FROM agent_outbox WHERE {ACTIVE}
            UNION ALL
            SELECT seq,data FROM (SELECT seq,data FROM agent_outbox WHERE {SETTLED} ORDER BY seq DESC LIMIT 100)
        ) ORDER BY seq"),[])
}
fn write(c: &Connection, record: &Record, expected: u64) -> Result<bool, ApiError> {
    let data = serde_json::to_string(record).map_err(storage)?;
    Ok(c.execute(
        "UPDATE agent_outbox SET phase=?1,revision=?2,data=?3 WHERE id=?4 AND revision=?5",
        params![record.status, record.revision, data, record.id, expected],
    )
    .map_err(storage)?
        == 1)
}
async fn change(
    s: &AppState,
    mut r: Record,
    status: &str,
    note: &str,
) -> Result<Option<Record>, ApiError> {
    let expected = r.revision;
    r.revision += 1;
    r.updated_at = now();
    r.status = status.into();
    r.note = note.into();
    if let Some(a) = r.attachment.as_mut() {
        if matches!(status, "submitted" | "cli_submitted") && a.submitted_at.is_none() {
            a.submitted_at = Some(r.updated_at);
        }
        if status == "seen" && a.seen_at.is_none() {
            a.seen_at = Some(r.updated_at);
        }
        if a.state == "expired" && a.expired_at.is_none() {
            a.expired_at = Some(r.updated_at);
        }
    }
    s.board
        .with(move |c| {
            let tx = c.transaction().map_err(storage)?;
            if !write(&tx, &r, expected)? {
                return Ok(None);
            }
            if let Some(sender) = &r.sender {
                let anchor =
                    r.baseline.as_ref().zip(r.seen_message).map(|(l, pos)| {
                        json!([l.conversation, l.device, l.inode, pos]).to_string()
                    });
                crate::signals::native(
                    &tx,
                    &r.host,
                    &r.instance,
                    &r.id,
                    sender,
                    &r.status,
                    anchor,
                )?;
            }
            tx.commit().map_err(storage)?;
            Ok(Some(r))
        })
        .await
}
fn public(r: &Record) -> Value {
    json!({"sender":r.sender,"id":r.id,"host":r.host,"session":r.target.session,"window":r.target.window,"pane":r.target.pane,
        "instance":r.instance,"conversation":r.conversation,"text":r.text,"status":r.status,"note":r.note,
        "revision":r.revision,"created_at":r.created_at,"updated_at":r.updated_at,"seen_message":r.seen_message,"command_message":r.command_message,"attachment":r.attachment})
}
pub(crate) fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/v1/agents/outbox", get(list))
        .route(
            "/api/v1/agents/outbox/bulk",
            get(bulk_preview).post(bulk_apply),
        )
        .route("/api/v1/agents/outbox/{id}", post(action))
}
async fn list(
    State(s): State<Arc<AppState>>,
) -> Result<impl axum::response::IntoResponse, ApiError> {
    let view = s
        .board
        .with(|c| {
            let view: Vec<_> = visible(c)?
                .iter()
                .map(|r| {
                    let mut v = public(r);
                    crate::wakes::name_sender(c, &mut v["sender"]);
                    if let Some(w) = crate::wakes::chat_wake(
                        c,
                        &r.id,
                        &r.host,
                        &r.instance,
                        r.conversation.as_deref().unwrap_or_default(),
                    )? {
                        v["wake"] = w;
                    }
                    Ok(v)
                })
                .collect::<Result<Vec<_>, ApiError>>()?;
            Ok(view)
        })
        .await?;
    Ok((
        [("Cache-Control", "private, no-store")],
        Json(json!({"entries":view})),
    ))
}
fn bulk_eligible(r: &Record, action: &str) -> bool {
    match action {
        "cancel" => matches!(r.status.as_str(), "queued" | "blocked"),
        "archive" => !matches!(r.status.as_str(), "queued" | "submitting" | "archived"),
        _ => false,
    }
}
fn bulk_snapshot(entries: &[Record], action: &str) -> Result<Value, ApiError> {
    if !matches!(action, "cancel" | "archive") {
        return Err(ApiError(
            StatusCode::BAD_REQUEST,
            "Choose cancel or archive".into(),
        ));
    }
    let selected: Vec<_> = entries
        .iter()
        .filter(|r| bulk_eligible(r, action))
        .collect();
    let identities: Vec<_> = selected.iter().map(|r| (&r.id, r.revision)).collect();
    let expected = format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(&(action, identities)).unwrap())
    );
    Ok(
        json!({"action":action,"expected":expected,"count":selected.len(),
        "uncertain":selected.iter().filter(|r|r.status=="uncertain").count(),
        "submitted":selected.iter().filter(|r|r.status=="submitted").count(),
        "skipped":entries.iter().filter(|r|r.status!="archived"&&!bulk_eligible(r,action)).count()}),
    )
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct BulkPreview {
    action: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct BulkApply {
    action: String,
    expected: String,
}
async fn bulk_preview(
    State(s): State<Arc<AppState>>,
    axum::extract::Query(body): axum::extract::Query<BulkPreview>,
) -> Result<Json<Value>, ApiError> {
    Ok(Json(
        s.board
            .with(move |c| bulk_snapshot(&records(c, None)?, &body.action))
            .await?,
    ))
}
async fn bulk_apply(
    State(s): State<Arc<AppState>>,
    Json(body): Json<BulkApply>,
) -> Result<Json<Value>, ApiError> {
    let value = s.board.with(move |c| {
        let tx=c.transaction().map_err(storage)?;
        let entries=records(&tx,None)?;
        let snapshot=bulk_snapshot(&entries,&body.action)?;
        if snapshot["expected"].as_str()!=Some(body.expected.as_str()) {
            return Err(conflict("Outbox changed. Nothing was changed by this batch; refresh and review the counts again."));
        }
        let mut changed=Vec::new();
        for mut r in entries.into_iter().filter(|r|bulk_eligible(r,&body.action)) {
            let revision=r.revision;r.revision+=1;r.updated_at=now();
            if body.action=="cancel" {r.status="cancelled".into();r.note="Cancelled in CC before terminal submission by bulk action.".into();}
            else {r.status="archived".into();r.text.clear();r.note="Archived by user in bulk; this does not undo or retry terminal input.".into();}
            if !write(&tx,&r,revision)? {return Err(conflict("Outbox changed; the entire batch was rolled back."));}
            if let Some(sender)=&r.sender{
                crate::signals::native(&tx,&r.host,&r.instance,&r.id,sender,&r.status,None)?;
            }
            changed.push(public(&r));
        }
        tx.commit().map_err(storage)?;
        Ok(json!({"action":body.action,"count":changed.len(),"entries":changed}))
    }).await?;
    s.outbox.wake.notify_one();
    Ok(Json(value))
}
async fn lookup(s: &AppState, id: String) -> Result<Option<Record>, ApiError> {
    s.board.with(move |c| stored(c, &id)).await
}
fn duplicate(r: &Record, host: &str, text: &str) -> Result<(), ApiError> {
    let payload = format!("{:x}", Sha256::digest(text.as_bytes()));
    let same_text = if r.payload_digest.is_empty() {
        r.text == text
    } else {
        r.payload_digest == payload
    };
    if r.host != host || !same_text {
        return Err(conflict(
            "Message ID already belongs to a different intent; no input was sent",
        ));
    }
    Ok(())
}
pub(crate) async fn enqueue(
    s: Arc<AppState>,
    host: String,
    id: String,
    token: String,
    text: String,
    attachments: Option<Vec<crate::attachments::Source>>,
    (sender, human): (Option<crate::signals::Sender>, bool),
) -> Result<Json<Value>, ApiError> {
    if uuid::Uuid::parse_str(&id).is_err() || id.len() != 36 {
        return Err(ApiError(
            StatusCode::BAD_REQUEST,
            "Invalid outbox message ID".into(),
        ));
    }
    let _enqueue = s.outbox.enqueue.lock().await;
    if let Some(existing) = lookup(&s, id.clone()).await? {
        duplicate(&existing, &host, &text)?;
        if existing.sender != sender || existing.human != human {
            return Err(conflict("Message UUID belongs to a different sender"));
        }
        let stored_sources: Vec<_> = existing
            .attachment
            .iter()
            .map(|a| a.source.clone())
            .collect();
        if attachments.as_deref().unwrap_or(&[]) != stored_sources
            || (attachments.is_some() && attachments.as_ref().is_some_and(Vec::is_empty))
        {
            return Err(conflict(
                "Message UUID belongs to a different attachment intent",
            ));
        }
        return Ok(Json(json!({"outbox":public(&existing)})));
    }
    let prepared = if attachments.is_some() {
        let token = token.clone();
        Some(
            s.board
                .with(move |c| crate::attachments::peek(c, &token))
                .await?,
        )
    } else {
        None
    };
    let (target, identity, attachment, pending_native_session, pending_native_screen) =
        if let Some(g) = &prepared {
            (
                g.target.clone(),
                g.identity.clone(),
                Some(g.attachment.clone()),
                None,
                None,
            )
        } else {
            let g = agents::claim_message(&s, &host, &token).await?;
            let pending = g.pending_native_session;
            let screen = if pending.is_some() {
                Some(g.screen)
            } else {
                None
            };
            (g.target, g.identity, None, pending, screen)
        };
    let machine = s.registry.get(&host).await?;
    if machine.connection_revision != target.connection_revision
        || prepared
            .as_ref()
            .is_some_and(|g| g.endpoint != crate::attention::scope(&machine.config, "", "", "").0)
    {
        return Err(conflict("Machine changed; message was not queued"));
    }
    let (endpoint, scope) = crate::attention::scope(
        &machine.config,
        &target.session,
        &target.window,
        &target.pane,
    );
    let record = Record {
        human,
        sender,
        id,
        host,
        endpoint,
        scope: format!("{scope}/{}", identity),
        conversation: target.conversation.clone(),
        target,
        instance: identity,
        digest: digest(&text),
        payload_digest: format!("{:x}", Sha256::digest(text.as_bytes())),
        text,
        status: "queued".into(),
        note: "Queued in CC; waiting for verified native input (Ready or Working).".into(),
        revision: 1,
        created_at: now(),
        updated_at: now(),
        baseline: None,
        pending_pi_session: None,
        pending_native_session,
        pending_native_screen,
        seen_message: None,
        command_message: None,
        native_status_command: false,
        attachment,
    };
    let view = public(&record);
    s.board
        .with(move |c| {
            let tx = c.transaction().map_err(storage)?;
            let c = &tx;
            capacity(c, &record)?;
            if let Some(refs) = attachments {
                let g = crate::attachments::claim(
                    c,
                    &token,
                    &record.host,
                    &record.id,
                    &record.text,
                    &refs,
                )?;
                if g.endpoint != record.endpoint || g.identity != record.instance {
                    return Err(conflict("Attachment target changed"));
                }
            }
            c.execute(
                "INSERT INTO agent_outbox(id,scope,phase,revision,data) VALUES (?1,?2,?3,?4,?5)",
                params![
                    record.id,
                    record.scope,
                    record.status,
                    record.revision,
                    serde_json::to_string(&record).map_err(storage)?
                ],
            )
            .map_err(storage)?;
            if let Some(sender) = &record.sender {
                crate::signals::native(
                    c,
                    &record.host,
                    &record.instance,
                    &record.id,
                    sender,
                    "queued",
                    None,
                )?;
            }
            tx.commit().map_err(storage)?;
            Ok(())
        })
        .await?;
    s.outbox.wake.notify_one();
    Ok(Json(json!({"outbox":view})))
}
fn capacity(c: &Connection, record: &Record) -> Result<(), ApiError> {
    // Both native sends and coordinator wakes call this inside their insert
    // transaction. SQLite length(TEXT) counts characters, Rust counts bytes.
    let (count, bytes): (u64, u64) = c
        .prepare_cached(&format!(
            "SELECT count(*), coalesce(sum(length(CAST(json_extract(data,'$.text') AS BLOB))),0)
         FROM agent_outbox WHERE {ACTIVE}"
        ))
        .map_err(storage)?
        .query_row([], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(storage)?;
    if count >= MAX_PENDING {
        return Err(conflict(
            "The shared outbox has 256 unresolved deliveries. Wait for delivery or review pending messages in All outboxes. Nothing was sent.",
        ));
    }
    if bytes + record.text.len() as u64 > MAX_PENDING_BYTES {
        return Err(conflict(
            "Pending messages would exceed the shared 4 MiB limit. Wait for delivery or review pending messages in All outboxes. Nothing was sent.",
        ));
    }
    Ok(())
}
// Never put a wake into the normal busy-time input queue. Claim the verified
// idle target once, using the same locks, capacity, durable receipt and guards.
pub async fn wake(
    s: &AppState,
    host: &str,
    id: &str,
    token: &str,
    text: String,
) -> Result<&'static str, ApiError> {
    let grant = agents::claim_message(s, host, token).await?;
    let target = grant.target;
    let machine = s.registry.get(host).await?;
    let (endpoint, key) = crate::attention::scope(
        &machine.config,
        &target.session,
        &target.window,
        &target.pane,
    );
    let mut record = Record {
        human: false,
        sender: None,
        id: id.into(),
        host: host.into(),
        endpoint,
        scope: format!("{key}/{}", grant.identity),
        conversation: target.conversation.clone(),
        target,
        instance: grant.identity,
        digest: digest(&text),
        payload_digest: format!("{:x}", Sha256::digest(text.as_bytes())),
        text,
        status: "submitting".into(),
        note: "Submitting idle-only coordinator wake once.".into(),
        revision: 1,
        created_at: now(),
        updated_at: now(),
        baseline: None,
        pending_pi_session: None,
        pending_native_session: None,
        pending_native_screen: None,
        seen_message: None,
        command_message: None,
        native_status_command: false,
        attachment: None,
    };
    let _lock = target_lock(s, &record).await;
    let _endpoint = machine.file_writes.lock().await;
    if record.target.connection_revision != machine.connection_revision
        || s.registry.get(host).await?.connection_revision != machine.connection_revision
    {
        return Ok("not_sent");
    }
    let mut request = record.target.request();
    request["wake"] = json!(true);
    request["action"] = json!("outbox_status");
    request["identity"] = json!(record.instance);
    let Ok(observation) = machine
        .transport
        .agent_request(request)
        .await
        .map_err(ApiError::from)
        .and_then(agents::result)
    else {
        return Ok("not_sent");
    };
    let Ok(log) = serde_json::from_value::<Log>(observation["log"].clone()) else {
        return Ok("not_sent");
    };
    if Some(&log.conversation) != record.conversation.as_ref()
        || observation["instance"] != record.instance
        || observation["activity"]["state"] != "ready"
        || observation["send_available"] != true
        || observation["wake_editor_empty"] != true
        || observation["input_guard"] != grant.screen
    {
        return Ok("not_sent");
    }
    record.baseline = Some(log);
    let r = record.clone();
    let saved = s
        .board
        .with(move |c| {
            let tx = c.transaction().map_err(storage)?;
            if records(&tx, Some(&r.scope))?.iter().any(unresolved) {
                return Ok(false);
            }
            capacity(&tx, &r)?;
            tx.execute(
                "INSERT INTO agent_outbox(id,scope,phase,revision,data) VALUES(?,?,?,?,?)",
                params![
                    r.id,
                    r.scope,
                    r.status,
                    r.revision,
                    serde_json::to_string(&r).map_err(storage)?
                ],
            )
            .map_err(storage)?;
            tx.commit().map_err(storage)?;
            Ok(true)
        })
        .await?;
    if !saved {
        return Ok("not_sent");
    }
    let mut request = record.target.request();
    request["action"] = json!("send");
    request["identity"] = json!(record.instance);
    request["text"] = json!(record.text);
    request["require_active"] = json!(true);
    request["require_ready"] = json!(true);
    request["wake"] = json!(true);
    request["input_guard"] = json!(grant.screen);
    let result = machine.transport.agent_request(request).await;
    let (phase, outcome, note) = match result {
        Ok(v) if v["ok"]["sent"] == true => (
            "submitted",
            "submitted",
            "Coordinator wake submitted once. Awaiting native history.",
        ),
        Ok(v) if v["ok"]["not_sent"] == true || v["status"] == 409 => (
            "cancelled",
            "not_sent",
            "Idle boundary changed before wake input.",
        ),
        _ => (
            "uncertain",
            "uncertain",
            "Coordinator wake uncertain. No automatic retry.",
        ),
    };
    change(s, record, phase, note).await?;
    s.outbox.wake.notify_one();
    Ok(outcome)
}

async fn target_lock(s: &AppState, r: &Record) -> tokio::sync::OwnedMutexGuard<()> {
    let key = format!("{}/{}", r.host, r.target.pane);
    let mutex = {
        let mut locks = s.outbox.locks.lock().await;
        locks.retain(|_, v| Arc::strong_count(v) > 1);
        locks.entry(key).or_default().clone()
    };
    mutex.lock_owned().await
}
async fn group(s: &AppState, scope: String) -> Result<Vec<Record>, ApiError> {
    s.board.with(move |c| records(c, Some(&scope))).await
}
async fn annotate(
    s: &AppState,
    entries: &[Record],
    note: &str,
    block: bool,
) -> Result<(), ApiError> {
    for r in entries.iter().filter(|r| unresolved(r)) {
        let phase = if block && r.status == "queued" {
            "blocked"
        } else {
            r.status.as_str()
        };
        if r.note != note || r.status != phase {
            let _ = change(s, r.clone(), phase, note).await?;
        }
    }
    Ok(())
}
fn matching_receipt(r: &Record, observation: &Value, used: &HashSet<(String, u64)>) -> Option<u64> {
    let log: Log = serde_json::from_value(observation["log"].clone()).ok()?;
    let minimum = if let Some(baseline) = &r.baseline {
        if log.conversation != baseline.conversation
            || log.device != baseline.device
            || log.inode != baseline.inode
            || log.size < baseline.size
        {
            return None;
        }
        baseline.size
    } else {
        // Pi allocates a process-linked UUID before persisting its first log.
        // Only an empty-session anchor recorded BEFORE paste can confirm it.
        if let Some(expected) = r.pending_native_session.as_deref() {
            if observation["native_session"].as_str() != Some(expected) {
                return None;
            }
        } else {
            let expected = r.pending_pi_session.as_deref()?;
            if observation["pi_session"].as_str() != Some(expected) {
                return None;
            }
        }
        0
    };
    observation["users"].as_array()?.iter().find_map(|u| {
        let position = u["position"].as_u64()?;
        (position >= minimum
            && u["digest"].as_str() == Some(r.digest.as_str())
            && !used.contains(&(log.conversation.clone(), position)))
        .then_some(position)
    })
}
fn native_status_command(provider: &str, text: &str) -> bool {
    matches!(provider, "codex" | "claude") && text.trim() == "/status"
}
const CLI_SUBMITTED_NOTE: &str = "Submitted native /status command to the CLI. This command may not appear in conversation history; execution and model read are not confirmed. Check the terminal for its output. No resend was made.";

async fn confirm_observed(
    s: &AppState,
    entries: &mut [Record],
    observation: &Value,
) -> Result<(), ApiError> {
    let mut used: HashSet<_> = entries
        .iter()
        .filter_map(|r| {
            Some((
                r.baseline.as_ref()?.conversation.clone(),
                r.seen_message.or(r.command_message)?,
            ))
        })
        .collect();
    let ambiguous_archived: Vec<_> = entries
        .iter()
        .filter(|r| {
            r.status == "archived"
                && (r.baseline.is_some()
                    || r.pending_pi_session.is_some()
                    || r.pending_native_session.is_some())
                && r.seen_message.is_none()
                && r.command_message.is_none()
        })
        .cloned()
        .collect();
    for r in entries
        .iter_mut()
        .filter(|r| matches!(r.status.as_str(), "submitted" | "uncertain"))
    {
        if ambiguous_archived.iter().any(|old| {
            old.created_at <= r.created_at
                && old.digest == r.digest
                && (old.pending_pi_session.as_ref().is_some_and(|session| {
                    r.pending_pi_session.as_ref() == Some(session)
                        || observation["pi_session"].as_str() == Some(session.as_str())
                }) || old.pending_native_session.as_ref().is_some_and(|session| {
                    r.pending_native_session.as_ref() == Some(session)
                        || observation["native_session"].as_str() == Some(session.as_str())
                }) || (old.baseline.is_some()
                    && old
                        .baseline
                        .as_ref()
                        .map(|l| (&l.conversation, l.device, l.inode))
                        == r.baseline
                            .as_ref()
                            .map(|l| (&l.conversation, l.device, l.inode))))
        }) {
            let note = "An earlier identical submission has unconfirmed delivery; transcript matching is ambiguous. No retry was made.";
            if r.note != note
                && let Some(updated) = change(s, r.clone(), &r.status, note).await?
            {
                *r = updated;
            }
            continue;
        }
        if r.status == "submitted"
            && native_status_command(observation["provider"].as_str().unwrap_or(""), &r.text)
        {
            if let Some(updated) = change(s, r.clone(), "cli_submitted", CLI_SUBMITTED_NOTE).await?
            {
                *r = updated;
            }
            continue;
        }
        let chat = matching_receipt(r, observation, &used);
        let command = if chat.is_none() && r.text.trim_start().starts_with('!') {
            let mut evidence = observation.clone();
            evidence["users"] = observation["commands"].clone();
            if observation["provider"] == "claude" {
                let mut normalized = r.clone();
                normalized.digest = digest(&format!(
                    "!{}",
                    r.text
                        .trim_start()
                        .strip_prefix('!')
                        .unwrap_or("")
                        .trim_start()
                ));
                matching_receipt(&normalized, &evidence, &used)
            } else {
                matching_receipt(r, &evidence, &used)
            }
        } else {
            None
        };
        if let Some(position) = chat.or(command) {
            let mut updated = r.clone();
            if command.is_some() {
                updated.command_message = Some(position);
            } else {
                updated.seen_message = Some(position);
            }
            if updated.baseline.is_none() {
                let mut log: Log = serde_json::from_value(observation["log"].clone())
                    .expect("matching_receipt validated the log");
                log.size = 0;
                updated.conversation = Some(log.conversation.clone());
                updated.baseline = Some(log);
            }
            if let Some(updated) = change(
                s,
                updated,
                if command.is_some() { "command" } else { "seen" },
                if command.is_some() { if observation["provider"]=="claude" { "Claude executed this input as a native local command. Output is shown in command history. No resend was made." } else { "Pi interpreted this input as a native shell command, not a user chat message. No resend was made." } } else { "Seen in the process-linked conversation." },
            )
            .await?
            {
                used.insert((
                    updated.baseline.as_ref().unwrap().conversation.clone(),
                    position,
                ));
                *r = updated;
            }
        }
    }
    if let Some(first) = entries.first() {
        crate::signals::replies(
            &s.board,
            &first.host,
            &first.instance,
            &observation["_answered"],
        )
        .await;
    }
    Ok(())
}
// Reconcile only the exact process-linked history observation already being
// returned to the client. No SSH request, dispatch or input is performed here.
pub(crate) async fn history_receipts(
    s: &AppState,
    scope: String,
    observation: &Value,
) -> Result<Vec<Value>, ApiError> {
    let entries = group(s, scope.clone()).await?;
    let Some(first) = entries.first() else {
        return Ok(vec![]);
    };
    let _lock = target_lock(s, first).await;
    let mut entries = group(s, scope).await?;
    confirm_observed(s, &mut entries, observation).await?;
    Ok(entries
        .iter()
        .filter(|r| r.status != "archived")
        .map(public)
        .collect())
}
// Caller owns the target and endpoint locks. File IO never means native input.
async fn attachment_ready(
    s: &AppState,
    r: Record,
    transport: &crate::transport::Transport,
    allow_copy: bool,
) -> Result<Option<Record>, ApiError> {
    let Some(a) = r.attachment.as_ref() else {
        return Ok(Some(r));
    };
    let state = a.state.clone();
    if state == "pending" && !allow_copy {
        return Err(conflict(
            "No copy exists to inspect; the queued worker has not copied it",
        ));
    }
    if matches!(state.as_str(), "uncertain" | "failed" | "expired") && allow_copy {
        return Ok(None);
    }
    if state == "copying" && allow_copy {
        let mut changed = r;
        let a = changed.attachment.as_mut().unwrap();
        a.state = "uncertain".into();
        a.error = Some(
            "Copy interrupted; explicitly check the attachment. It will not be copied again."
                .into(),
        );
        let _=change(s,changed,"blocked","Attachment copy is uncertain; no message was sent. Check attachment before proceeding.").await?;
        return Ok(None);
    }
    let mut current = r;
    if state == "pending" {
        current.attachment.as_mut().unwrap().state = "copying".into();
        let Some(claimed) = change(
            s,
            current,
            "queued",
            "Copying managed PNG; no terminal input has been sent.",
        )
        .await?
        else {
            return Ok(None);
        };
        match crate::attachments::transfer(
            s,
            transport,
            &claimed.target,
            &claimed.instance,
            claimed.attachment.as_ref().unwrap(),
            "copy",
        )
        .await
        {
            Ok(v) if v["state"] == "copied" => {
                let mut next = claimed;
                let a = next.attachment.as_mut().unwrap();
                a.state = "copied".into();
                a.copied_at = Some(now());
                let Some(saved) = change(
                    s,
                    next,
                    "queued",
                    "PNG copied; checking the target checksum before input.",
                )
                .await?
                else {
                    return Ok(None);
                };
                current = saved;
            }
            _ => {
                let mut next = claimed;
                let a = next.attachment.as_mut().unwrap();
                a.state = "uncertain".into();
                a.error = Some("Copy could not be confirmed. No automatic transfer retry.".into());
                let _=change(s,next,"blocked","Attachment transfer uncertain; inspect the attachment receipt. No terminal message was sent.").await?;
                return Ok(None);
            }
        }
    }
    match crate::attachments::transfer(
        s,
        transport,
        &current.target,
        &current.instance,
        current.attachment.as_ref().unwrap(),
        "verify",
    )
    .await
    {
        Ok(v) if v["state"] == "verified" => {
            let a = current.attachment.as_mut().unwrap();
            if a.state == "verified" && allow_copy {
                return Ok(Some(current));
            }
            a.state = "verified".into();
            a.verified_at = Some(now());
            a.error = None;
            let phase = if current.status == "blocked" {
                "queued"
            } else {
                current.status.as_str()
            }
            .to_string();
            change(s,current,&phase,"Attachment checksum verified on the original target; awaiting guarded native input.").await
        }
        _ => {
            let mut next = current;
            let a = next.attachment.as_mut().unwrap();
            a.state = "uncertain".into();
            a.error=Some("Target read-back verification failed; no retransmission or terminal input was attempted.".into());
            let _=change(s,next,"blocked","Attachment unavailable or changed; no message was sent. Check attachment explicitly.").await?;
            Ok(None)
        }
    }
}
async fn check_attachment(s: &AppState, r: Record) -> Result<(), ApiError> {
    let _target = target_lock(s, &r).await;
    let current = lookup(s, r.id.clone())
        .await?
        .ok_or_else(|| conflict("Message disappeared"))?;
    if current.revision != r.revision || current.attachment.is_none() {
        return Err(conflict("Attachment receipt changed; refresh first"));
    }
    let machine = s.registry.get(&r.host).await?;
    let _endpoint = machine.file_writes.lock().await;
    if crate::attention::scope(&machine.config, "", "", "").0 != r.endpoint
        || s.registry.get(&r.host).await?.connection_revision != machine.connection_revision
    {
        return Err(conflict("Original machine endpoint changed"));
    }
    attachment_ready(s, current, &machine.transport, false).await?;
    Ok(())
}
async fn cleanup_attachments(s: &AppState) -> Result<(), ApiError> {
    let entries = s.board.with(|c| {
        c.execute(&format!("DELETE FROM export_attachment_pins WHERE id IN (SELECT id FROM agent_outbox WHERE {ATTACHED} AND json_extract(data,'$.attachment.state')='expired')"),[]).map_err(storage)?;
        read_records(c,&format!("SELECT data FROM agent_outbox WHERE {ATTACHED} AND json_extract(data,'$.attachment.state')!='expired' ORDER BY seq"),[])
    }).await?;
    for r in entries
        .into_iter()
        .filter(|r| {
            !unresolved(r)
                && r.attachment.as_ref().is_some_and(|a| {
                    a.state != "expired" && a.expires_at.is_none_or(|t| t <= now())
                })
        })
        .take(32)
    {
        let _target = target_lock(s, &r).await;
        let Some(mut current) = lookup(s, r.id.clone()).await? else {
            continue;
        };
        if unresolved(&current) {
            continue;
        }
        let a = current.attachment.as_mut().unwrap();
        if a.state == "expired" {
            continue;
        }
        if a.expires_at.is_none() {
            a.expires_at = Some(now() + crate::attachments::RETENTION);
            let phase = current.status.clone();
            let note = current.note.clone();
            let _ = change(s, current, &phase, &note).await?;
            continue;
        }
        if a.expires_at.unwrap() > now() {
            continue;
        }
        // Pending means no transfer was ever claimed: only the source pin expires.
        if a.state != "pending" {
            let Ok(machine) = s.registry.get(&current.host).await else {
                continue;
            };
            let Ok(_slot) = s.file_slots.try_acquire() else {
                continue;
            };
            let Ok(_endpoint) = machine.file_writes.try_lock() else {
                continue;
            };
            if crate::attention::scope(&machine.config, "", "", "").0 != current.endpoint
                || s.registry.get(&current.host).await?.connection_revision
                    != machine.connection_revision
            {
                continue;
            }
            if crate::attachments::transfer(
                s,
                &machine.transport,
                &current.target,
                &current.instance,
                a,
                "cleanup",
            )
            .await
            .is_err()
            {
                continue;
            }
        }
        current.attachment.as_mut().unwrap().state = "expired".into();
        let phase = current.status.clone();
        let note = current.note.clone();
        if let Some(saved) = change(s, current, &phase, &note).await? {
            s.board
                .with(move |c| {
                    c.execute("DELETE FROM export_attachment_pins WHERE id=?1", [saved.id])
                        .map_err(storage)?;
                    Ok(())
                })
                .await?;
        }
    }
    Ok(())
}
async fn process(s: &AppState, scope: String, dispatch: bool) -> Result<(), ApiError> {
    let initial = group(s, scope.clone()).await?;
    let Some(first) = initial.iter().find(|r| unresolved(r)) else {
        return Ok(());
    };
    let _lock = target_lock(s, first).await;
    let mut entries = group(s, scope).await?;
    for r in entries.iter_mut().filter(|r| r.status == "submitting") {
        if let Some(updated)=change(s,r.clone(),"uncertain","Submission finished without a durable receipt. Delivery is uncertain; no retry was made.").await?{*r=updated;}
    }
    let Some(first) = entries.iter().find(|r| unresolved(r)).cloned() else {
        return Ok(());
    };
    let machine = match s.registry.get(&first.host).await {
        Ok(m) => m,
        Err(_) => {
            return annotate(
                s,
                &entries,
                "Machine unavailable; queued input is retained and was not sent.",
                false,
            )
            .await;
        }
    };
    if crate::attention::scope(&machine.config, "", "", "").0 != first.endpoint {
        return annotate(s,&entries,"Machine endpoint changed. Original messages are retained; no input was sent to the replacement.",true).await;
    }
    let Ok(_slot) = s.file_slots.try_acquire() else {
        return Ok(());
    };
    let _endpoint = machine.file_writes.lock().await;
    if s.registry.get(&first.host).await?.connection_revision != machine.connection_revision {
        return Ok(());
    }
    if dispatch
        && let Some(head) = entries.iter().find(|r| blocks_dispatch(r)).cloned()
        && head.status == "queued"
        && head
            .attachment
            .as_ref()
            .is_some_and(|a| a.state != "verified")
    {
        let Some(updated) = attachment_ready(s, head, &machine.transport, true).await? else {
            return Ok(());
        };
        if let Some(entry) = entries.iter_mut().find(|r| r.id == updated.id) {
            *entry = updated;
        }
    }
    let mut request = first.target.request();
    request["action"] = json!("outbox_status");
    request["identity"] = json!(first.instance);
    let mut observation = match machine
        .transport
        .agent_request(request)
        .await
        .and_then(|v| agents::result(v).map_err(|e| anyhow::anyhow!("{}:{}", e.0.as_u16(), e.1)))
    {
        Ok(v) => v,
        Err(e) => {
            let replaced = e.to_string().starts_with("409:");
            return annotate(s,&entries,if replaced{"Original agent or pane is no longer available. Review these messages; no replacement was targeted."}else{"Live status unavailable. Queued messages are retained; submitted messages will not be retried."},replaced).await;
        }
    };
    if observation["instance"].as_str() != Some(first.instance.as_str()) {
        return annotate(
            s,
            &entries,
            "Agent process changed. Original messages were not sent to the replacement.",
            true,
        )
        .await;
    }
    let mut log: Option<Log> = serde_json::from_value(observation["log"].clone()).ok();
    confirm_observed(s, &mut entries, &observation).await?;
    if !dispatch {
        return Ok(());
    }
    let Some(mut next) = entries.iter().find(|r| blocks_dispatch(r)).cloned() else {
        return Ok(());
    };
    if next.status != "queued" {
        return Ok(());
    }
    if let Some(expected) = &next.conversation {
        match &log {
            Some(actual) if &actual.conversation != expected => {
                let _=change(s,next,"blocked","Conversation changed in this agent. Review the original message; it was not sent.").await?;
                return Ok(());
            }
            None => {
                let _ = change(
                    s,
                    next,
                    "queued",
                    "Waiting for the original conversation to be process-linked again.",
                )
                .await?;
                return Ok(());
            }
            _ => {}
        }
    }
    let first_native = if let Some(expected) = next.pending_native_session.as_deref() {
        let actual = observation["pending_native_session"]
            .as_str()
            .or_else(|| observation["native_session"].as_str());
        if actual != Some(expected) {
            let _ = change(
                s,
                next,
                "blocked",
                "Original session changed; no first message was sent.",
            )
            .await?;
            return Ok(());
        }
        if log.is_none() && next.pending_native_screen.as_deref() != observation["screen"].as_str()
        {
            let _ = change(
                s,
                next,
                "blocked",
                "Terminal changed after the first-message review; check it before submitting.",
            )
            .await?;
            return Ok(());
        }
        log.is_none() && observation["pending_native_input_available"] == true
    } else {
        false
    };
    let activity = crate::queue::Activity::from_value(
        &observation["activity"],
        observation["context"].as_str().unwrap_or(""),
    );
    let verified = matches!(
        observation["activity"]["source"].as_str(),
        Some("pi_bridge" | "claude_registry" | "claude_events" | "codex_events")
    );
    if (!first_native
        && !(observation["provider"] == "goose"
            && observation["goose_input_available"] == true
            && log.is_some())
        && (!matches!(activity.state, AgentState::Ready | AgentState::Working) || !verified))
        || observation["send_available"] != true
        || !observation["input_guard"].is_string()
    {
        let note = match activity.state {
            AgentState::Ready | AgentState::Working if observation["file_preview"] == true => {
                "Queued in CC. Close the Codex file preview in the terminal with Esc. Your message will stay queued until chat is available."
            }
            AgentState::Working => {
                "Queued in CC; waiting for a verified native input boundary. The agent need not finish its turn."
            }
            AgentState::AwaitingTrust => {
                "Queued in CC; folder trust requires an explicit human decision in Agents."
            }
            AgentState::Approval => {
                "Queued in CC; waiting for the approval or dialog to be resolved."
            }
            _ => {
                "Queued in CC; waiting for verified native input (Ready or Working). Submit now is available after checking the terminal."
            }
        };
        if next.note != note {
            let _ = change(s, next, "queued", note).await?;
        }
        return Ok(());
    }
    if next.attachment.is_some() {
        let Some(updated) = attachment_ready(s, next, &machine.transport, true).await? else {
            return Ok(());
        };
        next = updated;
        // Verification can take a network round trip. Refresh native evidence
        // after it; never paste using the screen/status captured before disk IO.
        let mut request = next.target.request();
        request["action"] = json!("outbox_status");
        request["identity"] = json!(next.instance);
        observation = agents::result(machine.transport.agent_request(request).await?)?;
        log = serde_json::from_value(observation["log"].clone()).ok();
        let activity = crate::queue::Activity::from_value(
            &observation["activity"],
            observation["context"].as_str().unwrap_or(""),
        );
        if observation["instance"].as_str() != Some(next.instance.as_str())
            || log.as_ref().map(|l| &l.conversation) != next.conversation.as_ref()
            || !matches!(activity.state, AgentState::Ready | AgentState::Working)
            || !matches!(
                observation["activity"]["source"].as_str(),
                Some("pi_bridge" | "claude_registry" | "claude_events" | "codex_events")
            )
            || observation["send_available"] != true
            || !observation["input_guard"].is_string()
        {
            return Ok(());
        }
    }
    if next.conversation.is_none() {
        next.conversation = log.as_ref().map(|l| l.conversation.clone());
    }
    next.pending_pi_session = if log.is_none() {
        observation["pending_pi_session"]
            .as_str()
            .map(str::to_owned)
    } else {
        None
    };
    next.native_status_command =
        native_status_command(observation["provider"].as_str().unwrap_or(""), &next.text);
    next.baseline = log;
    let Some(claimed) = change(
        s,
        next,
        "submitting",
        "Submitting once to the original terminal; CLI acceptance is not yet confirmed.",
    )
    .await?
    else {
        return Ok(());
    };
    let mut request = claimed.target.request();
    request["action"] = json!("send");
    request["identity"] = json!(claimed.instance);
    request["screen"] = observation["screen"].clone();
    request["text"] = json!(claimed.text);
    request["require_active"] = json!(true);
    request["input_guard"] = observation["input_guard"].clone();
    request["conversation"] = json!(claimed.conversation);
    request["pending_pi_session"] = json!(claimed.pending_pi_session);
    request["pending_native_session"] = json!(claimed.pending_native_session);
    complete(s, claimed, machine.transport.agent_request(request).await).await
}
async fn complete(
    s: &AppState,
    mut r: Record,
    response: anyhow::Result<Value>,
) -> Result<(), ApiError> {
    if let Ok(v) = &response
        && v["ok"]["deferred"] == true
        && v["ok"]["not_sent"] == true
        && v["ok"]["sent"] == false
    {
        r.baseline = None;
        let _ = change(s, r, "queued", "Native input changed before paste; nothing was sent. Waiting for a fresh input boundary.").await?;
        return Ok(());
    }
    let (phase, note) = match response {
        Ok(v) if v["ok"]["sent"] == true && r.native_status_command => {
            ("cli_submitted", CLI_SUBMITTED_NOTE)
        }
        Ok(v) if v["ok"]["sent"] == true && v["ok"]["submitted_while_working"] == true => (
            "submitted",
            "Submitted to terminal while the agent was working. The native CLI may queue or steer this input; awaiting native conversation confirmation.",
        ),
        Ok(v) if v["ok"]["sent"] == true => (
            "submitted",
            "Submitted to terminal. Waiting for the message to appear in its native conversation.",
        ),
        Ok(v)
            if v["status"] == 400
                && v["error"]
                    == "Pi treats leading ! as shell input. Start with FYI: to send it as chat." =>
        {
            (
                "blocked",
                "Pi treats leading ! as shell input. Start with FYI: to send it as chat. Nothing was pasted.",
            )
        }
        Ok(v) if matches!(v["status"].as_u64(), Some(400 | 409)) => (
            "blocked",
            "The agent or terminal changed before paste. Message retained for review; no automatic retry.",
        ),
        _ => (
            "uncertain",
            "Terminal delivery is uncertain. Message retained; never retried automatically.",
        ),
    };
    if phase == "blocked" {
        r.baseline = None;
    }
    let _ = change(s, r, phase, note).await?;
    Ok(())
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Action {
    action: String,
    revision: u64,
    token: Option<String>,
}
async fn action(
    State(s): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(body): Json<Action>,
) -> Result<Json<Value>, ApiError> {
    let r = lookup(&s, id.clone())
        .await?
        .ok_or_else(|| ApiError(StatusCode::NOT_FOUND, "Outbox message not found".into()))?;
    if r.revision != body.revision {
        return Err(conflict(
            "Message status changed. Refresh the outbox before acting.",
        ));
    }
    match body.action.as_str() {
        "cancel" if matches!(r.status.as_str(), "queued" | "blocked") => {
            if change(
                &s,
                r,
                "cancelled",
                "Cancelled in CC before terminal submission.",
            )
            .await?
            .is_none()
            {
                return Err(conflict(
                    "Message changed before cancellation. Check its current status.",
                ));
            }
        }
        "archive" if r.status != "queued" && r.status != "submitting" => {
            let mut cleared = r;
            cleared.text.clear();
            if change(
                &s,
                cleared,
                "archived",
                "Archived by user; this does not undo or retry terminal input.",
            )
            .await?
            .is_none()
            {
                return Err(conflict(
                    "Message status changed; refresh before archiving.",
                ));
            }
            s.outbox.wake.notify_one();
        }
        "check_attachment"
            if r.attachment.is_some() && matches!(r.status.as_str(), "queued" | "blocked") =>
        {
            check_attachment(&s, r).await?;
        }
        "check" if matches!(r.status.as_str(), "submitted" | "uncertain") => {
            process(&s, r.scope, false).await?;
        }
        "submit" if matches!(r.status.as_str(), "queued" | "blocked") => {
            manual(&s, r, body.token.as_deref().unwrap_or("")).await?;
        }
        _ => {
            return Err(conflict(
                "That action is unavailable for this message state. Uncertain messages cannot be resubmitted.",
            ));
        }
    }
    let current = lookup(&s, id).await?.unwrap();
    Ok(Json(json!({"outbox":public(&current)})))
}
async fn manual(s: &AppState, r: Record, token: &str) -> Result<(), ApiError> {
    let _lock = target_lock(s, &r).await;
    let current = lookup(s, r.id.clone())
        .await?
        .ok_or_else(|| conflict("Message no longer exists"))?;
    if current.revision != r.revision {
        return Err(conflict("Message status changed; review it again"));
    }
    let grant = agents::claim_message(s, &r.host, token).await?;
    if grant.identity != r.instance
        || grant.target.session != r.target.session
        || grant.target.window != r.target.window
        || grant.target.pane != r.target.pane
    {
        return Err(conflict(
            "Original agent target changed; message was not submitted",
        ));
    }
    let machine = s.registry.get(&r.host).await?;
    let _slot = s.file_slots.try_acquire().map_err(|_| {
        ApiError(
            StatusCode::TOO_MANY_REQUESTS,
            "Agent operations busy; no submission was attempted".into(),
        )
    })?;
    let _endpoint = machine.file_writes.lock().await;
    if machine.connection_revision != grant.target.connection_revision
        || crate::attention::scope(&machine.config, "", "", "").0 != r.endpoint
        || s.registry.get(&r.host).await?.connection_revision != machine.connection_revision
    {
        return Err(conflict(
            "Machine endpoint changed; no message was submitted",
        ));
    }
    if let Some(a) = &r.attachment {
        if a.state != "verified" {
            return Err(conflict(
                "Attachment must be verified before submitting. Use Check attachment; no text-only fallback was sent.",
            ));
        }
        crate::attachments::transfer(s, &machine.transport, &r.target, &r.instance, a, "verify")
            .await?;
    }
    let before = group(s, r.scope.clone()).await?;
    if before
        .iter()
        .take_while(|x| x.id != r.id)
        .any(blocks_dispatch)
    {
        return Err(conflict(
            "An earlier message needs delivery confirmation or review before this one can be submitted",
        ));
    }
    let mut request = r.target.request();
    request["action"] = json!("outbox_status");
    request["identity"] = json!(r.instance);
    let observed = agents::result(machine.transport.agent_request(request).await?)?;
    if observed["screen"].as_str() != Some(grant.screen.as_str())
        || observed["send_available"] != true
    {
        return Err(conflict(
            "Terminal changed or is awaiting a decision. Refresh and check it before submitting.",
        ));
    }
    let log: Option<Log> = serde_json::from_value(observed["log"].clone()).ok();
    if r.conversation.is_some() && log.as_ref().map(|l| &l.conversation) != r.conversation.as_ref()
    {
        return Err(conflict(
            "Conversation changed; the original message was not submitted",
        ));
    }
    let mut intent = r;
    if intent.pending_native_session.is_some()
        && intent.pending_native_session != grant.pending_native_session
        && observed["native_session"].as_str() != intent.pending_native_session.as_deref()
    {
        return Err(conflict("Original session changed; no input was sent"));
    }
    if intent.pending_native_session.is_none() {
        intent.pending_native_session = grant.pending_native_session.clone();
    }
    intent.pending_pi_session = if log.is_none() {
        observed["pending_pi_session"].as_str().map(str::to_owned)
    } else {
        None
    };
    intent.native_status_command =
        native_status_command(observed["provider"].as_str().unwrap_or(""), &intent.text);
    intent.baseline = log;
    if intent.conversation.is_none() {
        intent.conversation = intent.baseline.as_ref().map(|l| l.conversation.clone());
    }
    let Some(claimed) = change(
        s,
        intent,
        "submitting",
        "Submitting once by explicit user request; acceptance is unconfirmed.",
    )
    .await?
    else {
        return Err(conflict("Message changed before submission"));
    };
    let mut request = claimed.target.request();
    request["action"] = json!("send");
    request["identity"] = json!(claimed.instance);
    request["screen"] = json!(grant.screen);
    if claimed.baseline.is_none() {
        request["pending_native_session"] = json!(claimed.pending_native_session);
    }
    request["text"] = json!(claimed.text);
    complete(s, claimed, machine.transport.agent_request(request).await).await
}
pub(crate) fn start(s: Arc<AppState>) {
    if s.outbox.started.swap(true, Ordering::SeqCst) {
        return;
    }
    let cleanup_state = s.clone();
    tokio::spawn(async move {
        let mut stop = cleanup_state.shutdown.subscribe();
        loop {
            if *stop.borrow() {
                break;
            }
            let _ = cleanup_attachments(&cleanup_state).await;
            tokio::select! {_=tokio::time::sleep(Duration::from_secs(60))=>{},_=stop.changed()=>{break;}}
        }
    });
    tokio::spawn(async move {
        let mut stop = s.shutdown.subscribe();
        let mut checked: HashMap<String, Instant> = HashMap::new();
        loop {
            if *stop.borrow() {
                break;
            }
            if let Ok(entries) = s.board.with(|c| pending(c)).await {
                let active: HashSet<_> = entries
                    .iter()
                    .filter(|r| unresolved(r) && r.status != "blocked")
                    .map(|r| r.scope.clone())
                    .collect();
                checked.retain(|scope, _| active.contains(scope));
                let due: Vec<_> = active
                    .into_iter()
                    .filter(|scope| {
                        let quick = entries.iter().any(|r| {
                            &r.scope == scope
                                && (r.status == "queued"
                                    || r.status == "submitting"
                                    || now().saturating_sub(r.created_at) < 120000)
                        });
                        checked.get(scope).is_none_or(|at| {
                            at.elapsed() >= Duration::from_secs(if quick { 4 } else { 30 })
                        })
                    })
                    .collect();
                stream::iter(due.into_iter().map(|scope| {
                    checked.insert(scope.clone(), Instant::now());
                    let s = s.clone();
                    async move {
                        let _ = process(&s, scope, true).await;
                    }
                }))
                .buffer_unordered(4)
                .collect::<Vec<_>>()
                .await;
            }
            tokio::select! {_=tokio::time::sleep(Duration::from_secs(2))=>{},_=s.outbox.wake.notified()=>{},_=stop.changed()=>{break;}}
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    fn database() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch("CREATE TABLE agent_outbox(seq INTEGER PRIMARY KEY, id TEXT UNIQUE, scope TEXT, phase TEXT, revision INTEGER, data TEXT);").unwrap();
        init(&c).unwrap();
        c
    }

    fn insert(c: &Connection, r: &Record) {
        c.execute(
            "INSERT INTO agent_outbox(id,scope,phase,revision,data) VALUES (?,?,?,?,?)",
            params![
                r.id,
                r.scope,
                r.status,
                r.revision,
                serde_json::to_string(r).unwrap()
            ],
        )
        .unwrap();
    }

    #[test]
    fn lifetime_history_does_not_consume_delivery_capacity() {
        let mut c = database();
        let tx = c.transaction().unwrap();
        let active = fixture();
        insert(&tx, &active);
        let mut archived = fixture();
        archived.status = "archived".into();
        archived.text.clear();
        insert(&tx, &archived);
        for i in 1..3610 {
            let mut r = archived.clone();
            r.id = format!("archived-{i}");
            insert(&tx, &r);
        }
        for i in 0..485 {
            let mut r = fixture();
            r.id = format!("seen-{i}");
            r.status = "seen".into();
            r.text = "x".repeat(9000);
            r.seen_message = Some(i);
            insert(&tx, &r);
        }
        let next = fixture();
        capacity(&tx, &next).unwrap();
        insert(&tx, &next);
        tx.commit().unwrap();
        assert_eq!(pending(&c).unwrap().len(), 2);
        let rows = visible(&c).unwrap();
        assert_eq!(rows.len(), 102);
        assert_eq!(rows[0].id, active.id);
        assert_eq!(rows[1].id, "seen-385");
        assert_eq!(rows.last().unwrap().id, next.id);
        let proof = stored(&c, &archived.id).unwrap().unwrap();
        duplicate(&proof, "fixture", "message").unwrap();
        assert!(duplicate(&proof, "fixture", "other").is_err());
        assert_eq!(records(&c, Some("scope")).unwrap().len(), 4097);
        assert_eq!(stored(&c, "seen-0").unwrap().unwrap().seen_message, Some(0));
    }

    #[test]
    fn pending_limits_are_transactional_and_count_utf8_bytes() {
        let mut c = database();
        let phases = ["queued", "submitting", "submitted", "blocked", "uncertain"];
        for i in 0..MAX_PENDING {
            let mut r = fixture();
            r.status = phases[i as usize % phases.len()].into();
            capacity(&c, &r).unwrap();
            insert(&c, &r);
        }
        let r = fixture();
        assert!(capacity(&c, &r).unwrap_err().1.contains("256 unresolved"));
        let tx = c.transaction().unwrap();
        tx.execute("UPDATE agent_outbox SET phase='seen',data=json_set(data,'$.status','seen') WHERE seq=1",[]).unwrap();
        capacity(&tx, &r).unwrap();
        tx.rollback().unwrap();
        assert!(capacity(&c, &r).is_err());

        let c = database();
        let mut payload = fixture();
        payload.text = "é".repeat(MAX_PENDING_BYTES as usize / 2 - 1);
        insert(&c, &payload);
        let mut next = fixture();
        next.text = "é".into();
        capacity(&c, &next).unwrap();
        next.text.push('x');
        assert!(capacity(&c, &next).unwrap_err().1.contains("4 MiB"));
    }

    fn fixture() -> Record {
        Record {
            human: false,
            sender: None,
            id: uuid::Uuid::new_v4().to_string(),
            host: "fixture".into(),
            endpoint: "endpoint".into(),
            scope: "scope".into(),
            target: agents::Target {
                session: "$0".into(),
                window: "@0".into(),
                pane: "%0".into(),
                connection_revision: "runtime".into(),
                conversation: Some("conversation".into()),
                before: None,
                known_version: None,
                known_branch: None,
            },
            instance: "process".into(),
            conversation: Some("conversation".into()),
            text: "message".into(),
            digest: digest("message"),
            payload_digest: format!("{:x}", Sha256::digest(b"message")),
            status: "submitted".into(),
            note: String::new(),
            revision: 1,
            created_at: now(),
            updated_at: now(),
            baseline: Some(Log {
                conversation: "conversation".into(),
                device: 1,
                inode: 2,
                size: 100,
            }),
            pending_pi_session: None,
            pending_native_session: None,
            pending_native_screen: None,
            seen_message: None,
            command_message: None,
            native_status_command: false,
            attachment: None,
        }
    }
    #[test]
    fn status_recognition_is_provider_specific_and_exact() {
        for provider in ["codex", "claude"] {
            assert!(native_status_command(provider, " /status\n"));
            for text in [
                "/status details",
                "/status\nhello",
                "/status/file",
                "Please /status",
                "/unknown",
                "/STATUS",
            ] {
                assert!(!native_status_command(provider, text));
            }
        }
        assert!(!native_status_command("pi", "/status"));
        assert!(!native_status_command("", "/status"));
    }
    #[tokio::test]
    async fn status_receipts_settle_transport_only_and_preserve_uncertainty() {
        let state =
            AppState::new(serde_json::from_value(json!({"hosts":[]})).unwrap(), 8080).unwrap();
        let mut rows = Vec::new();
        for phase in ["submitted", "uncertain", "submitting", "queued"] {
            let mut r = fixture();
            r.text = "/status".into();
            r.status = phase.into();
            r.digest = digest(&r.text);
            rows.push(r);
        }
        let stored = rows.clone();
        state.board.with(move |c| {
            for r in stored { c.execute("INSERT INTO agent_outbox(id,scope,phase,revision,data) VALUES(?1,?2,?3,?4,?5)",params![r.id,r.scope,r.status,r.revision,serde_json::to_string(&r).map_err(storage)?]).map_err(storage)?; }
            Ok(())
        }).await.unwrap();
        confirm_observed(&state, &mut rows, &json!({"provider":"codex","users":[]}))
            .await
            .unwrap();
        assert_eq!(rows[0].status, "cli_submitted");
        assert!(rows[0].seen_message.is_none());
        assert!(rows[0].command_message.is_none());
        assert!(!unresolved(&rows[0]));
        assert_eq!(rows[1].status, "uncertain");
        assert_eq!(rows[2].status, "submitting");
        assert_eq!(rows[3].status, "queued");
        let mut r = fixture();
        r.native_status_command = true;
        let stored = r.clone();
        state
            .board
            .with(move |c| {
                c.execute(
                    "INSERT INTO agent_outbox(id,scope,phase,revision,data) VALUES(?1,?2,?3,?4,?5)",
                    params![
                        stored.id,
                        stored.scope,
                        stored.status,
                        stored.revision,
                        serde_json::to_string(&stored).map_err(storage)?
                    ],
                )
                .map_err(storage)?;
                Ok(())
            })
            .await
            .unwrap();
        complete(&state, r.clone(), Ok(json!({"ok":{"sent":true}})))
            .await
            .unwrap();
        let settled = lookup(&state, r.id.clone()).await.unwrap().unwrap();
        assert_eq!(settled.status, "cli_submitted");
        assert!(settled.seen_message.is_none());
        r = fixture();
        r.native_status_command = true;
        let stored = r.clone();
        state
            .board
            .with(move |c| {
                c.execute(
                    "INSERT INTO agent_outbox(id,scope,phase,revision,data) VALUES(?1,?2,?3,?4,?5)",
                    params![
                        stored.id,
                        stored.scope,
                        stored.status,
                        stored.revision,
                        serde_json::to_string(&stored).map_err(storage)?
                    ],
                )
                .map_err(storage)?;
                Ok(())
            })
            .await
            .unwrap();
        complete(
            &state,
            r.clone(),
            Err(anyhow::anyhow!("test transport timeout")),
        )
        .await
        .unwrap();
        assert_eq!(
            lookup(&state, r.id).await.unwrap().unwrap().status,
            "uncertain"
        );
    }
    #[tokio::test]
    async fn pi_command_evidence_settles_only_its_own_receipt_without_chat_seen_or_reuse() {
        let state =
            AppState::new(serde_json::from_value(json!({"hosts":[]})).unwrap(), 8080).unwrap();
        let mut first = fixture();
        first.text = "!12 was merged".into();
        first.digest = digest(&first.text);
        let mut second = first.clone();
        second.id = uuid::Uuid::new_v4().to_string();
        let mut rows = vec![first, second];
        let stored_rows = rows.clone();
        state.board.with(move |c| {
            for r in stored_rows {
                c.execute("INSERT INTO agent_outbox(id,scope,phase,revision,data) VALUES(?1,?2,?3,?4,?5)",params![r.id,r.scope,r.status,r.revision,serde_json::to_string(&r).map_err(storage)?]).map_err(storage)?;
            }
            Ok(())
        }).await.unwrap();
        let mut observation = json!({"log":{"conversation":"conversation","device":1,"inode":2,"size":200},"users":[],"commands":[{"position":110,"digest":digest("!12 was merged")}]});
        confirm_observed(&state, &mut rows, &observation)
            .await
            .unwrap();
        assert_eq!(rows[0].status, "command");
        assert_eq!(rows[0].command_message, Some(110));
        assert_eq!(rows[0].seen_message, None);
        assert_eq!(rows[1].status, "submitted");
        observation["commands"]
            .as_array_mut()
            .unwrap()
            .push(json!({"position":130,"digest":digest("!12 was merged")}));
        confirm_observed(&state, &mut rows, &observation)
            .await
            .unwrap();
        assert_eq!(rows[1].status, "command");
        assert_eq!(rows[1].command_message, Some(130));
        assert_eq!(rows[1].seen_message, None);
    }
    #[tokio::test]
    async fn claude_local_command_receipts_normalize_bang_spacing_without_reuse() {
        let state =
            AppState::new(serde_json::from_value(json!({"hosts":[]})).unwrap(), 8080).unwrap();
        let mut first = fixture();
        first.text = "! pwd".into();
        first.digest = digest(&first.text);
        let mut second = first.clone();
        second.id = uuid::Uuid::new_v4().to_string();
        let mut rows = vec![first, second];
        let stored_rows = rows.clone();
        state.board.with(move |c| {
            for r in stored_rows {
                c.execute("INSERT INTO agent_outbox(id,scope,phase,revision,data) VALUES(?1,?2,?3,?4,?5)",params![r.id,r.scope,r.status,r.revision,serde_json::to_string(&r).map_err(storage)?]).map_err(storage)?;
            }
            Ok(())
        }).await.unwrap();
        let mut observation = json!({"provider":"claude","log":{"conversation":"conversation","device":1,"inode":2,"size":200},"users":[],"commands":[{"position":110,"digest":digest("!pwd")}]});
        confirm_observed(&state, &mut rows, &observation)
            .await
            .unwrap();
        assert_eq!(rows[0].status, "command");
        assert_eq!(rows[0].command_message, Some(110));
        assert_eq!(rows[0].seen_message, None);
        assert!(rows[0].note.contains("Claude executed"));
        assert_eq!(rows[1].status, "submitted");
        observation["commands"]
            .as_array_mut()
            .unwrap()
            .push(json!({"position":130,"digest":digest("!pwd")}));
        confirm_observed(&state, &mut rows, &observation)
            .await
            .unwrap();
        assert_eq!(rows[1].status, "command");
        assert_eq!(rows[1].command_message, Some(130));
        assert_eq!(rows[1].seen_message, None);
    }
    #[test]
    fn first_native_receipt_matches_only_its_original_thread_after_persistence() {
        let mut r = fixture();
        r.baseline = None;
        r.pending_native_session = Some("fresh-thread".into());
        let mut observation = json!({"log":{"conversation":"new-log","device":1,"inode":2,"size":200},"native_session":"other-thread","users":[{"position":50,"digest":r.digest}]});
        assert!(matching_receipt(&r, &observation, &HashSet::new()).is_none());
        observation["native_session"] = json!("fresh-thread");
        assert_eq!(
            matching_receipt(&r, &observation, &HashSet::new()),
            Some(50)
        );
        assert!(
            matching_receipt(
                &r,
                &observation,
                &HashSet::from([("new-log".to_string(), 50)])
            )
            .is_none()
        );
        let mut legacy = serde_json::to_value(&r).unwrap();
        legacy
            .as_object_mut()
            .unwrap()
            .remove("pending_native_session");
        legacy
            .as_object_mut()
            .unwrap()
            .remove("pending_native_screen");
        let old: Record = serde_json::from_value(legacy).unwrap();
        assert!(old.pending_native_session.is_none());
        assert!(matching_receipt(&old, &observation, &HashSet::new()).is_none());
    }
    #[test]
    fn definite_native_submissions_allow_followups_but_uncertainty_and_legacy_do_not() {
        let mut r = fixture();
        r.status = "submitted".into();
        assert!(!blocks_dispatch(&r));
        for phase in ["queued", "submitting", "uncertain", "blocked"] {
            r.status = phase.into();
            assert!(blocks_dispatch(&r));
        }
        r.status = "submitted".into();
        r.baseline = None;
        r.pending_pi_session = None;
        assert!(blocks_dispatch(&r));
        r.pending_pi_session = Some("original-pi-session".into());
        assert!(!blocks_dispatch(&r));
    }
    #[test]
    fn bulk_review_never_cancels_claimed_input_and_binds_action_and_revisions() {
        let states = [
            "queued",
            "blocked",
            "submitting",
            "submitted",
            "seen",
            "uncertain",
            "cancelled",
            "archived",
        ];
        let mut entries = states
            .iter()
            .map(|status| {
                let mut r = fixture();
                r.status = (*status).into();
                r
            })
            .collect::<Vec<_>>();
        let cancel = bulk_snapshot(&entries, "cancel").unwrap();
        let archive = bulk_snapshot(&entries, "archive").unwrap();
        assert_eq!(cancel["count"], 2);
        assert_eq!(archive["count"], 5);
        assert_eq!(archive["uncertain"], 1);
        assert_eq!(archive["submitted"], 1);
        assert_eq!(archive["skipped"], 2);
        assert_ne!(cancel["expected"], archive["expected"]);
        entries[0].status = "submitting".into();
        let claimed = bulk_snapshot(&entries, "cancel").unwrap();
        assert_eq!(claimed["count"], 1);
        assert_ne!(cancel["expected"], claimed["expected"]);
        entries[1].revision += 1;
        assert_ne!(
            claimed["expected"],
            bulk_snapshot(&entries, "cancel").unwrap()["expected"]
        );
        assert!(bulk_snapshot(&entries, "submit").is_err());
    }
    #[test]
    fn confirmation_requires_exact_input_after_submission_in_same_log_and_no_reuse() {
        let r = fixture();
        let observation = json!({"log":{"conversation":"conversation","device":1,"inode":2,"size":200},"users":[{"position":110,"digest":digest("message")} ]});
        assert_eq!(
            matching_receipt(&r, &observation, &HashSet::new()),
            Some(110)
        );
        for (field, value) in [
            ("conversation", json!("other")),
            ("device", json!(3)),
            ("inode", json!(4)),
            ("size", json!(90)),
        ] {
            let mut changed = observation.clone();
            changed["log"][field] = value;
            assert_eq!(matching_receipt(&r, &changed, &HashSet::new()), None);
        }
        let mut old = observation.clone();
        old["users"][0]["position"] = json!(99);
        assert_eq!(matching_receipt(&r, &old, &HashSet::new()), None);
        let mut wrong = observation.clone();
        wrong["users"][0]["digest"] = json!(digest("different"));
        assert_eq!(matching_receipt(&r, &wrong, &HashSet::new()), None);
        assert_eq!(
            matching_receipt(
                &r,
                &observation,
                &HashSet::from([("conversation".into(), 110)])
            ),
            None
        );
        assert_eq!(digest("message\r\n"), digest("message\n"));
    }
    #[test]
    fn pi_first_input_needs_pre_send_session_anchor_and_one_use_position() {
        let mut r = fixture();
        r.baseline = None;
        r.conversation = None;
        let observation = json!({"pi_session":"pi-session","log":{"conversation":"new-log","device":3,"inode":4,"size":200},"users":[{"position":80,"digest":digest("message")}]});
        // Legacy unanchored receipts cannot be guessed from matching text.
        assert_eq!(matching_receipt(&r, &observation, &HashSet::new()), None);
        r.pending_pi_session = Some("pi-session".into());
        assert_eq!(
            matching_receipt(&r, &observation, &HashSet::new()),
            Some(80)
        );
        let mut changed = observation.clone();
        changed["pi_session"] = json!("another-session");
        assert_eq!(matching_receipt(&r, &changed, &HashSet::new()), None);
        changed = observation.clone();
        changed["users"][0]["digest"] = json!(digest("other input"));
        assert_eq!(matching_receipt(&r, &changed, &HashSet::new()), None);
        assert_eq!(
            matching_receipt(&r, &observation, &HashSet::from([("new-log".into(), 80)])),
            None
        );
        let mut legacy = serde_json::to_value(&r).unwrap();
        legacy.as_object_mut().unwrap().remove("pending_pi_session");
        assert!(
            serde_json::from_value::<Record>(legacy)
                .unwrap()
                .pending_pi_session
                .is_none()
        );
    }
    #[test]
    fn restart_recovers_inflight_as_uncertain_and_compare_and_swap_rejects_stale_changes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("board.sqlite3");
        let mut r = fixture();
        r.status = "submitting".into();
        {
            let _board = crate::board::Board::new(Some(path.clone())).unwrap();
            let c = Connection::open(&path).unwrap();
            c.execute(
                "INSERT INTO agent_outbox(id,scope,phase,revision,data) VALUES (?1,?2,?3,?4,?5)",
                params![
                    r.id,
                    r.scope,
                    r.status,
                    r.revision,
                    serde_json::to_string(&r).unwrap()
                ],
            )
            .unwrap();
        }
        let _board = crate::board::Board::new(Some(path.clone())).unwrap();
        let c = Connection::open(path).unwrap();
        let recovered = stored(&c, &r.id).unwrap().unwrap();
        assert_eq!(recovered.status, "uncertain");
        assert_eq!(recovered.text, "message");
        assert_eq!(recovered.revision, 2);
        r.revision = 2;
        r.status = "queued".into();
        assert!(!write(&c, &r, 1).unwrap());
        assert_eq!(stored(&c, &r.id).unwrap().unwrap().status, "uncertain");
        assert!(duplicate(&recovered, "fixture", "message").is_ok());
        assert!(duplicate(&recovered, "other", "message").is_err());
        assert!(duplicate(&recovered, "fixture", "other").is_err());
        assert!(duplicate(&recovered, "fixture", " message ").is_err());
    }
}
