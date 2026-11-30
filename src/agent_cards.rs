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
// Called in the ticket receipt transaction after original-process verification.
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
// Only called after an explicit restart's replacement process/session is proven.
pub(crate) fn transfer_restart(
    c: &rusqlite::Connection,
    scope: &str,
    old: &str,
    new: &str,
) -> Result<(), ApiError> {
    let card = read(c, &key(scope, old))?;
    if card.revision == 0 || read(c, &key(scope, new))?.revision != 0 {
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
    c.execute("INSERT OR IGNORE INTO agent_cards(scope,revision,name,notes,color,pinned,chat_color) VALUES(?1,1,?2,?3,?4,?5,?6)",params![key(scope,new),card.name,card.notes,card.color,card.pinned,card.chat_color]).map_err(storage)?;
    crate::agent_layout::transfer(c, &key(scope, old), &key(scope, new))?;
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
    Ok(key(
        &crate::attention::scope(&m.config, &t.session, &t.window, &t.pane).1,
        &t.instance,
    ))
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
    fn restart_handoff_copies_preferences_once_and_keeps_subsequent_edits() {
        let c = rusqlite::Connection::open_in_memory().unwrap();
        c.execute_batch("CREATE TABLE agent_cards(scope TEXT PRIMARY KEY, revision INTEGER NOT NULL,name TEXT NOT NULL,notes TEXT NOT NULL,color TEXT NOT NULL,pinned INTEGER NOT NULL,chat_color INTEGER NOT NULL);").unwrap();
        crate::agent_layout::init(&c).unwrap();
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
