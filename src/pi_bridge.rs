//! Explicit deployment of the bundled native pi status extension.
use crate::{ApiError, AppState};
use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::get,
};
use rusqlite::{OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::sync::Arc;

const SOURCE: &str = include_str!("../integrations/pi/command-center.ts");

pub(crate) fn init(c: &rusqlite::Connection) -> rusqlite::Result<()> {
    c.execute_batch(
        "CREATE TABLE IF NOT EXISTS pi_bridge_installs(id TEXT PRIMARY KEY, data TEXT NOT NULL)",
    )
}
pub(crate) fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/v1/hosts/{host}/pi-bridge", get(status).post(install))
        .route("/api/v1/hosts/{host}/pi-bridge/installs/{id}", get(receipt))
}
fn error(code: StatusCode, message: &str) -> ApiError {
    ApiError(code, message.into())
}
fn db(_: impl std::fmt::Display) -> ApiError {
    error(
        StatusCode::INTERNAL_SERVER_ERROR,
        "Pi bridge receipt storage unavailable",
    )
}
fn hash() -> String {
    format!("{:x}", Sha256::digest(SOURCE.as_bytes()))
}
fn valid_hash(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}
fn view(v: Value, revision: &str) -> Result<Value, ApiError> {
    if let Some(e) = v["error"].as_str() {
        return Err(error(StatusCode::CONFLICT, e));
    }
    let mut v = v
        .get("ok")
        .filter(|v| v.is_object())
        .cloned()
        .ok_or_else(|| error(StatusCode::BAD_GATEWAY, "Invalid pi bridge status"))?;
    let bundle = hash();
    v["state"] = json!(match v["installed_hash"].as_str() {
        Some(old) if old == bundle => "current",
        Some(_) => "outdated",
        None => "missing",
    });
    v["bundle_hash"] = json!(bundle);
    v["connection_revision"] = json!(revision);
    Ok(v)
}
async fn status(
    State(s): State<Arc<AppState>>,
    Path(host): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let _slot = s
        .file_slots
        .try_acquire()
        .map_err(|_| error(StatusCode::TOO_MANY_REQUESTS, "Host operations busy"))?;
    let m = s.registry.get(&host).await?;
    let result = view(
        m.transport
            .pi_bridge_request(json!({"action":"status"}))
            .await?,
        &m.connection_revision,
    )?;
    if s.registry.get(&host).await?.connection_revision != m.connection_revision {
        return Err(error(
            StatusCode::CONFLICT,
            "Machine changed; inspect again",
        ));
    }
    Ok(Json(result))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Install {
    id: String,
    connection_revision: String,
    destination: String,
    expected_hash: Option<String>,
    bundle_hash: String,
}
async fn receipt(
    State(s): State<Arc<AppState>>,
    Path((host, id)): Path<(String, String)>,
) -> Result<Json<Value>, ApiError> {
    Ok(Json(
        s.board
            .with(move |c| {
                let data: Option<String> = c
                    .query_row(
                        "SELECT data FROM pi_bridge_installs WHERE id=?",
                        [id],
                        |r| r.get(0),
                    )
                    .optional()
                    .map_err(db)?;
                let v: Value =
                    serde_json::from_str(&data.ok_or_else(|| {
                        error(StatusCode::NOT_FOUND, "Install receipt not found")
                    })?)
                    .map_err(db)?;
                if v["host"] != host {
                    return Err(error(StatusCode::NOT_FOUND, "Install receipt not found"));
                }
                Ok(v)
            })
            .await?,
    ))
}
async fn install(
    State(s): State<Arc<AppState>>,
    Path(host): Path<String>,
    Json(b): Json<Install>,
) -> Result<Json<Value>, ApiError> {
    let _slot = s
        .file_slots
        .try_acquire()
        .map_err(|_| error(StatusCode::TOO_MANY_REQUESTS, "Host operations busy"))?;
    if !uuid::Uuid::parse_str(&b.id).is_ok_and(|id| id.to_string() == b.id)
        || b.bundle_hash != hash()
        || b.expected_hash.as_deref().is_some_and(|h| !valid_hash(h))
        || !b.destination.starts_with('/')
        || b.destination.len() > 4096
        || b.destination.chars().any(char::is_control)
    {
        return Err(error(
            StatusCode::BAD_REQUEST,
            "Invalid bridge review; inspect again",
        ));
    }
    let m = s.registry.get(&host).await?;
    let _lock = m.file_writes.lock().await;
    if m.connection_revision != b.connection_revision
        || s.registry.get(&host).await?.connection_revision != b.connection_revision
    {
        return Err(error(
            StatusCode::CONFLICT,
            "Machine changed; inspect again",
        ));
    }
    let mut r = json!({"id":b.id,"host":host,"connection_revision":b.connection_revision,"destination":b.destination,"expected_hash":b.expected_hash,"bundle_hash":b.bundle_hash,"phase":"attempted"});
    let record = r.to_string();
    let id = b.id;
    let key = id.clone();
    s.board
        .with(move |c| {
            let inserted = c
                .execute(
                    "INSERT OR IGNORE INTO pi_bridge_installs VALUES(?,?)",
                    params![key, record],
                )
                .map_err(db)?;
            if inserted == 0 {
                return Err(error(
                    StatusCode::CONFLICT,
                    "Install already attempted; read its receipt, do not retry",
                ));
            }
            Ok(())
        })
        .await?;
    let result = m.transport.pi_bridge_request(json!({"action":"install","destination":b.destination,"expected_hash":b.expected_hash,"bundle_hash":b.bundle_hash,"source":SOURCE})).await;
    match result {
        Ok(raw) => match view(raw, &b.connection_revision) {
            Ok(v) if v["installed_hash"] == b.bundle_hash => {
                r["phase"] = json!("verified");
                r["status"] = v;
            }
            Ok(_) => r["phase"] = json!("uncertain"),
            Err(e) => {
                r["phase"] = json!("uncertain");
                r["note"] = json!(e.1);
            }
        },
        Err(_) => r["phase"] = json!("uncertain"),
    }
    let record = r.to_string();
    s.board
        .with(move |c| {
            c.execute(
                "UPDATE pi_bridge_installs SET data=? WHERE id=?",
                params![record, id],
            )
            .map_err(db)?;
            Ok(())
        })
        .await?;
    Ok(Json(r))
}
