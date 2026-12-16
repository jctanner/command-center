//! Explicit, single-file host copies. The only publication permit is sent
//! after the source has exited cleanly and the relay verified every byte.
use crate::{ApiError, AppState, machines::Machine};
use anyhow::{Result as Checked, ensure};
use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::{get, post},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use ed25519_dalek::{Signature, VerifyingKey};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    io::Read,
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    sync::Arc,
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdout},
    sync::{OwnedMutexGuard, Semaphore},
    time::timeout,
};
use uuid::Uuid;

const MAX: u64 = 256 << 20;
fn now() -> i64 {
    chrono::Utc::now().timestamp()
}
fn conflict() -> ApiError {
    ApiError(
        StatusCode::CONFLICT,
        "Transfer ID, confirmation, endpoint or file changed. Inspect the original ID.".into(),
    )
}
fn denied() -> ApiError {
    ApiError(
        StatusCode::FORBIDDEN,
        "No approved transfer route for this request".into(),
    )
}
fn storage(_: impl std::fmt::Display) -> ApiError {
    ApiError(
        StatusCode::INTERNAL_SERVER_ERROR,
        "Transfer receipt unavailable. Inspect the same ID before any action.".into(),
    )
}
fn digest(value: &str) -> String {
    format!("{:x}", Sha256::digest(value.as_bytes()))
}
fn hash(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}
fn valid_path(path: &str) -> bool {
    path.len() <= 4096
        && path
            .strip_prefix('/')
            .or_else(|| path.strip_prefix("~/"))
            .is_some_and(|rest| {
                rest.split('/').all(|x| {
                    !x.is_empty()
                        && !x.starts_with('.')
                        && !x.contains('\\')
                        && !x.contains(char::is_control)
                        && x.trim() == x
                })
            })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Policy {
    routes: BTreeMap<String, Route>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Route {
    source: Root,
    destination: Root,
    #[serde(default)]
    files: BTreeMap<String, Pin>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Root {
    host: String,
    endpoint: String,
    root: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Pin {
    size: u64,
    sha256: String,
}
pub(crate) struct Service {
    keys: BTreeMap<String, VerifyingKey>,
    routes: BTreeMap<String, Route>,
    slots: Arc<Semaphore>,
}
pub(super) fn check_policy(config: &crate::config::Config) -> Checked<()> {
    let service = Service::load(true)?;
    for (name, route) in &service.routes {
        for root in [&route.source, &route.destination] {
            ensure!(
                config.hosts.iter().any(|h| h.id == root.host
                    && crate::attention::scope(h, "", "", "").0 == root.endpoint),
                "Check host and endpoint pin for transfer route {name}"
            );
        }
    }
    println!(
        "Transfer routes {}, trusted browser keys {}",
        service.routes.len(),
        service.keys.len()
    );
    Ok(())
}
impl Service {
    pub(crate) fn load(durable: bool) -> Checked<Self> {
        let mut routes = BTreeMap::new();
        if let Some(path) = std::env::var_os("CC_TRANSFER_POLICY") {
            ensure!(
                std::path::Path::new(&path).is_absolute(),
                "Expected absolute transfer policy path"
            );
            ensure!(durable, "Transfers require persistent CC state");
            let f = std::fs::OpenOptions::new()
                .read(true)
                .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
                .open(path)?;
            let m = f.metadata()?;
            ensure!(
                m.is_file()
                    && m.uid() == unsafe { libc::geteuid() }
                    && m.mode() & 0o077 == 0
                    && m.len() <= 65536,
                "Expected an owner-only transfer policy"
            );
            let mut text = String::new();
            f.take(65537).read_to_string(&mut text)?;
            ensure!(text.len() <= 65536);
            routes = toml::from_str::<Policy>(&text)
                .map_err(|_| anyhow::anyhow!("Invalid transfer policy"))?
                .routes;
            for (name, r) in &routes {
                ensure!(
                    !name.is_empty() && name.len() <= 64 && r.source.host != r.destination.host
                );
                for root in [&r.source, &r.destination] {
                    ensure!(
                        valid_path(&root.root) && hash(&root.endpoint) && !root.host.is_empty()
                    );
                }
                for (file, pin) in &r.files {
                    ensure!(
                        !file.contains('/')
                            && valid_path(&format!("/{file}"))
                            && hash(&pin.sha256)
                            && pin.size <= MAX
                    );
                }
            }
        }
        let mut keys = BTreeMap::new();
        if let Some(pins) = std::env::var_os("CC_TRANSFER_BROWSER_KEYS") {
            for pin in pins
                .into_string()
                .map_err(|_| anyhow::anyhow!("Invalid browser pins"))?
                .split_whitespace()
            {
                let bytes = STANDARD.decode(pin)?;
                let key = VerifyingKey::from_bytes(bytes.as_slice().try_into()?)?;
                ensure!(!key.is_weak() && STANDARD.encode(key.as_bytes()) == pin);
                keys.insert(pin.to_owned(), key);
            }
        }
        Ok(Self {
            keys,
            routes,
            slots: Arc::new(Semaphore::new(2)),
        })
    }
    fn route(&self, w: &Request) -> Result<&Route, ApiError> {
        let r = self.routes.get(&w.route).ok_or_else(denied)?;
        for (side, root) in [(&w.source, &r.source), (&w.destination, &r.destination)] {
            if side.host != root.host
                || !valid_path(&side.path)
                || !side
                    .path
                    .strip_prefix(&root.root)
                    .is_some_and(|v| v.starts_with('/'))
            {
                return Err(denied());
            }
        }
        if !r.files.is_empty() {
            let file = &w.source.path[r.source.root.len() + 1..];
            let pin = r.files.get(file).ok_or_else(denied)?;
            if w.destination.path != format!("{}/{file}", r.destination.root)
                || w.sha256 != pin.sha256
                || w.size != pin.size
            {
                return Err(denied());
            }
        }
        Ok(r)
    }
    fn slot(&self) -> Result<tokio::sync::OwnedSemaphorePermit, ApiError> {
        self.slots.clone().try_acquire_owned().map_err(|_| {
            ApiError(
                StatusCode::TOO_MANY_REQUESTS,
                "Transfer capacity busy".into(),
            )
        })
    }
}

#[derive(Deserialize, Serialize, Clone)]
#[serde(deny_unknown_fields)]
struct Side {
    host: String,
    connection_revision: String,
    path: String,
}
#[derive(Deserialize, Serialize, Clone)]
#[serde(deny_unknown_fields)]
struct Request {
    id: Uuid,
    route: String,
    source: Side,
    destination: Side,
    size: u64,
    sha256: String,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Source {
    parent: [u64; 2],
    version: [u64; 5],
    size: u64,
    sha256: String,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Destination {
    create: Vec<String>,
    parent: [u64; 2],
}
#[derive(Deserialize, Serialize)]
struct Plan {
    nonce: Uuid,
    source_name: String,
    destination_name: String,
    request: Request,
    source: Source,
    destination: Destination,
    created: i64,
    expires: i64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Start {
    action: Choice,
    public_key: String,
    signature: String,
}
#[derive(Deserialize, Serialize, Copy, Clone)]
#[serde(rename_all = "snake_case")]
enum Choice {
    Confirm,
    Decline,
}
struct Receipt {
    plan: Plan,
    phase: String,
    updated: i64,
    signer: String,
    challenge: String,
}
impl Receipt {
    fn view(&self) -> Value {
        json!({
            "challenge":self.challenge, "signer":self.signer,
            "source_name": self.plan.source_name, "destination_name": self.plan.destination_name,
            "create": self.plan.destination.create, "request": self.plan.request,
            "state": self.phase, "created": self.plan.created, "expires": self.plan.expires,
            "updated": self.updated
        })
    }
}
pub(crate) fn init(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS file_transfers(
    id TEXT PRIMARY KEY,phase TEXT NOT NULL,updated INTEGER NOT NULL,grant_hash TEXT NOT NULL,plan TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS transfer_queue ON file_transfers(phase,updated);
    UPDATE file_transfers SET phase='uncertain',updated=unixepoch() WHERE phase='copying';
    UPDATE file_transfers SET phase='expired',updated=unixepoch() WHERE phase='prepared';")
}
fn lookup(c: &Connection, id: Uuid) -> Result<Receipt, ApiError> {
    let id = id.to_string();
    c.execute("UPDATE file_transfers SET phase='expired',updated=?1 WHERE id=?2 AND phase='prepared' AND json_extract(plan,'$.expires')<=?1",params![now(),id]).map_err(storage)?;
    let (phase, updated, signer, plan) = c
        .query_row(
            "SELECT phase,updated,grant_hash,plan FROM file_transfers WHERE id=?",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get::<_, String>(3)?)),
        )
        .optional()
        .map_err(storage)?
        .ok_or_else(|| ApiError(StatusCode::NOT_FOUND, "No transfer receipt".into()))?;
    Ok(Receipt {
        phase,
        updated,
        signer,
        challenge: digest(&plan),
        plan: serde_json::from_str(&plan).map_err(storage)?,
    })
}
pub(crate) fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/v1/transfers/browser-keys", get(browser_keys))
        .route("/api/v1/transfers/pending", get(pending))
        .route("/api/v1/transfers/prepare", post(prepare))
        .route("/api/v1/transfers/{id}/start", post(start))
        .route("/api/v1/transfers/{id}", get(status))
        .layer(axum::extract::DefaultBodyLimit::max(16384))
}
async fn browser_keys(State(s): State<Arc<AppState>>) -> Json<Value> {
    Json(json!(s.transfers.keys.keys().collect::<Vec<_>>()))
}
async fn pending(State(s): State<Arc<AppState>>) -> Result<Json<Value>, ApiError> {
    if s.transfers.routes.is_empty() {
        return Ok(Json(json!([])));
    }
    s.board.with(|db| {
        let mut stmt = db.prepare(
            "SELECT id FROM file_transfers WHERE phase='prepared' AND json_extract(plan,'$.expires')>?
             ORDER BY updated,id LIMIT 64"
        ).map_err(storage)?;
        let ids = stmt.query_map([now()], |row| row.get::<_, String>(0))
            .map_err(storage)?.collect::<rusqlite::Result<Vec<_>>>().map_err(storage)?;
        let mut cards = Vec::new();
        for id in ids {
            let receipt = lookup(db, Uuid::parse_str(&id).map_err(storage)?)?;
            if receipt.phase == "prepared" {cards.push(receipt.view());}
        }
        Ok(Json(Value::Array(cards)))
    }).await
}
async fn status(
    State(s): State<Arc<AppState>>,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    s.board.with(move |c| Ok(Json(lookup(c, id)?.view()))).await
}
struct Pair {
    source: Arc<Machine>,
    destination: Arc<Machine>,
    _guards: [OwnedMutexGuard<()>; 2],
}
async fn pair(s: &AppState, w: &Request, r: &Route) -> Result<Pair, ApiError> {
    let source = s.registry.get(&w.source.host).await?;
    let destination = s.registry.get(&w.destination.host).await?;
    let mut locks = [&source, &destination];
    locks.sort_by_key(|m| &m.config.id);
    let [a, b] = locks;
    let guards = timeout(Duration::from_secs(5), async {
        [
            a.file_writes.clone().lock_owned().await,
            b.file_writes.clone().lock_owned().await,
        ]
    })
    .await
    .map_err(|_| conflict())?;
    for (m, side, root) in [
        (&source, &w.source, &r.source),
        (&destination, &w.destination, &r.destination),
    ] {
        if side.connection_revision != m.connection_revision
            || s.registry.get(&side.host).await?.connection_revision != m.connection_revision
            || crate::attention::scope(&m.config, "", "", "").0 != root.endpoint
        {
            return Err(conflict());
        }
    }
    Ok(Pair {
        source,
        destination,
        _guards: guards,
    })
}

struct Pipe {
    child: Child,
    reader: BufReader<ChildStdout>,
}
impl Pipe {
    async fn open(m: &Machine, req: Value, keep: bool) -> Checked<Self> {
        let mut child = m.transport.transfer_process()?;
        let mut line = serde_json::to_vec(&req)?;
        line.push(b'\n');
        ensure!(line.len() <= 32768);
        child.stdin.as_mut().unwrap().write_all(&line).await?;
        if !keep {
            drop(child.stdin.take());
        }
        let reader = BufReader::new(child.stdout.take().unwrap());
        Ok(Self { child, reader })
    }
    async fn header<T: serde::de::DeserializeOwned>(&mut self) -> Checked<T> {
        let mut line = vec![];
        (&mut self.reader)
            .take(16385)
            .read_until(b'\n', &mut line)
            .await?;
        ensure!(line.len() <= 16384 && line.last() == Some(&b'\n'));
        Ok(serde_json::from_slice(&line)?)
    }
    async fn finish(mut self) -> Checked<()> {
        ensure!(self.reader.read(&mut [0]).await? == 0 && self.child.wait().await?.success());
        Ok(())
    }
}
fn header(op: &str, side: &Side, root: &Root) -> Value {
    json!({"op":op,"root":root.root,"path":side.path,"limit":MAX})
}
async fn probe<T: serde::de::DeserializeOwned>(m: &Machine, v: Value) -> Checked<T> {
    let mut child = Pipe::open(m, v, false).await?;
    let result = child.header().await?;
    child.finish().await?;
    Ok(result)
}
async fn prepare(
    State(s): State<Arc<AppState>>,
    Json(w): Json<Request>,
) -> Result<Json<Value>, ApiError> {
    let r = s.transfers.route(&w)?;
    if w.id.is_nil() || !hash(&w.sha256) || w.size > MAX {
        return Err(ApiError(
            StatusCode::BAD_REQUEST,
            "Invalid UUID, expected size or SHA-256".into(),
        ));
    }
    let _permit = s.transfers.slot()?;
    let id = w.id.to_string();
    let exists = s
        .board
        .with(move |c| {
            c.query_row(
                "SELECT EXISTS(SELECT 1 FROM file_transfers WHERE id=?)",
                [id],
                |r| r.get::<_, bool>(0),
            )
            .map_err(storage)
        })
        .await?;
    if exists {
        return Err(conflict());
    }
    let machines = pair(&s, &w, r).await?;
    let (source, destination) = timeout(Duration::from_secs(90), async {
        tokio::try_join!(
            probe::<Source>(&machines.source, header("source", &w.source, &r.source)),
            probe::<Destination>(&machines.destination, header("destination", &w.destination, &r.destination))
        )
    }).await.ok().and_then(Result::ok).ok_or_else(|| ApiError(
        StatusCode::UNPROCESSABLE_ENTITY,
        "Check source ownership, path and size, destination parent, file absence and host availability".into()
    ))?;
    let directories = w.destination.path.rsplit_once('/').ok_or_else(denied)?.0;
    if destination.create.len() > 32
        || (!destination.create.is_empty()
            && (!directories.ends_with(&format!("/{}", destination.create.join("/")))
                || destination
                    .create
                    .iter()
                    .any(|name| name.is_empty() || name.contains('/'))))
    {
        return Err(conflict());
    }
    if source.sha256 != w.sha256 || source.size != w.size {
        return Err(conflict());
    }
    let created = now();
    // Human approval is a separate capability. Prepare must never mint it.
    let plan = Plan {
        nonce: Uuid::new_v4(),
        source_name: machines.source.config.name.clone(),
        destination_name: machines.destination.config.name.clone(),
        request: w,
        source,
        destination,
        created,
        expires: created + 900,
    };
    s.board
        .with(move |c| {
            let id = plan.request.id;
            let n = c
                .execute(
                    "INSERT OR IGNORE INTO file_transfers VALUES(?,'prepared',?,?,?)",
                    params![
                        id.to_string(),
                        created,
                        "",
                        serde_json::to_string(&plan).map_err(storage)?
                    ],
                )
                .map_err(storage)?;
            if n != 1 {
                return Err(conflict());
            }
            Ok(Json(lookup(c, id)?.view()))
        })
        .await
}

async fn relay(pair: &Pair, r: &Route, plan: &Plan, publishing: &mut bool) -> Checked<()> {
    let w = &plan.request;
    let mut request = header("read", &w.source, &r.source);
    request["expected"] = json!(plan.source);
    let mut src = Pipe::open(&pair.source, request, false).await?;
    ensure!(src.header::<Value>().await? == json!({"ready":true}));
    let mut request = header("write", &w.destination, &r.destination);
    request["create"] = json!(plan.destination.create);
    request["parent"] = json!(plan.destination.parent);
    request["size"] = json!(w.size);
    request["sha256"] = json!(w.sha256);
    let mut dst = Pipe::open(&pair.destination, request, true).await?;
    ensure!(dst.header::<Value>().await? == json!({"ready":true}));
    let mut input = dst.child.stdin.take().unwrap();
    let mut left = w.size;
    let mut hasher = Sha256::new();
    let mut buf = vec![0; 65536];
    while left != 0 {
        let n = left.min(buf.len() as u64) as usize;
        src.reader.read_exact(&mut buf[..n]).await?;
        hasher.update(&buf[..n]);
        input.write_all(&buf[..n]).await?;
        left -= n as u64;
    }
    src.finish().await?;
    ensure!(format!("{:x}", hasher.finalize()) == w.sha256);
    *publishing = true;
    input.write_all(b"!").await?;
    drop(input);
    ensure!(dst.header::<Value>().await? == json!({"size":w.size,"sha256":w.sha256}));
    dst.finish().await
}

async fn start(
    State(s): State<Arc<AppState>>,
    Path(id): Path<Uuid>,
    Json(body): Json<Start>,
) -> Result<Json<Value>, ApiError> {
    let receipt = s.board.with(move |c| lookup(c, id)).await?;
    let key = s.transfers.keys.get(&body.public_key).ok_or_else(denied)?;
    let signature = STANDARD.decode(&body.signature).map_err(|_| denied())?;
    let signature = Signature::from_slice(&signature).map_err(|_| denied())?;
    let p = &receipt.plan;
    let w = &p.request;
    // Fixed order, no ambiguous object ordering or string concatenation. The challenge
    // also commits to the server-only snapshot identities and random per-request nonce.
    let payload = serde_json::to_vec(&json!([
        "cc-file-copy-v1",
        body.action,
        receipt.challenge,
        p.expires,
        w.id,
        w.route,
        p.source_name,
        w.source.host,
        w.source.connection_revision,
        w.source.path,
        p.destination_name,
        w.destination.host,
        w.destination.connection_revision,
        w.destination.path,
        w.size,
        w.sha256,
        p.destination.create
    ]))
    .map_err(storage)?;
    key.verify_strict(&payload, &signature)
        .map_err(|_| denied())?;
    let signer = digest(&body.public_key);
    let expected_plan = serde_json::to_string(&receipt.plan).map_err(storage)?;
    if receipt.phase != "prepared" {
        return Ok(Json(receipt.view()));
    }
    if matches!(body.action, Choice::Decline) {
        return s
            .board
            .with(move |c| {
                c.execute(
                    "UPDATE file_transfers SET phase='declined',updated=?1,grant_hash=?2
                       WHERE id=?3 AND plan=?4 AND phase='prepared' AND json_extract(plan,'$.expires')>?1",
                    params![now(), signer, id.to_string(),expected_plan],
                )
                .map_err(storage)?;
                Ok(Json(lookup(c, id)?.view()))
            })
            .await;
    }
    let r = s.transfers.route(&receipt.plan.request)?;
    let permit = s.transfers.slot()?;
    let machines = pair(&s, &receipt.plan.request, r).await?;
    let plan = receipt.plan;
    // Losing the HTTP client during the SQLite claim must not strand a copying receipt.
    tokio::spawn(async move {
        let (claimed, view) = s
            .board
            .with(move |c| {
                let n = c
                    .execute(
                        "UPDATE file_transfers SET phase='copying',updated=?1,grant_hash=?3
                         WHERE id=?2 AND plan=?4 AND phase='prepared' AND json_extract(plan,'$.expires')>?1",
                        params![now(), id.to_string(), signer,expected_plan],
                    )
                    .map_err(storage)?;
                Ok((n == 1, lookup(c, id)?.view()))
            })
            .await?;
        if claimed {
            tokio::spawn(async move {
                let _permit = permit;
                let mut publishing = false;
                let route = &s.transfers.routes[&plan.request.route];
                let result = timeout(
                    Duration::from_secs(300),
                    relay(&machines, route, &plan, &mut publishing),
                )
                .await;
                let phase = if matches!(result, Ok(Ok(()))) {
                    "verified"
                } else if publishing {
                    "uncertain"
                } else {
                    "not_published"
                };
                let key = id.to_string();
                let saved = s
                    .board
                    .with(move |c| {
                        let n = c.execute(
                    "UPDATE file_transfers SET phase=?,updated=? WHERE id=? AND phase='copying'",
                    params![phase, now(), key],
                ).map_err(storage)?;
                        if n != 1 {
                            return Err(conflict());
                        }
                        Ok(())
                    })
                    .await;
                if saved.is_err() {
                    tracing::warn!("Transfer receipt finalization unavailable; do not retry");
                }
            });
        }
        Ok(Json(view))
    })
    .await
    .map_err(storage)?
}
