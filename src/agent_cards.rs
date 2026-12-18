//! User labels only; edits never rename tmux targets or send agent input.
use crate::{ApiError, AppState};
use axum::{
    Json,
    extract::{Path, Query, State},
    http::StatusCode,
};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::sync::Arc;
#[derive(Clone, Serialize)]
pub(crate) struct Card {
    pub revision: u64,
    pub name: String,
    pub notes: String,
    pub color: String,
    pub pinned: bool,
    pub chat_color: bool,
    pub order_key: String,
}
impl Default for Card {
    fn default() -> Self {
        Self {
            revision: 0,
            name: String::new(),
            notes: String::new(),
            color: String::new(),
            pinned: false,
            chat_color: true,
            order_key: String::new(),
        }
    }
}
fn key(scope: &str, instance: &str) -> String {
    format!("{:x}", Sha256::digest(format!("{scope}/{instance}")))
}
fn storage(_: impl std::fmt::Display) -> ApiError {
    ApiError(
        StatusCode::INTERNAL_SERVER_ERROR,
        "Agent card storage unavailable".into(),
    )
}
fn read(c: &rusqlite::Connection, key: &str) -> Result<Card, ApiError> {
    Ok(c.query_row(
        "SELECT revision,name,notes,color,pinned,chat_color FROM agent_cards WHERE scope=?1",
        [key],
        |r| {
            Ok(Card {
                order_key: key.into(),
                revision: r.get(0)?,
                name: r.get(1)?,
                notes: r.get(2)?,
                color: r.get(3)?,
                pinned: r.get(4)?,
                chat_color: r.get(5)?,
            })
        },
    )
    .optional()
    .map_err(storage)?
    .unwrap_or_else(|| Card {
        order_key: key.into(),
        ..Card::default()
    }))
}
// Persist the reviewed label before tmux IO. A slow start (or lost Start
// response) can then be resolved by the first verified observation.
pub(crate) async fn remember_launch(
    state: &AppState,
    endpoint: String,
    id: String,
    prepared: &serde_json::Value,
) -> Result<(), ApiError> {
    let Some(name) = prepared["card_name"].as_str().map(str::to_owned) else {
        return Ok(());
    };
    let provider = prepared["provider"].as_str().unwrap_or_default().to_owned();
    state
        .board
        .with(move |c| {
            c.execute(
                "INSERT INTO agent_launch_names(id,endpoint,provider,name) VALUES(?,?,?,?)",
                params![id, endpoint, provider, name],
            )
            .map_err(storage)?;
            Ok(())
        })
        .await
}

fn resolve(
    c: &mut rusqlite::Connection,
    endpoint: &str,
    id: &str,
    scope: &str,
    instance: &str,
    provider: &str,
) -> Result<Option<(String, bool)>, ApiError> {
    let row: Option<(String, Option<String>)> = c
        .query_row(
            "SELECT name,card FROM agent_launch_names WHERE id=? AND endpoint=? AND provider=?",
            params![id, endpoint, provider],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(storage)?;
    let Some((name, card)) = row else {
        return Ok(None);
    };
    if scope.is_empty() || instance.len() != 64 || !instance.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Ok(Some((name, false)));
    }
    let k = key(scope, instance);
    if let Some(bound) = card {
        return Ok(Some((name, bound == k)));
    }
    let tx = c.transaction().map_err(storage)?;
    initialize(&tx, scope, instance, &name)?;
    tx.execute(
        "UPDATE agent_launch_names SET card=? WHERE id=?",
        params![k, id],
    )
    .map_err(storage)?;
    tx.commit().map_err(storage)?;
    Ok(Some((name, true)))
}

pub(crate) async fn observe_launch(
    state: &AppState,
    endpoint: &str,
    scope: &str,
    v: &serde_json::Value,
) {
    let (Some(id), Some(instance), Some(provider)) = (
        v["_card_launch"].as_str(),
        v["instance"].as_str(),
        v["provider"].as_str(),
    ) else {
        return;
    };
    let (endpoint, scope, id, instance, provider) = (
        endpoint.to_owned(),
        scope.to_owned(),
        id.to_owned(),
        instance.to_owned(),
        provider.to_owned(),
    );
    if state
        .board
        .with(move |c| resolve(c, &endpoint, &id, &scope, &instance, &provider))
        .await
        .is_err()
    {
        tracing::warn!("Could not initialize launch card metadata");
    }
}

pub(crate) async fn launch_result(state: &AppState, endpoint: String, v: &mut serde_json::Value) {
    let Some(id) = v["launch_id"].as_str().map(str::to_owned) else {
        return;
    };
    let Some(provider) = v["provider"].as_str().map(str::to_owned) else {
        return;
    };
    let scope = match (
        v["session"].as_str(),
        v["window"].as_str(),
        v["pane"].as_str(),
    ) {
        (Some(s), Some(w), Some(p)) if v["found"] == true && v["replacement"] != true => {
            crate::attention::agent_scope(&endpoint, s, w, p)
        }
        _ => String::new(),
    };
    let instance = v["identity"].as_str().unwrap_or_default().to_owned();
    match state
        .board
        .with(move |c| resolve(c, &endpoint, &id, &scope, &instance, &provider))
        .await
    {
        Ok(Some((name, bound))) => {
            v["card_name"] = json!(name);
            v["card_initialized"] = json!(bound);
        }
        Err(_) => tracing::warn!("Check the existing launch for card metadata"),
        _ => {}
    }
}

// Called after original-process verification.
// Existing user edits always take precedence, including an intentionally blank name.
pub(crate) fn initialize(
    c: &rusqlite::Connection,
    scope: &str,
    instance: &str,
    name: &str,
) -> Result<(), ApiError> {
    let key = key(scope, instance);
    if read(c, &key)?.revision != 0 {
        return Ok(());
    }
    let count: i64 = c
        .query_row("SELECT count(*) FROM agent_cards", [], |r| r.get(0))
        .map_err(storage)?;
    if count >= 4096 {
        return Err(ApiError(
            StatusCode::CONFLICT,
            "Agent card metadata limit reached".into(),
        ));
    }
    c.execute(
        "INSERT OR IGNORE INTO agent_cards(scope,revision,name,notes) VALUES(?1,1,?2,'')",
        params![key, name],
    )
    .map_err(storage)?;
    Ok(())
}
// Each association is private metadata. Never use it to target messages or actions.
pub(crate) struct Link {
    conversation: String,
    card: String,
}

fn link(
    endpoint: &str,
    provider: &str,
    scope: &str,
    instance: &str,
    evidence: &serde_json::Value,
) -> Option<Link> {
    let session = evidence["session"].as_str()?;
    let candidate = evidence["candidate_id"].as_str()?;
    if !matches!(provider, "claude" | "pi" | "codex" | "goose")
        || session.is_empty()
        || session.len() > 256
        || session.chars().any(char::is_control)
        || [endpoint, instance, candidate]
            .iter()
            .any(|v| v.len() != 64 || !v.bytes().all(|b| b.is_ascii_hexdigit()))
    {
        return None;
    }
    let conversation = format!(
        "{:x}",
        Sha256::digest(json!([endpoint, provider, session, candidate]).to_string())
    );
    Some(Link {
        conversation,
        card: key(scope, instance),
    })
}
pub(crate) fn verified_link(
    endpoint: &str,
    provider: &str,
    scope: &str,
    status: &serde_json::Value,
) -> Option<Link> {
    let evidence = &status["card_link"];
    if evidence["provider"] != provider {
        return None;
    }
    link(
        endpoint,
        provider,
        scope,
        status["instance"].as_str()?,
        evidence,
    )
}

fn historical_link(run: &serde_json::Value) -> Option<Link> {
    let endpoint = run["endpoint"].as_str()?;
    let result = &run["result"];
    let target = &result["recorded_target"];
    let scope = crate::attention::agent_scope(
        endpoint,
        target["session"].as_str()?,
        target["window"].as_str()?,
        target["pane"].as_str()?,
    );
    let verified = &result["verified_conversation"];
    verified["verified_at"].as_u64()?;
    link(
        endpoint,
        run["provider"].as_str()?,
        &scope,
        result["identity"].as_str()?,
        verified,
    )
}

// Backfill once. Multiple saved sources for the same conversation are ambiguous.
pub(crate) fn init(c: &rusqlite::Connection) -> rusqlite::Result<()> {
    crate::workstreams::init(c)?;
    c.execute_batch("CREATE TABLE IF NOT EXISTS agent_launch_names(id TEXT PRIMARY KEY,endpoint TEXT NOT NULL,provider TEXT NOT NULL,name TEXT NOT NULL,card TEXT);")?;
    if c.table_exists(None, "agent_card_links")? {
        return Ok(());
    }
    let tx = c.unchecked_transaction()?;
    tx.execute_batch(
        "CREATE TABLE agent_card_links(conversation TEXT PRIMARY KEY, scope TEXT UNIQUE);",
    )?;
    {
        let mut stmt=tx.prepare("SELECT run.value FROM tickets t, json_each(t.data,'$.runs') run WHERE NOT EXISTS (SELECT 1 FROM ticket_deletions d WHERE d.id=t.id)")?;
        for row in stmt.query_map([], |r| r.get::<_, String>(0))? {
            let Ok(run) = serde_json::from_str(&row?) else {
                continue;
            };
            if let Some(l) = historical_link(&run) {
                tx.execute("INSERT OR IGNORE INTO agent_card_links(conversation,scope) SELECT ?1,scope FROM agent_cards WHERE scope=?2 ON CONFLICT(conversation) DO UPDATE SET scope=NULL WHERE scope<>excluded.scope",params![l.conversation,l.card])?;
            }
        }
    }
    tx.commit()
}

// Only fresh, complete host scans participate. A saved revision, even a
// deliberately cleared card, always wins over historical preferences.
pub(crate) fn reconcile(c: &mut rusqlite::Connection, links: Vec<Link>) -> Result<(), ApiError> {
    let tx = c.transaction().map_err(storage)?;
    for l in &links {
        if links
            .iter()
            .filter(|other| other.conversation == l.conversation)
            .count()
            != 1
        {
            continue;
        }
        let source: Option<Option<String>> = tx
            .query_row(
                "SELECT scope FROM agent_card_links WHERE conversation=?1",
                [&l.conversation],
                |row| row.get(0),
            )
            .optional()
            .map_err(storage)?;
        if source.as_ref().and_then(|v| v.as_ref()) == Some(&l.card) {
            continue;
        }
        // A process that switched conversations cannot lend the old card to a second one.
        if tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM agent_card_links WHERE scope=?1)",
                [&l.card],
                |r| r.get::<_, bool>(0),
            )
            .map_err(storage)?
        {
            continue;
        }
        if read(&tx, &l.card)?.revision == 0 {
            let Some(Some(old)) = source else { continue };
            if links.iter().any(|other| other.card == old) {
                continue;
            }
            copy_card(&tx, &old, &l.card)?;
        }
        tx.execute("INSERT OR IGNORE INTO agent_card_links(conversation,scope) VALUES(?1,?2) ON CONFLICT(conversation) DO UPDATE SET scope=excluded.scope",params![l.conversation,l.card]).map_err(storage)?;
    }
    tx.commit().map_err(storage)
}
// Only called after an explicit restart's replacement process/session is proven.
pub(crate) fn transfer_restart(
    c: &rusqlite::Connection,
    scope: &str,
    old: &str,
    new: &str,
) -> Result<(), ApiError> {
    copy_card(c, &key(scope, old), &key(scope, new))
}
fn copy_card(c: &rusqlite::Connection, old: &str, new: &str) -> Result<(), ApiError> {
    crate::workstreams::transfer(c, old, new)?;
    let card = read(c, old)?;
    if card.revision == 0 || read(c, new)?.revision != 0 {
        return Ok(());
    }
    let count: u64 = c
        .query_row("SELECT count(*) FROM agent_cards", [], |r| r.get(0))
        .map_err(storage)?;
    if count >= 4096 {
        return Err(ApiError(
            StatusCode::CONFLICT,
            "Agent card metadata limit reached; original settings retained".into(),
        ));
    }
    c.execute("INSERT OR IGNORE INTO agent_cards(scope,revision,name,notes,color,pinned,chat_color) VALUES(?1,1,?2,?3,?4,?5,?6)",params![new,card.name,card.notes,card.color,card.pinned,card.chat_color]).map_err(storage)?;
    crate::agent_layout::transfer(c, old, new)?;
    Ok(())
}

pub(crate) async fn views(
    state: &AppState,
    scopes: Vec<(String, String)>,
) -> Result<Vec<Card>, ApiError> {
    state
        .board
        .with(move |c| {
            scopes
                .into_iter()
                .map(|(scope, instance)| {
                    if instance.is_empty() {
                        Ok(Card::default())
                    } else {
                        read(c, &key(&scope, &instance))
                    }
                })
                .collect()
        })
        .await
}
pub(crate) async fn view(
    state: &AppState,
    scope: String,
    instance: String,
) -> Result<Card, ApiError> {
    Ok(views(state, vec![(scope, instance)])
        .await?
        .pop()
        .unwrap_or_default())
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Target {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    acp: Option<String>,
    session: String,
    window: String,
    pane: String,
    connection_revision: String,
    instance: String,
}
impl Target {
    fn valid(&self) -> bool {
        [
            (&self.session, b'$'),
            (&self.window, b'@'),
            (&self.pane, b'%'),
        ]
        .iter()
        .all(|(s, p)| {
            s.as_bytes().first() == Some(p)
                && s.len() > 1
                && s.len() <= 24
                && s.as_bytes()[1..].iter().all(u8::is_ascii_digit)
        }) && self.instance.len() == 64
            && self.instance.bytes().all(|b| b.is_ascii_hexdigit())
    }
}
async fn verify(state: &AppState, host: &str, t: &Target) -> Result<String, ApiError> {
    if !t.valid() {
        return Err(ApiError(
            StatusCode::BAD_REQUEST,
            "Invalid agent card target".into(),
        ));
    }
    let m = state.registry.get(host).await?;
    if m.connection_revision != t.connection_revision {
        return Err(ApiError(
            StatusCode::CONFLICT,
            "Machine changed; reopen the card editor".into(),
        ));
    }
    let value = if let Some(broker) = &t.acp {
        let value = m
            .transport
            .acp_request(json!({"action":"call","broker":broker}))
            .await?;
        let v = &value["ok"];
        if v["target"]["session"] != t.session
            || v["target"]["window"] != t.window
            || v["target"]["pane"] != t.pane
        {
            return Err(ApiError(StatusCode::CONFLICT, "ACP target changed".into()));
        }
        json!({"ok":{"instance":crate::acp::instance(broker,v["instance"].as_str().unwrap_or(""))}})
    } else {
        m.transport
            .agent_request(
                json!({"action":"status","session":t.session,"window":t.window,"pane":t.pane}),
            )
            .await?
    };
    if value["ok"]["instance"].as_str() != Some(t.instance.as_str())
        || state.registry.get(host).await?.connection_revision != t.connection_revision
    {
        return Err(ApiError(
            StatusCode::CONFLICT,
            "Agent changed or is unavailable. Your card draft was kept; reopen the intended agent"
                .into(),
        ));
    }
    let (endpoint, scope) = crate::attention::scope(&m.config, &t.session, &t.window, &t.pane);
    observe_launch(state, &endpoint, &scope, &value["ok"]).await;
    Ok(key(&scope, &t.instance))
}
pub(crate) async fn get(
    State(s): State<Arc<AppState>>,
    Path(host): Path<String>,
    Query(t): Query<Target>,
) -> Result<Json<Card>, ApiError> {
    let _slot = s.file_slots.try_acquire().map_err(|_| {
        ApiError(
            StatusCode::TOO_MANY_REQUESTS,
            "Agent operations busy".into(),
        )
    })?;
    let scope = verify(&s, &host, &t).await?;
    Ok(Json(s.board.with(move |c| read(c, &scope)).await?))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Change {
    target: Target,
    revision: u64,
    name: String,
    notes: String,
    color: Option<String>,
    pinned: Option<bool>,
    chat_color: Option<bool>,
}
pub(crate) async fn save(
    State(s): State<Arc<AppState>>,
    Path(host): Path<String>,
    Json(mut b): Json<Change>,
) -> Result<Json<Card>, ApiError> {
    b.name = b.name.trim().into();
    if let Some(color) = &mut b.color {
        *color = color.to_ascii_lowercase();
        if !color.is_empty()
            && !(color.len() == 7
                && color.starts_with('#')
                && color.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit))
        {
            return Err(ApiError(
                StatusCode::BAD_REQUEST,
                "Choose a six-digit hex color, or empty for the default".into(),
            ));
        }
    }

    if b.name.len() > 240
        || b.name.chars().any(char::is_control)
        || b.notes.len() > 8000
        || b.notes.contains('\0')
    {
        return Err(ApiError(
            StatusCode::BAD_REQUEST,
            "Use a name up to 240 bytes and notes up to 8,000 bytes".into(),
        ));
    }
    let _slot = s.file_slots.try_acquire().map_err(|_| {
        ApiError(
            StatusCode::TOO_MANY_REQUESTS,
            "Agent operations busy".into(),
        )
    })?;
    let m = s.registry.get(&host).await?;
    let _endpoint = m.file_writes.lock().await;
    let scope = verify(&s, &host, &b.target).await?;
    let card=s.board.with(move|c|{
        let tx=c.transaction().map_err(storage)?;
        let old=read(&tx,&scope)?;
        if old.revision!=b.revision {
            return Err(ApiError(StatusCode::CONFLICT,"This card was edited in another client. Your draft was kept; reload the saved card before retrying".into()));
        }
        if old.revision==0 {
            let count:i64=tx.query_row("SELECT count(*) FROM agent_cards",[],|r|r.get(0)).map_err(storage)?;
            if count>=4096 {return Err(ApiError(StatusCode::CONFLICT,"Agent card metadata limit reached".into()));}
        }
        let card=Card{order_key:scope.clone(),revision:old.revision+1,name:b.name,notes:b.notes,color:b.color.unwrap_or(old.color),pinned:b.pinned.unwrap_or(old.pinned),chat_color:b.chat_color.unwrap_or(old.chat_color)};
        if card.pinned&&!old.pinned{crate::agent_layout::pin(&tx,&scope)?;}
        tx.execute("INSERT INTO agent_cards(scope,revision,name,notes,color,pinned,chat_color) VALUES(?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(scope) DO UPDATE SET revision=excluded.revision,name=excluded.name,notes=excluded.notes,color=excluded.color,pinned=excluded.pinned,chat_color=excluded.chat_color",params![scope,card.revision,card.name,card.notes,card.color,card.pinned,card.chat_color]).map_err(storage)?;
        tx.commit().map_err(storage)?;
        Ok(card)
    }).await?;
    Ok(Json(card))
}

#[cfg(test)]
mod restart_tests {
    use super::*;
    #[test]
    fn pending_label_survives_reopen_and_binds_once() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("cards.db");
        let c = rusqlite::Connection::open(&path).unwrap();
        c.execute_batch("CREATE TABLE agent_card_links(conversation TEXT PRIMARY KEY,scope TEXT UNIQUE);CREATE TABLE agent_cards(scope TEXT PRIMARY KEY,revision INTEGER,name TEXT,notes TEXT,color TEXT DEFAULT '',pinned INTEGER DEFAULT 0,chat_color INTEGER DEFAULT 1);").unwrap();
        init(&c).unwrap();
        c.execute(
            "INSERT INTO agent_launch_names VALUES('launch','endpoint','pi','Requested',NULL)",
            [],
        )
        .unwrap();
        drop(c);
        let mut c = rusqlite::Connection::open(path).unwrap();
        init(&c).unwrap();
        let first = "a".repeat(64);
        let other = "b".repeat(64);
        for (endpoint, provider) in [("wrong", "pi"), ("endpoint", "codex")] {
            assert!(
                resolve(&mut c, endpoint, "launch", "pane", &other, provider)
                    .unwrap()
                    .is_none()
            );
        }
        assert!(
            !resolve(&mut c, "endpoint", "launch", "pane", "", "pi")
                .unwrap()
                .unwrap()
                .1
        );
        assert!(
            resolve(&mut c, "endpoint", "launch", "pane", &first, "pi")
                .unwrap()
                .unwrap()
                .1
        );
        assert_eq!(read(&c, &key("pane", &first)).unwrap().name, "Requested");
        for (scope, instance) in [("pane", &other), ("other", &first)] {
            assert!(
                !resolve(&mut c, "endpoint", "launch", scope, instance, "pi")
                    .unwrap()
                    .unwrap()
                    .1
            );
            assert_eq!(read(&c, &key(scope, instance)).unwrap().revision, 0);
        }
    }

    #[test]
    fn recover_verified_ticket_card_once_across_panes() {
        let mut c = rusqlite::Connection::open_in_memory().unwrap();
        c.execute_batch("CREATE TABLE tickets(id TEXT,data TEXT); CREATE TABLE ticket_deletions(id TEXT); CREATE TABLE agent_cards(scope TEXT PRIMARY KEY, revision INTEGER,name TEXT,notes TEXT,color TEXT,pinned INTEGER,chat_color INTEGER);").unwrap();
        crate::agent_layout::init(&c).unwrap();
        let endpoint = "e".repeat(64);
        let verified = json!({"session":"native","candidate_id":"c".repeat(64),"verified_at":1});
        let run = json!({"endpoint":endpoint,"provider":"codex","result":{"recorded_target":{"session":"$6","window":"@6","pane":"%6"},"identity":"a".repeat(64),"verified_conversation":verified}});
        let old = key(
            &crate::attention::agent_scope(&endpoint, "$6", "@6", "%6"),
            &"a".repeat(64),
        );
        c.execute(
            "INSERT INTO tickets VALUES('t',?1)",
            [json!({"runs":[run]}).to_string()],
        )
        .unwrap();
        c.execute(
            "INSERT INTO agent_cards VALUES(?1,5,'My agent','Notes','#46acec',1,0)",
            [&old],
        )
        .unwrap();
        crate::agent_layout::pin(&c, &old).unwrap();
        init(&c).unwrap();
        let status = json!({"instance":"b".repeat(64),"card_link":{"provider":"codex","session":"native","candidate_id":"c".repeat(64)}});
        let current = || verified_link(&endpoint, "codex", "new", &status).unwrap();
        let new = current().card;
        assert!(
            verified_link(
                &endpoint,
                "codex",
                "new",
                &json!({"instance":"b".repeat(64)})
            )
            .is_none()
        );
        assert!(verified_link(&endpoint, "pi", "new", &status).is_none());
        let mut different = status.clone();
        different["card_link"]["candidate_id"] = json!("d".repeat(64));
        reconcile(
            &mut c,
            vec![verified_link(&endpoint, "codex", "new", &different).unwrap()],
        )
        .unwrap();
        reconcile(
            &mut c,
            vec![verified_link(&"f".repeat(64), "codex", "new", &status).unwrap()],
        )
        .unwrap();
        reconcile(
            &mut c,
            vec![
                current(),
                verified_link(&endpoint, "codex", "other", &status).unwrap(),
            ],
        )
        .unwrap();
        assert_eq!(read(&c, &new).unwrap().revision, 0);
        reconcile(&mut c, vec![current()]).unwrap();
        let copy = read(&c, &new).unwrap();
        assert_eq!(
            (
                copy.name.as_str(),
                copy.notes.as_str(),
                copy.color.as_str(),
                copy.pinned,
                copy.chat_color
            ),
            ("My agent", "Notes", "#46acec", true, false)
        );
        assert_eq!(
            crate::agent_layout::read(&c).unwrap().order,
            vec![new.clone(), old]
        );
        c.execute(
            "UPDATE agent_cards SET name='',revision=2 WHERE scope=?1",
            [&new],
        )
        .unwrap();
        init(&c).unwrap();
        reconcile(&mut c, vec![current()]).unwrap();
        assert_eq!(read(&c, &new).unwrap().name, "");
        let later = verified_link(&endpoint, "codex", "later", &status).unwrap();
        let later_key = later.card.clone();
        reconcile(&mut c, vec![later]).unwrap();
        assert_eq!(read(&c, &later_key).unwrap().name, "");
    }
    #[test]
    fn restart_handoff_copies_preferences_once_and_keeps_subsequent_edits() {
        let c = rusqlite::Connection::open_in_memory().unwrap();
        c.execute_batch("CREATE TABLE agent_cards(scope TEXT PRIMARY KEY, revision INTEGER NOT NULL,name TEXT NOT NULL,notes TEXT NOT NULL,color TEXT NOT NULL,pinned INTEGER NOT NULL,chat_color INTEGER NOT NULL);").unwrap();
        crate::agent_layout::init(&c).unwrap();
        crate::workstreams::init(&c).unwrap();
        c.execute(
            "INSERT INTO agent_cards VALUES(?1,7,'Named','Notes','#46acec',1,0)",
            [key("scope", "old")],
        )
        .unwrap();
        transfer_restart(&c, "scope", "old", "new").unwrap();
        let copied = read(&c, &key("scope", "new")).unwrap();
        assert!(!copied.chat_color);
        assert_eq!(
            (
                copied.name.as_str(),
                copied.notes.as_str(),
                copied.color.as_str(),
                copied.pinned
            ),
            ("Named", "Notes", "#46acec", true)
        );
        c.execute(
            "UPDATE agent_cards SET revision=2,name='Later edit' WHERE scope=?1",
            [key("scope", "new")],
        )
        .unwrap();
        transfer_restart(&c, "scope", "old", "new").unwrap();
        assert_eq!(read(&c, &key("scope", "new")).unwrap().name, "Later edit");
        transfer_restart(&c, "scope", "missing", "unrelated").unwrap();
        assert_eq!(read(&c, &key("scope", "unrelated")).unwrap().revision, 0);
    }
}
