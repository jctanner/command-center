//! Named operations only. Definitions never contain credentials, scripts or network destinations.
use super::*;
use axum::extract::State;
const YAML: &str = include_str!("../../workflows/observatory-collect/watch.yaml");
const PROGRAM: &str = include_str!("../../workflows/observatory-collect/collector.py");
#[path = "jobs_pi.rs"]
mod pi;
const OP: &str = "observatory-collect.v1";
#[path = "jobs_runner.rs"]
mod runner;
pub(crate) use runner::{recover, worker};
pub(crate) fn init(c: &Connection) -> rusqlite::Result<()> {
    c.execute_batch("CREATE TABLE IF NOT EXISTS managed_jobs(id TEXT PRIMARY KEY,data TEXT NOT NULL,incident TEXT);
 CREATE TABLE IF NOT EXISTS job_actions(operation TEXT PRIMARY KEY, job TEXT NOT NULL, fingerprint TEXT NOT NULL, receipt TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS job_audit ON job_actions(job);
 CREATE TABLE IF NOT EXISTS job_approval(job TEXT PRIMARY KEY,decision TEXT UNIQUE,revision INTEGER,hash TEXT,expires INTEGER);")
}
pub(crate) fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/v1/jobs", get(index).post(write))
        .route("/api/v1/jobs/preview", post(preview_job))
        .route("/api/v1/jobs/operations/{op}", get(receipt))
        .route("/api/v1/jobs/{id}", get(one).post(edit_paused))
        .route("/api/v1/jobs/{id}/runs", get(runs))
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
struct Catalog {
    host: String,
    endpoint: String,
    binary: PathBuf,
    sha256: String,
    lifecycle_verified: bool,
    #[serde(skip)]
    pi_local: Option<bool>,
    #[serde(skip)]
    harness: bool,
}
fn hash(s: impl AsRef<[u8]>) -> String {
    format!("{:x}", Sha256::digest(s))
}
fn read_catalog(path: PathBuf) -> Checked<Catalog> {
    let f = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)?;
    let m = f.metadata()?;
    ensure!(
        m.is_file()
            && m.uid() == unsafe { libc::geteuid() }
            && m.mode() & 0o077 == 0
            && m.len() < 4096
    );
    let p: Catalog = serde_json::from_reader(f.take(4096))?;
    ensure!(
        p.binary.is_absolute()
            && [p.endpoint.as_str(), p.sha256.as_str()]
                .iter()
                .all(|x| x.len() == 64 && x.bytes().all(|b| b.is_ascii_hexdigit()))
    );
    Ok(p)
}
async fn catalog(s: &AppState) -> Option<Catalog> {
    let path = std::env::var_os("CC_JOBS_POLICY")?;
    let p = tokio::task::spawn_blocking(move || read_catalog(path.into()))
        .await
        .ok()?
        .ok()?;
    let h = s.registry.get(&p.host).await.ok()?.config.clone();
    (h.ssh.is_some() && crate::attention::scope(&h, "", "", "").0 == p.endpoint).then_some(p)
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
struct Parameters {
    #[serde(skip_serializing_if = "Option::is_none")]
    poll_seconds: Option<u16>,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
struct Definition {
    name: String,
    operation: String,
    machine: String,
    timing: Timing,
    singleton: bool,
    parameters: Parameters,
}
#[derive(Serialize, Deserialize, Clone)]
struct Job {
    definition: Definition,
    sha256: String,
}
impl Definition {
    fn bind(&self, p: &Catalog) -> Result<Job, ApiError> {
        let Timing::Cron { expression, .. } = &self.timing else {
            return Err(bad("Use a five-field cron"));
        };
        let pi = p.pi_local.is_some();
        if self.operation
            != if p.harness {
                pi::HARNESS
            } else if pi {
                pi::OP
            } else {
                OP
            }
            || self.machine != p.host
            || !self.singleton
            || self.name.trim().is_empty()
            || self.name.len() > 80
            || !self
                .name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b" ._-".contains(&b))
            || match self.parameters.poll_seconds {
                Some(n) => pi || !(20..=1800).contains(&n),
                None => !pi,
            }
            || !expression
                .split_whitespace()
                .next()
                .is_some_and(|m| m.parse::<u8>().is_ok_and(|v| v < 60))
        {
            return Err(bad(
                "Check label, machine, operation, singleton, numeric minute and operation parameters",
            ));
        }
        let (yaml, program) = sources(p);
        let sha256 =
            hash(json!([self, p, REV.trim(), hash(yaml), hash(program), hash(LOOKUP)]).to_string());
        Ok(Job {
            definition: self.clone(),
            sha256,
        })
    }
}
fn sources(p: &Catalog) -> (&'static str, &'static str) {
    if p.harness {
        return (pi::harness_yaml(p.pi_local == Some(true)), &pi::UPDATE);
    }
    match p.pi_local {
        Some(local) => (pi::yaml(local), pi::PROGRAM),
        None => (YAML, PROGRAM),
    }
}
async fn for_definition(s: &AppState, d: &Definition) -> Option<Catalog> {
    if matches!(d.operation.as_str(), pi::OP | pi::HARNESS) {
        pi::catalog(s, &d.machine).await
    } else {
        catalog(s).await
    }
}
async fn saved_policy(s: &AppState, id: Uuid) -> Option<Catalog> {
    let j = s
        .board
        .with(move |c| get_job(c, &id.to_string()))
        .await
        .ok()?;
    for_definition(s, &j.definition).await
}
async fn preview_job(
    State(s): State<Arc<AppState>>,
    Json(d): Json<Definition>,
) -> Result<Json<Value>, ApiError> {
    let p = for_definition(&s, &d).await.ok_or_else(unavailable)?;
    let effects = if p.harness {
        pi::UPDATE_EFFECTS
    } else if p.pi_local.is_some() {
        pi::EFFECTS
    } else {
        "Check health and collector status over SSH, trigger once if idle and poll the exact run. Exceptions wake the coordinator."
    };
    let job = d.bind(&p)?;
    Ok(Json(
        json!({"job":job,"next_runs":dates(&d.timing,now())?,"registration_allowed":p.lifecycle_verified,"effects":effects,"markov_revision":REV.trim(),"secret_references":[]}),
    ))
}
fn unavailable() -> ApiError {
    conflict("Reviewed job policy or operation unavailable")
}
fn get_job(c: &Connection, id: &str) -> Result<Job, ApiError> {
    let data = c
        .query_row("SELECT data FROM managed_jobs WHERE id=?", [id], |r| {
            r.get(0)
        })
        .optional()
        .map_err(db)?
        .ok_or_else(|| ApiError(StatusCode::NOT_FOUND, "Managed job not found".into()))?;
    decode(data)
}
fn detail(c: &Connection, id: &str) -> Result<Value, ApiError> {
    let j = get_job(c, id)?;
    let cfg = read_schedule(c, id)?;
    let next: Option<i64> = c
        .query_row("SELECT next_at FROM schedules WHERE id=?", [id], |r| {
            r.get(0)
        })
        .map_err(db)?;
    Ok(json!({"id":id,"revision":cfg.revision,"enabled":cfg.fields.enabled,"next_at":next,"job":j}))
}
async fn index(State(s): State<Arc<AppState>>) -> Result<Json<Value>, ApiError> {
    let available=catalog(&s).await.map(|p|json!({"operation":OP,"machine":p.host,"registration_allowed":p.lifecycle_verified,"parameters":{"poll_seconds":[20,1800]} }));
    s.board
        .with(move |c| {
            let mut stmt = c
                .prepare("SELECT id FROM managed_jobs ORDER BY id")
                .map_err(db)?;
            let rows = stmt
                .query_map([], |r| r.get::<_, String>(0))
                .map_err(db)?
                .map(|id| detail(c, &id.map_err(db)?))
                .collect::<Result<Vec<_>, _>>()?;
            Ok(Json(json!({"catalog":available,"jobs":rows})))
        })
        .await
}
async fn one(
    State(s): State<Arc<AppState>>,
    Path(id): Path<Uuid>,
    headers: axum::http::HeaderMap,
) -> Result<Json<Value>, ApiError> {
    let inspect = headers.get("x-cc-workflow-view").is_some_and(|h| h == "1");
    let policy = if inspect {
        saved_policy(&s, id).await
    } else {
        None
    };
    s.board
        .with(move |c| {
            let mut v = detail(c, &id.to_string())?;
            let history: Vec<Value> = read_rows(
                c,
                "SELECT receipt FROM job_actions WHERE job=? ORDER BY rowid DESC LIMIT 50",
                [id.to_string()],
            )?;
            v["audit"] = json!(history);
            if inspect {
                let job = get_job(c, &id.to_string())?;
                let matches = policy
                    .as_ref()
                    .and_then(|p| job.definition.bind(p).ok())
                    .is_some_and(|j| j.sha256 == job.sha256);
                let files=if job.definition.operation==pi::HARNESS {
                    json!({"watch.yaml":pi::harness_yaml(policy.as_ref().is_some_and(|p|p.pi_local==Some(true))),"update.py":pi::UPDATE.as_str()})
                }else if job.definition.operation==pi::OP {
                    json!({"watch.yaml":pi::yaml(policy.as_ref().is_some_and(|p|p.pi_local==Some(true))),"ensure_pi_node.py":pi::PROGRAM})
                }else{json!({"watch.yaml":YAML,"collector.py":PROGRAM})};
                v["workflow"] = json!({"matches":matches,"markov_revision":REV.trim(),
                    "files":files});
            }
            Ok(Json(v))
        })
        .await
}
async fn runs(
    State(s): State<Arc<AppState>>,
    Path(id): Path<Uuid>,
) -> Result<Json<Vec<Run>>, ApiError> {
    s.board.with(move |c| get_job(c, &id.to_string())).await?;
    history(
        State(s),
        Path(id.to_string()),
        Query(RunQuery { launch_id: None }),
    )
    .await
}
fn lookup(c: &Connection, id: Uuid) -> Result<Option<(String, Value)>, ApiError> {
    c.query_row(
        "SELECT fingerprint,receipt FROM job_actions WHERE operation=?",
        [id.to_string()],
        |r| Ok((r.get(0)?, r.get::<_, String>(1)?)),
    )
    .optional()
    .map_err(db)?
    .map(|(k, v)| Ok((k, decode(v)?)))
    .transpose()
}
async fn receipt(
    State(s): State<Arc<AppState>>,
    Path(op): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    s.board
        .with(move |c| {
            lookup(c, op)?
                .map(|(_, v)| Json(v))
                .ok_or_else(|| ApiError(StatusCode::NOT_FOUND, "No recorded operation".into()))
        })
        .await
}
#[derive(Serialize, Deserialize, PartialEq, Copy, Clone)]
#[serde(rename_all = "snake_case")]
enum Change {
    Create,
    Update,
    Pause,
    RequestEnable,
    Enable,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Mutation {
    action: Change,
    operation_id: Uuid,
    id: Uuid,
    revision: i64,
    instance: String,
    definition: Option<Definition>,
    sha256: Option<String>,
    decision: Option<Uuid>,
}
// Browser edits have a narrower scope than coordinator mutations. No
// client-supplied action, actor, approval, enable flag or executable fields.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PausedEdit {
    operation_id: Uuid,
    revision: i64,
    definition: Definition,
    sha256: String,
}
async fn edit_paused(
    State(s): State<Arc<AppState>>,
    Path(id): Path<Uuid>,
    Json(edit): Json<PausedEdit>,
) -> Result<Json<Value>, ApiError> {
    guard_fallback(&s, &id.to_string())?;
    let policy = for_definition(&s, &edit.definition).await;
    let m = Mutation {
        operation_id: edit.operation_id,
        action: Change::Update,
        id,
        revision: edit.revision,
        definition: Some(edit.definition),
        sha256: Some(edit.sha256),
        instance: "human-ui".into(),
        decision: None,
    };
    s.board
        .with(move |c| {
            let tx = c.transaction().map_err(db)?;
            let receipt = apply_paused(&tx, &m, policy.as_ref())?;
            tx.commit().map_err(db)?;
            Ok(Json(receipt))
        })
        .await
}

fn apply_paused(
    tx: &Connection,
    m: &Mutation,
    policy: Option<&Catalog>,
) -> Result<Value, ApiError> {
    if m.action != Change::Update
        || (lookup(tx, m.operation_id)?.is_none()
            && detail(tx, &m.id.to_string())?["enabled"] != false)
    {
        return Err(conflict("Only paused jobs can be edited here"));
    }
    apply(
        tx,
        m,
        policy,
        json!({"name":"human","source":"schedules"}),
        now(),
    )
}

async fn write(
    State(s): State<Arc<AppState>>,
    Json(m): Json<Mutation>,
) -> Result<Json<Value>, ApiError> {
    guard_fallback(&s, &m.id.to_string())?;
    if s.shadow.as_ref().is_some_and(|p| p.id == m.id) {
        return Err(conflict("Reserved operator schedule"));
    }
    let keys = crate::wakes::linked_coordinators(s.clone()).await;
    let p = match &m.definition {
        Some(d) => for_definition(&s, d).await,
        None => saved_policy(&s, m.id).await,
    };
    s.board
        .with(move |c| {
            let tx = c.transaction().map_err(db)?;
            let owner = json!(crate::wakes::policy(&tx)?)["owner"].clone();
            if !keys.iter().any(|k| owner["key"] == *k) || owner["instance"] != m.instance {
                return Err(conflict("Coordinator is no longer linked"));
            }
            let result = apply(
                &tx,
                &m,
                p.as_ref(),
                json!({"name":owner["name"],"host":owner["host"],"instance":m.instance}),
                now(),
            )?;
            tx.commit().map_err(db)?;
            Ok(Json(result))
        })
        .await
}

fn apply(
    tx: &Connection,
    m: &Mutation,
    policy: Option<&Catalog>,
    actor: Value,
    at: i64,
) -> Result<Value, ApiError> {
    let fingerprint = hash(checked(m)?);
    if let Some((key, v)) = lookup(tx, m.operation_id)? {
        return if key == fingerprint {
            Ok(v)
        } else {
            Err(conflict("Operation UUID reused"))
        };
    }
    let id = m.id.to_string();
    let edit = matches!(m.action, Change::Create | Change::Update);
    if edit != m.definition.is_some()
        || (m.action == Change::Enable) != m.decision.is_some()
        || (m.action != Change::Pause) != m.sha256.is_some()
        || m.id.is_nil()
        || m.operation_id.is_nil()
    {
        return Err(bad("Invalid fields for this job action"));
    }
    let before = if m.action == Change::Create {
        if m.revision != 0
            || tx
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM schedules WHERE id=?)",
                    [&id],
                    |r| r.get::<_, bool>(0),
                )
                .map_err(db)?
        {
            return Err(conflict("Schedule already exists or invalid revision"));
        }
        None
    } else {
        let old = detail(tx, &id)?;
        if old["revision"] != m.revision {
            return Err(conflict("Stale job revision"));
        }
        if let Some(d) = &m.definition
            && (old["job"]["definition"]["machine"] != d.machine
                || (old["job"]["definition"]["operation"] != d.operation
                    && !(actor["source"] == "harness-policy"
                        && old["enabled"] == false
                        && old["job"]["definition"]["operation"] == pi::OP
                        && d.operation == pi::HARNESS)))
        {
            return Err(conflict("Job operation and machine are fixed"));
        }
        Some(old)
    };
    if m.action != Change::Enable
        && let Some(old) = tx
            .query_row(
                "SELECT decision FROM job_approval WHERE job=?",
                [&id],
                |r| r.get::<_, String>(0),
            )
            .optional()
            .map_err(db)?
    {
        crate::decisions::withdraw_job_card(tx, Uuid::parse_str(&old).map_err(db)?, at as u64)?;
    }
    let mut decision = m.decision;
    if m.action == Change::Pause {
        let mut cfg = read_schedule(tx, &id)?;
        cfg.revision += 1;
        cfg.fields.enabled = false;
        tx.execute(
            "UPDATE schedules SET revision=?,data=?,next_at=NULL WHERE id=?",
            params![cfg.revision, checked(&cfg)?, id],
        )
        .map_err(db)?;
    } else {
        let p = policy
            .filter(|p| p.lifecycle_verified)
            .ok_or_else(unavailable)?;
        let j = if let Some(d) = &m.definition {
            d.bind(p)?
        } else {
            let job = get_job(tx, &id)?;
            if job.definition.bind(p)?.sha256 != job.sha256 {
                return Err(conflict("Policy changed. Preview and update first"));
            }
            job
        };
        if Some(&j.sha256) != m.sha256.as_ref() {
            return Err(conflict("Preview changed"));
        }
        let d = &j.definition;
        if p.pi_local.is_some() && tx.query_row("SELECT EXISTS(SELECT 1 FROM managed_jobs WHERE id<>? AND json_extract(data,'$.definition.operation') IN (?,?) AND json_extract(data,'$.definition.machine')=?)",params![id,pi::OP,pi::HARNESS,d.machine],|r|r.get::<_,bool>(0)).map_err(db)? {
            return Err(conflict("Maintenance already scheduled for this machine"));
        }
        let slots = dates(&d.timing, at)?;
        if tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM schedule_runs WHERE id=? AND phase='claimed')",
                [&id],
                |r| r.get::<_, bool>(0),
            )
            .map_err(db)?
        {
            return Err(conflict("Job in flight"));
        }
        if edit {
            let cfg = Schedule {
                id: id.clone(),
                revision: m.revision + 1,
                endpoint: p.endpoint.clone(),
                retired: false,
                fields: Fields {
                    title: d.name.clone(),
                    timing: d.timing.clone(),
                    execution: Some(Execution::Workflow {
                        profile: if p.harness {
                            Profile::HarnessUpdate
                        } else if d.operation == pi::OP {
                            Profile::PiNode
                        } else {
                            Profile::Observatory
                        },
                        revision: 1,
                        notify: Notify::Exceptions,
                        targets: Default::default(),
                        known: Default::default(),
                        sources: Default::default(),
                        fallback: None,
                    }),
                    enabled: false,
                    close_when_done: false,
                    singleton: true,
                    host: p.host.clone(),
                    provider: "markov".into(),
                    model: None,
                    python_venv: None,
                    path: String::new(),
                    prompt: String::new(),
                },
            };
            tx.execute("INSERT INTO schedules VALUES(?,?,NULL,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,next_at=NULL,data=excluded.data",params![id,cfg.revision,checked(&cfg)?]).map_err(db)?;
            tx.execute("INSERT INTO managed_jobs(id,data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,incident=NULL",params![id,checked(&j)?]).map_err(db)?;
        } else {
            let mut cfg = read_schedule(tx, &id)?;
            if cfg.fields.enabled {
                return Err(conflict("Already enabled"));
            }
            if m.action == Change::RequestEnable {
                let card = Uuid::new_v4();
                let Timing::Cron {
                    expression,
                    timezone,
                } = &d.timing
                else {
                    unreachable!()
                };
                let tz: Tz = timezone.parse().map_err(db)?;
                let context = format!(
                    "{} on {}. Cron {} in {}. Upcoming local times {}. {} Exceptions wake Gordon. Revision {}. Plan {}.",
                    d.name,
                    d.machine,
                    expression,
                    timezone,
                    slots
                        .iter()
                        .filter_map(|t| chrono::DateTime::from_timestamp(*t, 0))
                        .map(|v| v.with_timezone(&tz).format("%F %R %Z").to_string())
                        .collect::<Vec<_>>()
                        .join(", "),
                    d.parameters.poll_seconds.map_or_else(|| if p.harness {pi::UPDATE_EFFECTS}else{pi::EFFECTS}.to_owned(), |n|format!("Check health, skip if busy, otherwise trigger once and poll up to {n} seconds.")),
                    m.revision,
                    j.sha256
                );
                crate::decisions::job_card(&d.operation, tx, card, context, at as u64)?;
                tx.execute(
                    "INSERT OR REPLACE INTO job_approval VALUES(?,?,?,?,?)",
                    params![id, card.to_string(), m.revision, j.sha256, at + 86400],
                )
                .map_err(db)?;
                decision = Some(card);
            } else {
                let card = m.decision.ok_or_else(|| bad("Missing enable decision"))?;
                if tx.execute("DELETE FROM job_approval WHERE job=? AND decision=? AND revision=? AND hash=? AND expires>?",params![id,card.to_string(),m.revision,j.sha256,at]).map_err(db)?!=1{return Err(conflict("Expired or mismatched enable request"))}
                crate::decisions::use_job_card(tx, card, at as u64)?;
                cfg.fields.enabled = true;
                cfg.revision += 1;
                tx.execute(
                    "UPDATE schedules SET revision=?,data=?,next_at=? WHERE id=?",
                    params![cfg.revision, checked(&cfg)?, slots[0], id],
                )
                .map_err(db)?;
            }
        }
    }
    if m.action != Change::RequestEnable {
        tx.execute("DELETE FROM job_approval WHERE job=?", [&id])
            .map_err(db)?;
    }
    let v = json!({"operation_id":m.operation_id,"action":m.action,"actor":actor,"at":at,"before":before,"after":detail(tx,&id)?,"decision":decision});
    tx.execute(
        "INSERT INTO job_actions VALUES(?,?,?,?)",
        params![m.operation_id.to_string(), id, fingerprint, checked(&v)?],
    )
    .map_err(db)?;
    Ok(v)
}
