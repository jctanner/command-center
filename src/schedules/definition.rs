//! Only reviewed, compiled sources may be displayed. Never serialize Policy,
//! remote environment, expanded SSH settings or a run's working directory.
use super::*;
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
            "host":self.host,"targets":self.targets,"pins":self.pins(),"files":files}),
        )
    }
    fn drafts(&self, home: &FsPath) -> Checked<PathBuf> {
        let folder = home.join(format!(
            "cc-workflow-draft-{}-{}",
            self.id,
            &hash(self.pins().to_string())[..16]
        ));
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
    let cfg = s.board.with(move |c| read_schedule(c, &id)).await?;
    let view = p.definition(&cfg)?;
    Ok((p, view))
}

pub(crate) async fn view(
    State(s): axum::extract::State<Arc<AppState>>,
    Path(id): Path<String>,
    h: axum::http::HeaderMap,
) -> Result<impl axum::response::IntoResponse, ApiError> {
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
            "4902f68c004b6f088e17831b386f8b5e0e3d1e5a6f705a4776f53c511a591832",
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
