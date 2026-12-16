//! Operator-authorized one-slot shadow. No HTTP launcher or event producer.
use super::*;
use crate::config::Host;
use anyhow::{Result as Checked, ensure};
use std::{
    fs,
    io::{BufRead, BufReader, Read},
    os::unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt},
    path::{Path as FsPath, PathBuf},
    process::Stdio,
};
use workflow_output::{Stream, WorkflowOutput};
const REV: &str = include_str!("../../workflows/pr-watch/shadow/MARKOV_REVISION");
const TITLE: &str = "PR watch · shadow";
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Policy {
    pub(crate) id: Uuid,
    approval: String,
    host: String,
    endpoint: String,
    slot: i64,
    binary: PathBuf,
    sha256: String,
    targets: Vec<Target>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Target {
    target: String,
    repo: String,
    number: u32,
    ticket: u32,
}
impl Policy {
    pub(crate) fn load() -> Checked<Option<Arc<Self>>> {
        let Some(path) = std::env::var_os("CC_MARKOV_SHADOW") else {
            return Ok(None);
        };
        let f = fs::OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .open(path)?;
        let m = f.metadata()?;
        ensure!(
            m.is_file()
                && m.uid() == unsafe { libc::geteuid() }
                && m.mode() & 0o077 == 0
                && m.len() < 16384,
            "Expected a private shadow manifest"
        );
        let p: Self = serde_json::from_reader(f.take(16384))
            .map_err(|_| anyhow::anyhow!("Invalid shadow manifest"))?;
        p.validate()?;
        Ok(Some(Arc::new(p)))
    }
    fn validate(&self) -> Checked<()> {
        let hash = |s: &str| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit());
        ensure!(
            self.approval == "one-read-only-shadow"
                && !self.id.is_nil()
                && self.binary.is_absolute()
                && hash(&self.sha256)
                && hash(&self.endpoint)
                && !self.host.is_empty()
                && self.slot > 0
                && self.slot % 60 == 0
                && Utc.timestamp_opt(self.slot, 0).single().is_some()
        );
        ensure!((1..=12).contains(&self.targets.len()));
        let mut ids = BTreeSet::new();
        let mut prs = BTreeSet::new();
        for t in &self.targets {
            ensure!(
                ids.insert(&t.target)
                    && prs.insert((t.repo.to_ascii_lowercase(), t.number))
                    && t.ticket > 0
                    && t.number > 0
                    && t.number <= i32::MAX as u32
            );
            ensure!(
                (1..=64).contains(&t.target.len())
                    && t.target
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
            );
            ensure!(
                t.repo.split('/').count() == 2
                    && t.repo.split('/').all(|v| !matches!(v, "." | "..")
                        && (1..=100).contains(&v.len())
                        && v.bytes()
                            .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b)))
            );
        }
        Ok(())
    }
    fn claim(&self, c: &mut Connection, at: i64) -> Result<Option<Run>, ApiError> {
        let tx = c.transaction().map_err(db)?;
        let cfg = Schedule {
            id: self.id.to_string(),
            revision: 1,
            retired: false,
            endpoint: self.endpoint.clone(),
            fields: Fields {
                title: TITLE.into(),
                timing: Timing::Once {
                    local: Utc
                        .timestamp_opt(self.slot, 0)
                        .unwrap()
                        .format("%Y-%m-%dT%H:%M")
                        .to_string(),
                    timezone: "UTC".into(),
                },
                execution: Some(Execution::Workflow {
                    profile: Profile::PrWatch,
                    revision: 1,
                    notify: Notify::Digest,
                    targets: self
                        .targets
                        .iter()
                        .map(|t| (t.target.clone(), t.ticket))
                        .collect(),
                }),
                enabled: true,
                singleton: true,
                close_when_done: false,
                host: self.host.clone(),
                provider: String::new(),
                path: String::new(),
                prompt: String::new(),
                model: None,
                python_venv: None,
            },
        };
        if at < self.slot
            || tx
                .execute(
                    "INSERT OR IGNORE INTO schedules VALUES(?,1,NULL,?)",
                    params![cfg.id, checked(&cfg)?],
                )
                .map_err(db)?
                != 1
        {
            return Ok(None);
        }
        Ok(claim_occurrence(tx, cfg, self.slot, at)?.map(|(_, r)| r))
    }
}
#[derive(Default, Serialize, Deserialize, Clone)]
#[serde(default)]
pub(crate) struct Progress {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) started: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) ended: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    step: Option<String>,
    #[serde(skip_serializing_if = "zero")]
    pub(super) sequence: u32,
    #[serde(skip_serializing_if = "zero")]
    step_index: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    complete: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    total: Option<usize>,
}
fn zero(v: &u32) -> bool {
    *v == 0
}
pub(crate) fn feed(c: &Connection, id: Uuid) -> Result<Vec<Value>, ApiError> {
    let mut stmt=c.prepare(
        "SELECT data FROM schedule_runs WHERE id=? AND json_extract(data,'$.started') IS NOT NULL
         AND coalesce(json_extract(data,'$.ended'),?2)>=?2 LIMIT 1"
    ).map_err(db)?;
    let raw: Option<String> = stmt
        .query_row(params![id.to_string(), now() - 40], |r| r.get(0))
        .optional()
        .map_err(db)?;
    let Some(raw) = raw else { return Ok(vec![]) };
    let mut v: Value = decode(raw)?;
    v["schedule"] = json!(id);
    v["title"] = json!(TITLE);
    Ok(vec![v])
}
pub(crate) async fn output(
    State(s): axum::extract::State<Arc<AppState>>,
    Path((id, run)): Path<(String, String)>,
    h: axum::http::HeaderMap,
) -> Result<impl axum::response::IntoResponse, ApiError> {
    let absent = || ApiError(StatusCode::NOT_FOUND, "Output unavailable".into());
    if !s.shadow.as_ref().is_some_and(|p| p.id.to_string() == id)
        || h.get("x-cc-workflow-view").and_then(|v| v.to_str().ok()) != Some("1")
    {
        return Err(absent());
    }
    let data: Value = s
        .board
        .with(move |c| {
            decode(
                c.query_row(
                    "SELECT output FROM workflow_console WHERE schedule=? AND run=?",
                    params![id, run],
                    |r| r.get(0),
                )
                .optional()
                .map_err(db)?
                .ok_or_else(absent)?,
            )
        })
        .await?;
    Ok(([("Cache-Control", "no-store")], Json(data)))
}

struct Observer {
    run: Run,
    id: Uuid,
    output: WorkflowOutput,
    done: BTreeSet<String>,
    offset: u64,
}
impl Observer {
    fn new(mut run: Run, total: usize) -> Self {
        let id = run.workflow.as_ref().unwrap().id;
        run.progress.started = Some(now());
        run.progress.total = Some(total);
        run.progress.complete = Some(0);
        let mut output = WorkflowOutput::new(id);
        output.push(Stream::Stdout, b"Claimed read-only shadow slot\n");
        Self {
            run,
            id,
            output,
            done: BTreeSet::new(),
            offset: 0,
        }
    }
    fn poll(&mut self, path: &FsPath, p: &Policy) -> Checked<bool> {
        use std::io::{Seek, SeekFrom};
        let Ok(mut f) = fs::File::open(path) else {
            return Ok(false);
        };
        ensure!(f.metadata()?.len() <= 8 * 1024 * 1024);
        f.seek(SeekFrom::Start(self.offset))?;
        let mut lines = BufReader::new(f.take(8 * 1024 * 1024));
        let mut changed = false;
        let mut buf = vec![];
        loop {
            buf.clear();
            lines.read_until(b'\n', &mut buf)?;
            if buf.last() != Some(&b'\n') {
                break;
            }
            self.offset += buf.len() as u64;
            let Ok(e) = serde_json::from_slice::<Value>(&buf) else {
                continue;
            };
            if e["run_id"] != self.id.to_string() {
                continue;
            }
            let Some(step @ ("preflight" | "manifest" | "inspect" | "assemble" | "publish")) =
                e["step_name"].as_str()
            else {
                continue;
            };
            let progress = &mut self.run.progress;
            if e["event_type"] == "step_started" && progress.step.as_deref() != Some(step) {
                progress.step = Some(step.into());
                progress.step_index += 1;
                changed = true;
                self.output
                    .push(Stream::Stdout, format!("Started {step}\n").as_bytes());
            }
            if step == "inspect"
                && e["event_type"] == "step_completed"
                && let Some(raw) = e["output"]["stdout"].as_str()
                && let Ok(row) = serde_json::from_str::<Value>(raw)
                && let Some(key) = row["target"].as_str()
                && p.targets.iter().any(|t| t.target == key)
                && self.done.insert(key.to_owned())
            {
                progress.complete = Some(self.done.len());
                changed = true;
                self.output.push(
                    if row.get("error").is_some() {
                        Stream::Stderr
                    } else {
                        Stream::Stdout
                    },
                    format!(
                        "Received {}/{} target results\n",
                        self.done.len(),
                        p.targets.len()
                    )
                    .as_bytes(),
                );
            }
        }
        Ok(changed)
    }
    async fn flush(
        &mut self,
        s: &AppState,
        id: Uuid,
        report: Option<Report>,
    ) -> Result<(), ApiError> {
        self.run.progress.sequence += 1;
        let r = self.run.clone();
        let out = checked(&self.output)?;
        let run = self.id;
        s.board
            .with(move |c| {
                let id = id.to_string();
                let tx = c.transaction().map_err(db)?;
                let affected=tx.execute(
                "UPDATE schedule_runs SET phase=?,data=? WHERE id=? AND due=? AND phase='claimed'
                 AND json_extract(data,'$.workflow.id')=?",
                params![r.phase,checked(&r)?,id,r.due,run.to_string()]
            ).map_err(db)?;
                if affected != 1 {
                    return Err(conflict("Lost shadow claim"));
                }
                tx.execute(
                    "INSERT OR REPLACE INTO workflow_console VALUES(?,?,?)",
                    params![id, run.to_string(), out],
                )
                .map_err(db)?;
                if let Some(report) = report {
                    import_tx(&tx, &id, run, report)?;
                }
                tx.commit().map_err(db)
            })
            .await
    }
}
// Markov resolves each hop through ssh -G. Carry CC's explicit config and
// jump option into that lookup only. No shell evaluation of endpoint data.
const LOOKUP: &str = r#"#!/bin/sh
[ "$1" = -G ] || exit 1
for last do :; done
if [ "$last" = "$CC_HOST" ] && [ -n "$CC_JUMP" ]; then set -- -J "$CC_JUMP" "$@"; fi
if [ -n "$CC_CONFIG" ]; then set -- -F "$CC_CONFIG" "$@"; fi
exec /usr/bin/ssh "$@"
"#;

fn prepare(p: &Policy, h: &Host, dir: &FsPath) -> Checked<String> {
    let dest = h
        .ssh
        .as_deref()
        .ok_or_else(|| anyhow::anyhow!("Expected SSH endpoint"))?;
    let (user, host) = match dest.split_once('@') {
        Some((user, h)) => (format!("user: {}", json!(user)), h),
        None => (String::new(), dest),
    };
    let bytes = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(&p.binary)?;
    ensure!(bytes.metadata()?.is_file() && bytes.metadata()?.len() <= 160 << 20);
    let mut bin = vec![];
    bytes.take(160 << 20).read_to_end(&mut bin)?;
    ensure!(format!("{:x}", Sha256::digest(&bin)) == p.sha256);
    let executable = dir.join("markov");
    fs::write(&executable, bin)?;
    fs::set_permissions(&executable, fs::Permissions::from_mode(0o700))?;
    let info = std::process::Command::new("/usr/bin/go")
        .env_clear()
        .env("HOME", dir)
        .env("GOTOOLCHAIN", "local")
        .args(["version", "-m"])
        .arg(executable)
        .output()?;
    let build = String::from_utf8(info.stdout)?;
    ensure!(
        info.status.success()
            && build
                .lines()
                .any(|l| l.trim() == format!("build\tvcs.revision={}", REV.trim()))
            && build
                .lines()
                .any(|l| l.trim() == "build\tvcs.modified=false")
    );
    let yaml = include_str!("../../workflows/pr-watch/shadow/watch.yaml")
        .replace("__SLOT__", &p.slot.to_string())
        .replace("__USER__", &user)
        .replace("__HOST__", &json!(host).to_string())
        .replace("__TARGETS__", &serde_json::to_string(&p.targets)?);
    fs::write(dir.join("watch.yaml"), yaml)?;
    fs::create_dir(dir.join("scripts"))?;
    fs::write(
        dir.join("scripts/read.py"),
        include_bytes!("../../workflows/pr-watch/shadow/scripts/read.py"),
    )?;
    fs::write(
        dir.join("scripts/assemble.py"),
        include_bytes!("../../workflows/pr-watch/shadow/scripts/assemble.py"),
    )?;
    fs::write(dir.join("ssh"), LOOKUP)?;
    fs::set_permissions(dir.join("ssh"), fs::Permissions::from_mode(0o700))?;
    Ok(host.to_owned())
}

async fn endpoint(s: &AppState, p: &Policy) -> Option<Host> {
    let h = s.registry.get(&p.host).await.ok()?.config.clone();
    (crate::attention::scope(&h, "", "", "").0 == p.endpoint).then_some(h)
}
async fn execute(s: &AppState, p: Arc<Policy>, o: &mut Observer) -> Checked<Report> {
    let h = endpoint(s, &p)
        .await
        .ok_or_else(|| anyhow::anyhow!("Endpoint changed"))?;
    let dir = tempfile::Builder::new()
        .prefix("shadow-")
        .tempdir_in(s.runtime.path())?;
    let policy = p.clone();
    let machine = h.clone();
    let (dir, host) = tokio::task::spawn_blocking(move || {
        prepare(&policy, &machine, dir.path()).map(|host| (dir, host))
    })
    .await??;
    ensure!(endpoint(s, &p).await.is_some() && !*s.shutdown.borrow() && now() - p.slot <= 90);
    let path = dir.path();
    let events = path.join("events.jsonl");
    let mut cmd = tokio::process::Command::new(path.join("markov"));
    cmd.current_dir(path)
        .env_clear()
        .env("HOME", std::env::var_os("HOME").unwrap_or_default())
        .env("XDG_CONFIG_HOME", path)
        .env("XDG_CACHE_HOME", path)
        .env("XDG_STATE_HOME", path)
        .env("XDG_DATA_HOME", path)
        .env("TMPDIR", path)
        .env(
            "PATH",
            std::env::join_paths([path, FsPath::new("/usr/bin"), FsPath::new("/bin")])?,
        )
        .env("CC_HOST", host)
        .env("CC_CONFIG", h.ssh_config.unwrap_or_default())
        .env("CC_JUMP", h.ssh_jump.unwrap_or_default())
        .env(
            "SSH_AUTH_SOCK",
            std::env::var_os("SSH_AUTH_SOCK").unwrap_or_default(),
        )
        .args([
            "run",
            "watch.yaml",
            "--state-store",
            "state.db",
            "--max-output",
            "512KB",
            "--run-id",
            &o.id.to_string(),
            "--callback",
            &format!("jsonl://{}", events.display()),
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0)
        .kill_on_drop(true);
    // A backend crash must not leave an unbounded job running on Linux.
    #[cfg(target_os = "linux")]
    unsafe {
        let parent = libc::getpid();
        cmd.pre_exec(move || {
            if libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL) != 0 || libc::getppid() != parent
            {
                return Err(std::io::Error::from_raw_os_error(libc::ECHILD));
            }
            Ok(())
        });
    }
    let mut child = cmd.spawn()?;
    let deadline = tokio::time::Instant::now() + Duration::from_secs(240);
    let mut stop = s.shutdown.subscribe();
    loop {
        tokio::select! {
        status=child.wait()=>{ensure!(status?.success());break}
        _=tokio::time::sleep(Duration::from_millis(250))=>{},
        _=stop.changed()=>{}
        }
        if *stop.borrow()
            || tokio::time::Instant::now() >= deadline
            || endpoint(s, &p).await.is_none()
        {
            if let Some(pid) = child.id() {
                unsafe {
                    libc::kill(-(pid as i32), libc::SIGKILL);
                }
            }
            let _ = child.wait().await;
            anyhow::bail!("Run stopped")
        }
        if tokio::task::block_in_place(|| o.poll(&events, &p))? {
            o.flush(s, p.id, None)
                .await
                .map_err(|_| anyhow::anyhow!("Lost claim"))?
        }
    }
    tokio::task::block_in_place(|| o.poll(&events, &p))?;
    ensure!(endpoint(s, &p).await.is_some());
    let id = o.id;
    tokio::task::spawn_blocking(move || read_report(dir.path(), id, p.slot)).await?
}

fn read_report(dir: &FsPath, id: Uuid, slot: i64) -> Checked<Report> {
    let db = Connection::open_with_flags(
        dir.join("state.db"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )?;
    let completed: bool = db.query_row(
        "SELECT count(*)=1 AND min(run_id)=? AND min(status)='completed'
         FROM runs WHERE parent_run_id IS NULL",
        [id.to_string()],
        |r| r.get(0),
    )?;
    ensure!(completed);
    let mut bytes = vec![];
    fs::File::open(dir.join("report.json"))?
        .take(LIMIT as u64 + 1)
        .read_to_end(&mut bytes)?;
    let report = parse(&bytes).map_err(|_| anyhow::anyhow!("Invalid artifact"))?;
    ensure!(report.slot == slot);
    Ok(report)
}

pub(crate) fn recover(c: &mut Connection) -> Result<(), ApiError> {
    let tx = c.transaction().map_err(db)?;
    tx.execute("UPDATE workflow_console SET output=json_set(output,'$.sealed',json('true')) WHERE json_extract(output,'$.sealed')=0",[]).map_err(db)?;
    tx.execute("UPDATE schedule_runs SET phase='failed',data=json_set(data,'$.ended',?,'$.phase','failed','$.note','Interrupted shadow. No retry.') WHERE phase='claimed' AND json_extract(data,'$.workflow.id') IS NOT NULL",[now()]).map_err(db)?;
    tx.commit().map_err(db)
}
pub(crate) async fn worker(s: Arc<AppState>, p: Arc<Policy>) {
    let mut stop = s.shutdown.subscribe();
    while now() < p.slot {
        tokio::select! {_=stop.changed()=>return,_=tokio::time::sleep(Duration::from_secs(1))=>{}}
    }
    let policy = p.clone();
    let run = match s.board.with(move |c| policy.claim(c, now())).await {
        Ok(Some(r)) => r,
        Ok(None) => return,
        Err(_) => {
            tracing::warn!("Shadow claim failed");
            return;
        }
    };
    let mut o = Observer::new(run, p.targets.len());
    if o.flush(&s, p.id, None).await.is_err() {
        return;
    }
    match execute(&s, p.clone(), &mut o).await {
        Ok(report) => {
            o.output.push(Stream::Stdout, b"Validated report\n");
            o.output.finish();
            if o.flush(&s, p.id, Some(report)).await.is_ok() {
                return;
            }
        }
        Err(_) => {
            o.output
                .push(Stream::Stderr, b"Shadow stopped without verified results\n");
            o.output.finish();
        }
    }
    o.run.phase = "failed".into();
    o.run.note = "Shadow incomplete. No retry.".into();
    o.run.progress.ended = Some(now());
    if o.flush(&s, p.id, None).await.is_err() {
        tracing::warn!("Shadow receipt unavailable")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn policy() -> Policy {
        Policy {
            id: Uuid::new_v4(),
            approval: "one-read-only-shadow".into(),
            host: "test".into(),
            endpoint: "a".repeat(64),
            slot: 1_800_000_000,
            binary: "/unused".into(),
            sha256: "d".repeat(64),
            targets: vec![Target {
                target: "alpha".into(),
                repo: "sample/repo".into(),
                number: 10,
                ticket: 20,
            }],
        }
    }
    #[test]
    fn scope_is_literal_and_bounded() {
        let mut p = policy();
        p.validate().unwrap();
        p.targets[0].repo = "sample/{{ step }}".into();
        assert!(p.validate().is_err());
        let mut p = policy();
        p.targets.push(Target {
            target: "beta".into(),
            repo: "Sample/Repo".into(),
            number: 10,
            ticket: 22,
        });
        assert!(p.validate().is_err());
        let mut p = policy();
        p.approval.clear();
        assert!(p.validate().is_err());
    }
    #[test]
    fn stale_or_interrupted_slot_is_never_reclaimed() {
        let mut db = Connection::open_in_memory().unwrap();
        init(&db).unwrap();
        let p = policy();
        assert!(p.claim(&mut db, p.slot - 1).unwrap().is_none());
        assert!(p.claim(&mut db, p.slot + 91).unwrap().is_none());
        assert!(p.claim(&mut db, p.slot).unwrap().is_none());
        let p = policy();
        let r = p.claim(&mut db, p.slot).unwrap().unwrap();
        let mut o = Observer::new(r, 1);
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("events");
        let started = json!({"run_id":o.id,"event_type":"step_started","step_name":"inspect","vars":"private"});
        fs::write(&file, format!("{started}")).unwrap();
        assert!(!o.poll(&file, &p).unwrap());
        fs::write(&file, format!("{started}\n{started}\n")).unwrap();
        assert!(o.poll(&file, &p).unwrap());
        assert_eq!(o.run.progress.step_index, 1);
        assert!(!checked(&o.output).unwrap().contains("private"));
        let id = p.id.to_string();
        db.execute(
            "UPDATE schedule_runs SET data=? WHERE id=?",
            params![checked(&o.run).unwrap(), id],
        )
        .unwrap();
        assert_eq!(feed(&db, p.id).unwrap()[0]["step"], "inspect");
        recover(&mut db).unwrap();
        assert_eq!(feed(&db, p.id).unwrap()[0]["phase"], "failed");
        assert!(p.claim(&mut db, p.slot).unwrap().is_none());
        assert!(claim(&mut db, p.slot).unwrap().is_none());
    }
}
