//! One independent, bounded worker. No catch-up, retries, or operator-watch writes.
use super::*;

pub(crate) fn recover(c: &mut Connection) -> Result<(), ApiError> {
    let rows = {
        let mut stmt=c.prepare("SELECT id,data FROM schedule_runs WHERE phase='claimed' AND id IN (SELECT id FROM managed_jobs)").map_err(db)?;
        stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(db)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(db)?
    };
    for (id, raw) in rows {
        finish_job(c, &id, decode(raw)?, Outcome::unavailable("interrupted"))?;
    }
    Ok(())
}

fn take(c: &mut Connection, at: i64) -> Result<Option<(Job, Schedule, Run)>, ApiError> {
    let tx = c.transaction().map_err(db)?;
    let row:Option<(String,String,i64)>=tx.query_row("SELECT j.data,s.data,s.next_at FROM schedules s JOIN managed_jobs j ON j.id=s.id WHERE s.next_at<=? AND json_extract(s.data,'$.enabled')=1 AND NOT EXISTS(SELECT 1 FROM schedule_runs r WHERE r.id=s.id AND r.phase='claimed') ORDER BY s.next_at,s.id LIMIT 1",[at],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional().map_err(db)?;
    let Some((j, cfg, due)) = row else {
        return Ok(None);
    };
    let job: Job = decode(j)?;
    let pins = json!({"operation":OP,"markov_revision":REV.trim(),"definition_sha256":job.sha256,"parameters":job.definition.parameters});
    Ok(claim_occurrence(tx, decode(cfg)?, due, at, Some(pins))?.map(|(cfg, r)| (job, cfg, r)))
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Outcome {
    outcome: String,
    reason: String,
    started: bool,
    exception: bool,
    run_id: Option<Uuid>,
}
impl Outcome {
    fn unavailable(reason: &str) -> Self {
        Self {
            outcome: "unknown".into(),
            reason: reason.into(),
            started: false,
            exception: true,
            run_id: None,
        }
    }
    fn parse(bytes: &[u8]) -> Checked<Self> {
        let v: Self = serde_json::from_slice(bytes)?;
        ensure!(v.started == v.run_id.is_some());
        ensure!(matches!(
            (
                v.outcome.as_str(),
                v.reason.as_str(),
                v.exception,
                v.started
            ),
            ("finished", "complete", false, true)
                | ("skipped", "busy", false, false)
                | ("failed", "collection", true, true)
                | (
                    "failed",
                    "health" | "status" | "trigger_rejected" | "database_busy" | "dispatch",
                    true,
                    false
                )
                | (
                    "unknown",
                    "activity_unavailable" | "unsupported_lifecycle" | "trigger_uncertain",
                    true,
                    false
                )
                | (
                    "unknown",
                    "deadline" | "poll_uncertain" | "status_unverified" | "run_changed",
                    true,
                    true
                )
        ));
        Ok(v)
    }
}

fn finish_job(c: &mut Connection, id: &str, mut r: Run, result: Outcome) -> Result<(), ApiError> {
    let tx = c.transaction().map_err(db)?;
    let old: Option<String> = tx
        .query_row("SELECT incident FROM managed_jobs WHERE id=?", [id], |r| {
            r.get(0)
        })
        .map_err(db)?;
    let mut incident = old.clone();
    let receipt = r
        .workflow
        .as_mut()
        .ok_or_else(|| bad("Missing workflow receipt"))?;
    if result.exception && old.as_deref() != Some(&result.reason) {
        let exceptions = json!([{"target":OP,"reasons":[result.reason]}]);
        receipt.event_recorded =
            crate::wakes::workflow_exception(&tx, id, r.due, receipt.id, exceptions)?;
        if receipt.event_recorded {
            incident = Some(result.reason.clone());
        }
    } else if !result.exception {
        incident = None
    }
    tx.execute(
        "UPDATE managed_jobs SET incident=? WHERE id=?",
        params![incident, id],
    )
    .map_err(db)?;
    receipt.result_sha256 = Some(hash(checked(&result)?));
    receipt.job_digest = Some(json!(result));
    r.phase = match result.outcome.as_str() {
        "unknown" => "uncertain",
        other => other,
    }
    .into();
    r.note = format!("Observatory · {} · {}", result.outcome, result.reason);
    r.progress.ended = Some(now());
    if tx.execute("UPDATE schedule_runs SET phase=?, data=? WHERE id=? AND due=? AND phase='claimed' AND json_extract(data,'$.workflow.id')=?",params![r.phase,checked(&r)?,id,r.due,r.workflow.as_ref().map(|v|v.id.to_string())]).map_err(db)?!=1{return Err(conflict("Occurrence already settled"))}
    tx.commit().map_err(db)
}

async fn dispatch(s: &AppState, job: Job, cfg: &Schedule, run: &Run) -> Checked<Outcome> {
    // One trigger-capable step. Each subsequent short Markov process can
    // only poll that UUID. The monotonic deadline includes reconnect time.
    let budget = u64::from(job.definition.parameters.poll_seconds);
    let deadline = tokio::time::Instant::now() + Duration::from_secs(budget);
    let mut previous: Option<Outcome> = None;
    for _ in 0..budget.div_ceil(80) {
        let remaining = deadline
            .saturating_duration_since(tokio::time::Instant::now())
            .as_secs();
        if previous.is_some() && remaining < 10 {
            break;
        }
        let resume = previous.as_ref().and_then(|v| v.run_id);
        let seconds = if previous.is_none() {
            budget.min(90)
        } else {
            remaining.min(90)
        };
        let attempt = step(s, &job, cfg, run, resume, seconds);
        let result = tokio::time::timeout_at(deadline + Duration::from_secs(40), attempt).await;
        match result {
            Ok(Ok(v)) if resume.is_none() || resume == v.run_id => {
                if v.reason != "deadline" {
                    return Ok(v);
                }
                ensure!(v.run_id.is_some());
                previous = Some(v);
            }
            _ => {
                if let Some(mut v) = previous {
                    v.reason = "poll_uncertain".into();
                    return Ok(v);
                }
                anyhow::bail!("dispatch unverified");
            }
        }
    }
    previous.ok_or_else(|| anyhow::anyhow!("no poll result"))
}

async fn step(
    s: &AppState,
    job: &Job,
    cfg: &Schedule,
    run: &Run,
    resume: Option<Uuid>,
    seconds: u64,
) -> Checked<Outcome> {
    let p = catalog(s).await.ok_or_else(|| anyhow::anyhow!("policy"))?;
    ensure!(
        p.lifecycle_verified
            && job
                .definition
                .bind(&p)
                .is_ok_and(|j| j.sha256 == job.sha256)
            && cfg.endpoint == p.endpoint
            && cfg.fields.host == p.host
    );
    let h = s
        .registry
        .get(&p.host)
        .await
        .map_err(|_| anyhow::anyhow!("host"))?
        .config
        .clone();
    ensure!(crate::attention::scope(&h, "", "", "").0 == p.endpoint);
    let dir = tempfile::Builder::new()
        .prefix("job-")
        .tempdir_in(s.runtime.path())?;
    let target = h.clone();
    let before = checked(&p).map_err(|_| anyhow::anyhow!("pin"))?;
    let (dir, host) = tokio::task::spawn_blocking(move || -> Checked<_> {
        let (user, host) = prepare_cli(&p.binary, &p.sha256, &target, dir.path())?;
        let program = PROGRAM.replace("POLL_SECONDS = 90", &format!("POLL_SECONDS = {seconds}"));
        let program = if let Some(id) = resume {
            let (pre, post) = program
                .split_once("RESUME = None")
                .ok_or_else(|| anyhow::anyhow!("missing continuation"))?;
            format!("{pre}RESUME = \"{id}\"{post}")
        } else {
            program
        };
        let yaml = YAML
            .replace("__USER__", &user)
            .replace("__HOST__", &json!(host).to_string())
            .replace("__COLLECTOR__", &json!(program).to_string());
        fs::write(dir.path().join("watch.yaml"), yaml)?;
        let ssh = dir.path().join("ssh");
        fs::write(&ssh, LOOKUP)?;
        fs::set_permissions(ssh, fs::Permissions::from_mode(0o700))?;
        Ok((dir, host.to_owned()))
    })
    .await??;
    ensure!(
        catalog(s)
            .await
            .is_some_and(|p| checked(&p).is_ok_and(|v| v == before))
            && (resume.is_some() || now() - run.due <= 90)
            && !*s.shutdown.borrow()
    );
    let path = dir.path();
    let mut cmd = cli_command(path, &host, h)?;
    cmd.args([
        "run",
        "watch.yaml",
        "--state-store",
        "state.db",
        "--max-output",
        "16KB",
    ])
    .stdin(Stdio::null())
    .stdout(Stdio::null())
    .stderr(Stdio::null())
    .kill_on_drop(true);
    let mut child = cmd.spawn()?;
    let status = tokio::time::timeout(Duration::from_secs(130), child.wait()).await??;
    ensure!(status.success());
    let mut buf = Vec::new();
    fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path.join("report.json"))?
        .take(1025)
        .read_to_end(&mut buf)?;
    ensure!(buf.len() <= 1024);
    Outcome::parse(&buf)
}

pub(crate) async fn worker(s: Arc<AppState>) {
    let mut stop = s.shutdown.subscribe();
    loop {
        if *stop.borrow() {
            break;
        }
        match s.board.with(|c| take(c, now())).await {
            Ok(Some((job, cfg, mut r))) => {
                r.progress.started = Some(now());
                let result = dispatch(&s, job, &cfg, &r)
                    .await
                    .unwrap_or_else(|_| Outcome::unavailable("dispatch_unverified"));
                if s.board
                    .with(move |c| finish_job(c, &cfg.id, r, result))
                    .await
                    .is_err()
                {
                    tracing::warn!("Managed job receipt unavailable. Inspect before resuming.")
                }
            }
            Ok(None) => {}
            Err(_) => tracing::warn!("Managed job claim unavailable"),
        }
        tokio::select! {_=stop.changed()=>break,_=tokio::time::sleep(Duration::from_secs(5))=>{}}
    }
}

#[cfg(test)]
#[path = "jobs_tests.rs"]
mod tests;
