//! Only reviewed, compiled sources may be displayed. Never serialize Policy,
//! remote environment, expanded SSH settings or a run's working directory.
use super::*;
#[path = "watch.rs"]
pub(crate) mod watch;
use std::{io::Write, os::unix::fs::DirBuilderExt};

pub(super) const TEMPLATE: &str = include_str!("../../workflows/pr-watch/shadow/watch.yaml");
pub(super) const READ: &str = include_str!("../../workflows/pr-watch/shadow/scripts/read.py");
pub(super) const ASSEMBLE: &str =
    include_str!("../../workflows/pr-watch/shadow/scripts/assemble.py");
const SOURCES: [(&str, &str); 3] = [
    ("watch.yaml", TEMPLATE),
    ("read.py", READ),
    ("assemble.py", ASSEMBLE),
];

fn hash(bytes: impl AsRef<[u8]>) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
impl Policy {
    pub(super) fn pins(&self) -> Value {
        let sources: BTreeMap<_, _> = SOURCES.map(|(name, source)| (name, hash(source))).into();
        json!({"markov_revision":REV.trim(),"binary_sha256":self.sha256,"sources":sources,
          "targets_sha256":hash(json!(self.targets).to_string())})
    }
    fn definition(&self, cfg: &Schedule) -> Result<Value, ApiError> {
        if cfg.id != self.id.to_string()
            || cfg.fields.host != self.host
            || cfg.endpoint != self.endpoint
            || checked(&cfg.fields.execution)? != checked(&self.schedule().fields.execution)?
        {
            return Err(conflict("Workflow binding changed. Refresh Schedules."));
        }
        let files: BTreeMap<_, _> = SOURCES.into();
        let execution = json!(cfg.fields.execution);
        Ok(
            json!({"profile":execution["profile"],"version":execution["revision"],"revision":cfg.revision,
            "host":self.host,"targets":self.targets,"follow_until_closed":self.follow_until_closed,"pins":self.pins(),"files":files}),
        )
    }
    fn folder(&self, home: &FsPath) -> PathBuf {
        home.join(format!(
            "cc-workflow-draft-{}-{}",
            self.id,
            &hash(self.pins().to_string())[..16]
        ))
    }
    pub(super) fn drafts(&self, home: &FsPath) -> Checked<PathBuf> {
        let folder = self.folder(home);
        if let Err(e) = fs::DirBuilder::new().mode(0o700).create(&folder) {
            ensure!(e.kind() == std::io::ErrorKind::AlreadyExists);
        }
        let dir = fs::OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
            .open(&folder)?;
        use std::os::fd::AsRawFd;
        let meta = dir.metadata()?;
        ensure!(meta.uid() == unsafe { libc::geteuid() } && meta.mode() & 0o077 == 0);
        let root = PathBuf::from(format!("/proc/self/fd/{}", dir.as_raw_fd()));
        let targets = serde_json::to_string_pretty(&self.targets)?;
        for (name, source) in [
            ("watch.yaml", TEMPLATE),
            ("targets.json", targets.as_str()),
            ("read.py", READ),
            ("assemble.py", ASSEMBLE),
        ] {
            let path = root.join(name);
            if !path.try_exists()? {
                let mut tmp = tempfile::NamedTempFile::new_in(&root)?;
                tmp.write_all(source.as_bytes())?;
                tmp.persist_noclobber(&path)?;
            }
            let m = fs::symlink_metadata(&path)?;
            ensure!(
                m.is_file() && m.nlink() == 1 && m.uid() == meta.uid() && m.mode() & 0o077 == 0
            );
        }
        Ok(folder)
    }
}

async fn current(
    s: &AppState,
    id: String,
    h: &axum::http::HeaderMap,
) -> Result<(Arc<Policy>, Value), ApiError> {
    let p = s
        .shadow
        .as_ref()
        .filter(|p| {
            p.id.to_string() == id
                && h.get("x-cc-workflow-view").and_then(|v| v.to_str().ok()) == Some("1")
        })
        .ok_or_else(|| ApiError(StatusCode::NOT_FOUND, "Workflow unavailable".into()))?
        .clone();
    s.board
        .with(move |c| {
            let cfg = read_schedule(c, &id)?;
            let (effective, previous) = active(c, &p)?;
            let mut view = effective.definition(&cfg)?;
            view["previous"] = previous
                .map(|t| json!({"targets":t,"sha256":hash(json!(t).to_string())}))
                .unwrap_or(Value::Null);
            view["editable_targets"] = json!(p.fallback.is_some());
            Ok((Arc::new(effective), view))
        })
        .await
}

pub(crate) async fn view(
    State(s): axum::extract::State<Arc<AppState>>,
    Path(id): Path<String>,
    h: axum::http::HeaderMap,
) -> Result<impl axum::response::IntoResponse, ApiError> {
    // A stopped operator pilot may no longer have a manifest. Show the
    // stored execution and clearly distinguish today's bundled source.
    if h.get("x-cc-workflow-view").is_some_and(|v| v == "1")
        && !s.shadow.as_ref().is_some_and(|p| p.id.to_string() == id)
    {
        let v=s.board.with(move|c|{
            let cfg=read_schedule(c,&id)?;
            if !matches!(&cfg.fields.execution,Some(Execution::Workflow{profile:Profile::PrWatch,..})) || cfg.fields.enabled {
                return Err(ApiError(StatusCode::NOT_FOUND,"Workflow unavailable".into()));
            }
            let files:BTreeMap<_,_>=SOURCES.into();
            Ok(json!({"profile":"pr-watch","version":1,"revision":cfg.revision,"host":cfg.fields.host,
              "archived":true,"files":files,"execution":cfg.fields.execution,"editable_targets":false,
              "pins":{"markov_revision":REV.trim()},"targets":[],"previous":null}))
        }).await?;
        return Ok(([("Cache-Control", "no-store")], Json(v)));
    }
    let (_, view) = current(&s, id, &h).await?;
    Ok(([("Cache-Control", "no-store")], Json(view)))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Draft {
    revision: i64,
}
pub(crate) async fn edit(
    State(s): axum::extract::State<Arc<AppState>>,
    Path(id): Path<String>,
    h: axum::http::HeaderMap,
    Json(body): Json<Draft>,
) -> Result<impl axum::response::IntoResponse, ApiError> {
    let (p, view) = current(&s, id, &h).await?;
    if view["revision"] != body.revision {
        return Err(conflict("Refresh Schedules before editing this version."));
    }
    let local = s
        .registry
        .list()
        .await
        .hosts
        .into_iter()
        .find(|h| !h.remote)
        .ok_or_else(|| conflict("Files needs a local machine for workflow drafts."))?;
    let folder = tokio::task::spawn_blocking(move || {
        p.drafts(&std::env::home_dir().ok_or_else(|| anyhow::anyhow!("No home"))?)
    })
    .await
    .map_err(db)?
    .map_err(|_| conflict("Could not safely open the private workflow draft folder."))?;
    Ok((
        [("Cache-Control", "no-store")],
        Json(json!({"host":local.id,"connection":local.connection_revision,"folder":folder})),
    ))
}

// Operator changes to the approved list supersede saved selections. A new
// binary or a new timer slot alone must not reset the list.
pub(super) fn scope(p: &Policy) -> String {
    hash(json!([p.endpoint, p.host, p.fallback, p.targets, p.known]).to_string())
}

fn select(p: &Policy, list: Vec<Target>) -> Result<Policy, ApiError> {
    let mut next = p.clone();
    for t in &list {
        if !p.targets.iter().any(|a| {
            a.gitlab == t.gitlab && a.repo == t.repo && a.number == t.number && a.target == t.target
        }) && !watch::dynamic(p, t)
        {
            return Err(bad(
                "Use only approved target IDs with their original repository and PR number.",
            ));
        }
    }
    next.targets = list;
    next.follow_until_closed
        .retain(|k| next.targets.iter().any(|t| t.target == *k));
    next.follow_until_closed.extend(
        next.targets
            .iter()
            .filter(|t| t.until_closed)
            .map(|t| t.target.clone()),
    );
    next.known.retain(|k, _| {
        next.targets.iter().any(|t| {
            t.target == *k
                && p.targets
                    .iter()
                    .any(|a| a.target == *k && a.ticket == t.ticket)
        })
    });
    next.validate().map_err(|_| {
        bad("Use 1–12 unique targets, unique pull requests and positive CC ticket numbers.")
    })?;
    Ok(next)
}

pub(in crate::schedules::workflow) fn active(
    c: &Connection,
    p: &Policy,
) -> Result<(Policy, Option<Vec<Target>>), ApiError> {
    let row: Option<(String, String)> = c
        .query_row(
            "SELECT active,previous FROM workflow_lists WHERE schedule=? AND policy=?",
            params![p.id.to_string(), scope(p)],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(db)?;
    match row {
        Some((data, prev)) => Ok((
            select(p, decode(data)?)?,
            select(p, decode(prev)?).ok().map(|prior| prior.targets),
        )),
        None => Ok((p.clone(), None)),
    }
}

fn saved(p: &Policy, home: &FsPath) -> Result<Vec<Target>, ApiError> {
    let dir = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_DIRECTORY)
        .open(p.folder(home))
        .map_err(|_| bad("Choose Edit first, then save targets.json in Files."))?;
    use std::os::fd::AsRawFd;
    let invalid = || bad("Expected a private, regular targets.json draft up to 16 KiB.");
    let dm = dir.metadata().map_err(|_| invalid())?;
    if dm.uid() != unsafe { libc::geteuid() } || dm.mode() & 0o077 != 0 {
        return Err(invalid());
    }
    let f = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(format!("/proc/self/fd/{}/targets.json", dir.as_raw_fd()))
        .map_err(|_| invalid())?;
    let m = f.metadata().map_err(|_| invalid())?;
    if !m.is_file()
        || m.nlink() != 1
        || m.uid() != dm.uid()
        || m.mode() & 0o077 != 0
        || m.len() > 16384
    {
        return Err(invalid());
    }
    let mut bytes = Vec::new();
    f.take(16385)
        .read_to_end(&mut bytes)
        .map_err(|_| invalid())?;
    if bytes.len() > 16384 {
        return Err(invalid());
    }
    serde_json::from_slice(&bytes).map_err(|e|bad(&format!("Invalid targets.json at line {}, column {}. Expected an array of target, repo, number and ticket objects.",e.line(),e.column())))
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case", tag = "action", deny_unknown_fields)]
pub(crate) enum Change {
    Preview { revision: i64 },
    Apply { revision: i64, sha256: String },
    Rollback { revision: i64, sha256: String },
}

pub(super) fn change(
    c: &mut Connection,
    p: &Policy,
    home: &FsPath,
    action: Change,
) -> Result<Value, ApiError> {
    let tx = c.transaction().map_err(db)?;
    let id = p.id.to_string();
    let cfg = read_schedule(&tx, &id)?;
    let (current, previous) = active(&tx, p)?;
    current.definition(&cfg)?;
    let (rev, expected, rollback) = match action {
        Change::Preview { revision } => (revision, None, false),
        Change::Apply { revision, sha256 } => (revision, Some(sha256), false),
        Change::Rollback { revision, sha256 } => (revision, Some(sha256), true),
    };
    if cfg.revision != rev || cfg.retired || !cfg.fields.enabled {
        return Err(conflict(
            "Schedule changed. Refresh Schedules and review again.",
        ));
    }
    hourly::fallback(&tx, p)?;
    let next = select(
        p,
        if rollback {
            previous.ok_or_else(|| conflict("No previous list"))?
        } else {
            saved(&current, home)?
        },
    )?;
    if !rollback
        && next.targets.iter().any(|t| {
            !current.targets.iter().chain(&p.targets).any(|a| {
                a.target == t.target && a.note == t.note && a.until_closed == t.until_closed
            })
        })
    {
        return Err(bad(
            "Use the watch API for new bindings or follow preferences.",
        ));
    }
    let pins = next.pins();
    let Some(expected) = expected else {
        return Ok(json!({"targets":next.targets,"sha256":pins["targets_sha256"]}));
    };
    if pins["targets_sha256"] != expected || pins == current.pins() {
        return Err(conflict(
            "Watch list unchanged or draft changed. Review again.",
        ));
    }
    if tx
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM schedule_runs WHERE id=? AND phase='claimed')",
            [&id],
            |r| r.get::<_, bool>(0),
        )
        .map_err(db)?
    {
        return Err(conflict(
            "Wait for the current run to finish, then review again.",
        ));
    }
    let revision = save_selection(&tx, p, cfg, &current, &next)?;
    tx.commit().map_err(db)?;
    Ok(json!({"revision":revision,"sha256":pins["targets_sha256"]}))
}

pub(in crate::schedules::workflow) fn retire(
    tx: &Connection,
    p: &Policy,
    ids: &BTreeSet<String>,
) -> Result<(), ApiError> {
    let cfg = read_schedule(tx, &p.id.to_string())?;
    let (current, _) = active(tx, p)?;
    current.definition(&cfg)?;
    let next = select(
        p,
        current
            .targets
            .iter()
            .filter(|t| !ids.contains(&t.target))
            .cloned()
            .collect(),
    )?;
    save_selection(tx, p, cfg, &current, &next).map(|_| ())
}

fn save_selection(
    tx: &Connection,
    p: &Policy,
    mut cfg: Schedule,
    current: &Policy,
    next: &Policy,
) -> Result<i64, ApiError> {
    let id = &cfg.id;
    let Some(Execution::Workflow {
        sources, targets, ..
    }) = &cfg.fields.execution
    else {
        return Err(conflict("Not a workflow"));
    };
    let execution = next.schedule().fields.execution;
    hourly::prune(tx, id, sources, targets, &execution)?;
    cfg.fields.execution = execution;
    cfg.revision += 1;
    tx.execute(
        "INSERT OR REPLACE INTO workflow_lists(schedule,policy,active,previous) VALUES(?,?,?,?)",
        params![
            id,
            scope(p),
            checked(&next.targets)?,
            checked(&current.targets)?
        ],
    )
    .map_err(db)?;
    tx.execute(
        "UPDATE schedules SET revision=?,data=? WHERE id=?",
        params![cfg.revision, checked(&cfg)?, id],
    )
    .map_err(db)?;
    Ok(cfg.revision)
}

pub(crate) async fn targets(
    State(s): axum::extract::State<Arc<AppState>>,
    Path(id): Path<String>,
    h: axum::http::HeaderMap,
    Json(body): Json<Change>,
) -> Result<Json<Value>, ApiError> {
    let p = s
        .shadow
        .clone()
        .filter(|p| {
            p.fallback.is_some()
                && p.id.to_string() == id
                && h.get("x-cc-workflow-view").and_then(|v| v.to_str().ok()) == Some("1")
        })
        .ok_or_else(|| conflict("Expected the configured hourly watch"))?;
    s.board
        .with(move |c| {
            change(
                c,
                &p,
                &std::env::home_dir().ok_or_else(|| bad("No local home"))?,
                body,
            )
        })
        .await
        .map(Json)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_compiled_sources_and_reviewed_fields() {
        let mut p = super::super::tests::policy();
        p.binary = "/private/secret-canary".into();
        let mut cfg = p.schedule();
        let v = p.definition(&cfg).unwrap();
        assert!(!v.to_string().contains("secret-canary"));
        assert!(!v.to_string().contains(&p.endpoint));
        assert_eq!(v["pins"]["binary_sha256"], p.sha256);
        assert_eq!(v["targets"][0]["ticket"], 20);
        // Re-review source exposure, step summaries and secret flags on profile changes.
        for ((name, _), expected) in SOURCES.into_iter().zip([
            "59bce96c6e65657b727bdb3c8992b370da450dcf4ad4b0c65e9c8cc29f66d1e7",
            "2a19c46ddccc311c3fcaef461a74d7b0ec06e5451451c332984540b19c8f5bb5",
            "4ba8394d884576813ed0bebabc641a87ba6fd848be516d43fced3d076c15263d",
        ]) {
            assert_eq!(v["pins"]["sources"][name], expected);
        }
        cfg.fields.execution = None;
        assert!(p.definition(&cfg).is_err());
    }
    #[test]
    fn draft_is_private_preserved_and_never_a_dispatch_input() {
        let p = super::super::tests::policy();
        let home = tempfile::tempdir().unwrap();
        let dir = p.drafts(home.path()).unwrap();
        let yaml = dir.join("watch.yaml");
        fs::write(&yaml, "edited").unwrap();
        assert_eq!(p.drafts(home.path()).unwrap(), dir);
        assert_eq!(fs::read_to_string(&yaml).unwrap(), "edited");
        assert_eq!(
            p.definition(&p.schedule()).unwrap()["files"]["watch.yaml"],
            TEMPLATE
        );
        fs::remove_file(&yaml).unwrap();
        std::os::unix::fs::symlink(dir.join("targets.json"), yaml).unwrap();
        assert!(p.drafts(home.path()).is_err());
    }
}
