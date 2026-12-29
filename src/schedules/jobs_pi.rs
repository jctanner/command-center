//! Operator-pinned destinations. Provisioning only creates or migrates paused jobs.
use super::*;
pub(super) const HARNESS: &str = "harness-update.v1";
pub(super) const UPDATE_EFFECTS: &str = "Update installed Claude Code, Codex and pi with their supported installer or npm prefix. Ensure managed pi Node 22.19+. Skip absent tools, never use sudo or restart agents. Markov stages temporary files.";
pub(super) static UPDATE: std::sync::LazyLock<String> = std::sync::LazyLock::new(|| {
    let library = PROGRAM
        .split_once("if __name__ ==")
        .expect("pi Node library")
        .0;
    include_str!("../../workflows/harness-update/scripts/update.py")
        .replace("# NODE_LIBRARY", library)
});
pub(super) fn harness_yaml(local: bool) -> &'static str {
    if local {
        include_str!("../../workflows/harness-update/local.yaml")
    } else {
        include_str!("../../workflows/harness-update/watch.yaml")
    }
}
pub(super) const OP: &str = "ensure-pi-node.v1";
pub(super) const EFFECTS: &str = "Check managed pi. If Node is below 22.19 or missing, download and SHA-256 check Node 22 and switch ~/.local/share/pi-node/current. Verify pi 1.11.0 with a clean environment. Markov may stage temporary files.";
pub(super) const PROGRAM: &str = include_str!("../../workflows/pi-node/scripts/ensure_pi_node.py");
pub(super) fn yaml(local: bool) -> &'static str {
    if local {
        include_str!("../../workflows/pi-node/local.yaml")
    } else {
        include_str!("../../workflows/pi-node/watch.yaml")
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Policy {
    binary: PathBuf,
    sha256: String,
    machines: Vec<Target>,
    #[serde(default)]
    harness_update: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Target {
    machine: String,
    endpoint: String,
    timing: Timing,
}
fn read(path: PathBuf) -> Checked<Policy> {
    let file = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)?;
    let m = file.metadata()?;
    ensure!(
        m.is_file()
            && m.uid() == unsafe { libc::geteuid() }
            && m.mode() & 0o077 == 0
            && m.len() < 65536
    );
    let p: Policy = serde_json::from_reader(file.take(65536))?;
    let mut ids = BTreeSet::new();
    ensure!(
        p.binary.is_absolute()
            && p.sha256.len() == 64
            && p.sha256.bytes().all(|b| b.is_ascii_hexdigit())
            && p.machines.iter().all(|t| ids.insert(&t.machine))
    );
    Ok(p)
}
async fn load(s: &AppState) -> Checked<Option<Policy>> {
    let Some(path) = s.pi_node_policy.clone() else {
        return Ok(None);
    };
    tokio::task::spawn_blocking(move || {
        if path.try_exists()? {
            read(path).map(Some)
        } else {
            Ok(None)
        }
    })
    .await?
}
fn pin(p: &Policy, t: &Target, h: &Host) -> Option<Catalog> {
    (t.machine == h.id && t.endpoint == crate::attention::scope(h, "", "", "").0).then(|| Catalog {
        host: h.id.clone(),
        endpoint: t.endpoint.clone(),
        binary: p.binary.clone(),
        sha256: p.sha256.clone(),
        lifecycle_verified: true,
        pi_local: Some(h.ssh.is_none()),
        harness: p.harness_update,
    })
}
pub(super) async fn catalog(s: &AppState, machine: &str) -> Option<Catalog> {
    let policy = load(s).await.ok()??;
    let target = policy.machines.iter().find(|t| t.machine == machine)?;
    let h = s.registry.get(machine).await.ok()?;
    pin(&policy, target, &h.config)
}
pub(super) fn seed(c: &mut Connection, p: &Catalog, mut d: Definition) -> Result<(), ApiError> {
    let tx = c.transaction().map_err(db)?;
    let prior:Option<String>=tx.query_row("SELECT id FROM managed_jobs WHERE json_extract(data,'$.definition.operation') IN (?,?) AND json_extract(data,'$.definition.machine')=?",params![OP,HARNESS,p.host],|r|r.get(0)).optional().map_err(db)?;
    let (action, id, revision) = if let Some(id) = prior {
        let previous = get_job(&tx, &id)?;
        let schedule = read_schedule(&tx, &id)?;
        if !p.harness
            || previous.definition.operation != OP
            || schedule.fields.enabled
            || schedule.endpoint != p.endpoint
        {
            return Ok(());
        }
        d.timing = previous.definition.timing;
        (
            Change::Update,
            Uuid::parse_str(&id).map_err(db)?,
            schedule.revision,
        )
    } else {
        (Change::Create, Uuid::new_v4(), 0)
    };
    let m = Mutation {
        action,
        operation_id: Uuid::new_v4(),
        id,
        revision,
        instance: "operator".into(),
        sha256: Some(d.bind(p)?.sha256),
        definition: Some(d),
        decision: None,
    };
    apply(
        &tx,
        &m,
        Some(p),
        json!({"name":"operator","source":if p.harness{"harness-policy"}else{"pi-node-policy"}}),
        now(),
    )?;
    tx.commit().map_err(db)
}
pub(super) async fn provision(s: &AppState) -> Checked<()> {
    let Some(policy) = load(s).await? else {
        return Ok(());
    };
    for t in &policy.machines {
        let Ok(h) = s.registry.get(&t.machine).await else {
            continue;
        };
        let Some(p) = pin(&policy, t, &h.config) else {
            continue;
        };
        let d = Definition {
            name: format!(
                "{} - {}",
                if p.harness {
                    "Harness update"
                } else {
                    "Managed pi Node"
                },
                h.config.name
            ),
            operation: if p.harness { HARNESS } else { OP }.into(),
            machine: t.machine.clone(),
            timing: t.timing.clone(),
            singleton: true,
            parameters: Parameters { poll_seconds: None },
        };
        if s.board.with(move |c| seed(c, &p, d)).await.is_err() {
            tracing::warn!("Could not register paused maintenance schedule");
        }
    }
    Ok(())
}

fn prepare(p: &Catalog, h: &Host, path: &FsPath) -> Checked<String> {
    let (template, program) = sources(p);
    let (host, workflow) = if h.ssh.is_some() {
        let (user, host) = prepare_cli(&p.binary, &p.sha256, h, path)?;
        let ssh = path.join("ssh");
        fs::write(&ssh, LOOKUP)?;
        fs::set_permissions(ssh, fs::Permissions::from_mode(0o700))?;
        (
            host.to_owned(),
            template
                .replace("__HOST__", &json!(host).to_string())
                .replace("__USER__", &user)
                .replace("host: target.invalid", &format!("host: {}", json!(host)))
                .replace("user: jtanner", &user),
        )
    } else {
        pin_cli(&p.binary, &p.sha256, path)?;
        (String::new(), template.to_owned())
    };
    fs::write(path.join("watch.yaml"), workflow)?;
    fs::create_dir(path.join("scripts"))?;
    fs::write(
        path.join(if p.harness {
            "scripts/update.py"
        } else {
            "scripts/ensure_pi_node.py"
        }),
        program,
    )?;
    Ok(host)
}
fn completed(path: &FsPath) -> Checked<Uuid> {
    let c = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let (id, status, count): (String, String, i64) = c.query_row(
        "SELECT run_id,status,count(*) OVER () FROM runs WHERE parent_run_id IS NULL",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    ensure!(count == 1 && status == "completed");
    Ok(Uuid::parse_str(&id)?)
}
pub(super) async fn dispatch(
    s: &AppState,
    job: &Job,
    cfg: &Schedule,
    run: &Run,
) -> Checked<runner::Outcome> {
    let valid = |p: &Catalog| {
        cfg.endpoint == p.endpoint
            && cfg.fields.host == p.host
            && job.definition.bind(p).is_ok_and(|j| j.sha256 == job.sha256)
    };
    let p = catalog(s, &job.definition.machine)
        .await
        .filter(valid)
        .ok_or_else(|| anyhow::anyhow!("policy changed"))?;
    let h = s
        .registry
        .get(&p.host)
        .await
        .map_err(|_| anyhow::anyhow!("host"))?
        .config
        .clone();
    ensure!(crate::attention::scope(&h, "", "", "").0 == p.endpoint);
    let dir = tempfile::Builder::new()
        .prefix("pi-job-")
        .tempdir_in(s.runtime.path())?;
    let (dir, host, h) = tokio::task::spawn_blocking(move || -> Checked<_> {
        let host = prepare(&p, &h, dir.path())?;
        Ok((dir, host, h))
    })
    .await??;
    ensure!(
        catalog(s, &job.definition.machine)
            .await
            .as_ref()
            .is_some_and(valid)
            && now() - run.due <= 90
            && !*s.shutdown.borrow()
    );
    let mut cmd = cli_command(dir.path(), &host, h)?;
    if host.is_empty() {
        cmd.env("PATH", "/usr/bin:/bin").env_remove("SSH_AUTH_SOCK");
    }
    run_cli(dir, cmd, job.definition.operation == HARNESS).await
}
async fn run_cli(
    dir: tempfile::TempDir,
    mut cmd: tokio::process::Command,
    harness: bool,
) -> Checked<runner::Outcome> {
    let expected = Uuid::new_v4();
    let mut child = cmd
        .args([
            "run",
            "watch.yaml",
            "--run-id",
            &expected.to_string(),
            "--state-store",
            "state.db",
            "--max-output",
            "16KB",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()?;
    let status = tokio::time::timeout(Duration::from_secs(300), child.wait()).await??;
    ensure!(status.success());
    tokio::task::spawn_blocking(move || {
        let id = completed(&dir.path().join("state.db"))?;
        ensure!(id == expected);
        if harness {
            let mut bytes = Vec::new();
            fs::OpenOptions::new()
                .read(true)
                .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
                .open(dir.path().join("report.json"))?
                .take(4097)
                .read_to_end(&mut bytes)?;
            ensure!(bytes.len() <= 4096);
            runner::Outcome::harness(id, &bytes)
        } else {
            Ok(runner::Outcome::verified(id))
        }
    })
    .await?
}

#[cfg(test)]
#[tokio::test]
async fn scheduled_runtime_fixture() {
    let Some(binary) = std::env::var_os("MARKOV_BIN") else {
        return;
    };
    let home = tempfile::tempdir().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let root = home.path();
    for name in [
        ".local/bin",
        ".pi/agent/bin",
        ".local/share/pi-node/v22.19.0/bin",
    ] {
        fs::create_dir_all(root.join(name)).unwrap();
    }
    for (file, value) in [
        (".pi/agent/bin/pi", "1.11.0"),
        (".local/share/pi-node/v22.19.0/bin/node", "v22.19.0"),
    ] {
        fs::write(root.join(file), format!("#!/bin/sh\necho {value}\n")).unwrap();
        fs::set_permissions(root.join(file), fs::Permissions::from_mode(0o700)).unwrap();
    }
    std::os::unix::fs::symlink(root.join(".pi/agent/bin/pi"), root.join(".local/bin/pi")).unwrap();
    std::os::unix::fs::symlink("v22.19.0", root.join(".local/share/pi-node/current")).unwrap();
    let h: Host = serde_json::from_value(json!({"id":"local","name":"fixture"})).unwrap();
    let p = Catalog {
        host: h.id.clone(),
        endpoint: String::new(),
        sha256: hash(fs::read(&binary).unwrap()),
        binary: binary.into(),
        pi_local: Some(true),
        harness: false,
        lifecycle_verified: true,
    };
    let host = prepare(&p, &h, dir.path()).unwrap();
    let mut cmd = cli_command(dir.path(), &host, h).unwrap();
    cmd.env("HOME", root).env("PATH", "/usr/bin:/bin");
    run_cli(dir, cmd, false).await.unwrap();
}

#[cfg(test)]
#[tokio::test]
async fn scheduled_harness_fixture() {
    let Some(binary) = std::env::var_os("MARKOV_BIN") else {
        return;
    };
    let home = tempfile::tempdir().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let root = home.path();
    let executable = |name: &str, body: &str| {
        let path = root.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
        fs::set_permissions(path, fs::Permissions::from_mode(0o700)).unwrap();
    };
    executable(
        ".local/share/claude/versions/1.0.0",
        "echo '1.0.0 (Claude Code)'",
    );
    executable(
        ".local/lib/node_modules/@openai/codex/bin/codex.js",
        "echo 'codex-cli 0.1.0'",
    );
    fs::write(
        root.join(".local/lib/node_modules/@openai/codex/package.json"),
        r#"{"name":"@openai/codex","bin":{"codex":"bin/codex.js"}}"#,
    )
    .unwrap();
    executable(".local/bin/npm", "echo '\"0.1.0\"'");
    executable(".pi/agent/bin/pi", "echo 1.11.0");
    executable(".local/share/pi-node/v22.19.0/bin/node", "echo v22.19.0");
    fs::create_dir_all(root.join(".pi/agent/install")).unwrap();
    fs::write(
        root.join(".pi/agent/install/managed-install.json"),
        r#"{"kind":"pi-managed-install"}"#,
    )
    .unwrap();
    for (target, link) in [
        (".local/share/claude/versions/1.0.0", ".local/bin/claude"),
        (
            ".local/lib/node_modules/@openai/codex/bin/codex.js",
            ".local/bin/codex",
        ),
        (".pi/agent/bin/pi", ".local/bin/pi"),
        (
            ".local/share/pi-node/v22.19.0",
            ".local/share/pi-node/current",
        ),
    ] {
        std::os::unix::fs::symlink(root.join(target), root.join(link)).unwrap();
    }
    let h: Host = serde_json::from_value(json!({"id":"local","name":"fixture"})).unwrap();
    let p = Catalog {
        host: h.id.clone(),
        endpoint: String::new(),
        sha256: hash(fs::read(&binary).unwrap()),
        binary: binary.into(),
        pi_local: Some(true),
        harness: true,
        lifecycle_verified: true,
    };
    let host = prepare(&p, &h, dir.path()).unwrap();
    let mut cmd = cli_command(dir.path(), &host, h).unwrap();
    cmd.env("HOME", root).env("PATH", "/usr/bin:/bin");
    let result = json!(run_cli(dir, cmd, true).await.unwrap());
    assert_eq!(result["outcome"], "finished", "{result}");
    assert_eq!(result["harnesses"]["pi"]["after"], "1.11.0");
    assert_eq!(result["harnesses"]["claude"]["after"], "1.0.0");
    assert_eq!(result["harnesses"]["codex"]["after"], "0.1.0");
}
