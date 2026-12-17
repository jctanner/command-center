//! One private operator manifest owns the recurring slot. The agent timer
//! must already be paused. This worker never changes or launches the fallback.
use super::*;

pub(super) fn fallback(c: &Connection, p: &Policy) -> Result<Schedule, ApiError> {
    let id = p
        .fallback
        .ok_or_else(|| bad("Missing fallback"))?
        .to_string();
    let cfg = read_schedule(c, &id)?;
    let pending:bool=c.query_row(
        "SELECT EXISTS(SELECT 1 FROM schedule_runs WHERE id=? AND phase IN ('claimed','attempted','uncertain','launched'))",
        [id],|r| r.get(0)).map_err(db)?;
    if pending
        || cfg.fields.enabled
        || cfg.retired
        || cfg.fields.execution.is_some()
        || cfg.fields.host != p.host
        || cfg.endpoint != p.endpoint
    {
        return Err(conflict(
            "Expected a paused, drained agent fallback on the same endpoint",
        ));
    }
    Ok(cfg)
}

pub(super) fn prune(
    tx: &Connection,
    id: &str,
    sources: &BTreeMap<String, String>,
    targets: &BTreeMap<String, u32>,
    execution: &Option<Execution>,
) -> Result<(), ApiError> {
    let Execution::Workflow {
        sources: new,
        targets: owners,
        ..
    } = execution.as_ref().unwrap();
    if let Some(raw) = tx
        .query_row(
            "SELECT data FROM workflow_baseline WHERE schedule=?",
            [id],
            |r| r.get::<_, String>(0),
        )
        .optional()
        .map_err(db)?
    {
        let mut saved: BTreeMap<String, Baseline> = decode(raw)?;
        saved.retain(|k, _| {
            new.contains_key(k) && sources.get(k) == new.get(k) && targets.get(k) == owners.get(k)
        });
        tx.execute(
            "UPDATE workflow_baseline SET data=? WHERE schedule=?",
            params![checked(&saved)?, id],
        )
        .map_err(db)?;
    }
    Ok(())
}

fn register(c: &mut Connection, p: &Policy) -> Result<i64, ApiError> {
    let tx = c.transaction().map_err(db)?;
    tx.execute(
        "DELETE FROM workflow_lists WHERE schedule=? AND policy<>?",
        params![p.id.to_string(), definition::scope(p)],
    )
    .map_err(db)?;
    let (effective, _) = definition::active(&tx, p)?;
    let p = &effective;
    let mut cfg = p.schedule();
    cfg.fields.title = fallback(&tx, p)?.fields.title;
    cfg.fields.timing = Timing::Cron {
        expression: "5 * * * *".into(),
        timezone: "America/New_York".into(),
    };
    let prior: Option<String> = tx
        .query_row("SELECT data FROM schedules WHERE id=?", [&cfg.id], |r| {
            r.get(0)
        })
        .optional()
        .map_err(db)?;
    if let Some(data) = prior {
        let old: Schedule = decode(data)?;
        let Some(Execution::Workflow {
            fallback,
            sources,
            targets,
            ..
        }) = old.fields.execution
        else {
            return Err(conflict("Schedule UUID occupied"));
        };
        if fallback != p.fallback || cfg.endpoint != old.endpoint || old.retired {
            return Err(conflict("Watch identity changed"));
        }
        prune(&tx, &cfg.id, &sources, &targets, &cfg.fields.execution)?;
        cfg.revision = old.revision + 1;
    }
    let last: Option<i64> = tx
        .query_row(
            "SELECT max(due) FROM schedule_runs WHERE id=?",
            [&cfg.id],
            |r| r.get(0),
        )
        .map_err(db)?;
    let due = match last {
        None => p.slot,
        Some(at) => p.slot.max(
            cfg.fields
                .timing
                .next(at)?
                .ok_or_else(|| bad("No watch slot"))?,
        ),
    };
    tx.execute("INSERT INTO schedules VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,next_at=excluded.next_at,data=excluded.data",
        params![cfg.id,cfg.revision,due,checked(&cfg)?]).map_err(db)?;
    tx.commit().map_err(db)?;
    Ok(due)
}

fn claim_hour(c: &mut Connection, p: &Policy, at: i64) -> Result<Option<Run>, ApiError> {
    let tx = c.transaction().map_err(db)?;
    fallback(&tx, p)?;
    let id = p.id.to_string();
    let cfg = read_schedule(&tx, &id)?;
    let due: Option<i64> = tx
        .query_row("SELECT next_at FROM schedules WHERE id=?", [&id], |r| {
            r.get(0)
        })
        .map_err(db)?;
    if due != Some(p.slot)
        || at < p.slot
        || !cfg.fields.enabled
        || cfg.retired
        || cfg.endpoint != p.endpoint
        || checked(&cfg.fields.execution)? != checked(&p.schedule().fields.execution)?
    {
        return Err(conflict("Operator watch changed"));
    }
    Ok(claim_occurrence(tx, cfg, p.slot, at, Some(p.pins()))?.map(|(_, r)| r))
}

pub(super) async fn worker(s: Arc<AppState>, p: Arc<Policy>) {
    let mut stop = s.shutdown.subscribe();
    let policy = p.clone();
    let Ok(mut due) = s.board.with(move |c| register(c, &policy)).await else {
        tracing::warn!("Markov watch disabled. Check fallback, endpoint and manifest.");
        return;
    };
    while !*stop.borrow() {
        if now() < due {
            tokio::select! {_=stop.changed()=>return,_=tokio::time::sleep(Duration::from_secs(1))=>{}}
            continue;
        }
        let slot = Arc::new(Policy {
            slot: due,
            ..(*p).clone()
        });
        let policy = slot.clone();
        let at = now();
        let Ok((claim, slot)) = s
            .board
            .with(move |c| {
                let (effective, _) = definition::active(c, &policy)?;
                Ok((claim_hour(c, &effective, at)?, Arc::new(effective)))
            })
            .await
        else {
            tracing::warn!("Markov watch stopped. Check slot and fallback.");
            return;
        };
        if let Some(run) = claim {
            run_claim(s.clone(), slot, run).await;
        }
        let id = p.id.to_string();
        let Ok(next) = s
            .board
            .with(move |c| {
                c.query_row("SELECT next_at FROM schedules WHERE id=?", [id], |r| {
                    r.get(0)
                })
                .map_err(db)
            })
            .await
        else {
            tracing::warn!("Markov watch cannot read next slot");
            return;
        };
        due = next;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> (Connection, Policy) {
        let db = Connection::open_in_memory().unwrap();
        init(&db).unwrap();
        crate::signals::init(&db).unwrap();
        crate::wakes::init(&db).unwrap();
        crate::wakes::tests::bind_replay(&db);
        let mut p = super::super::tests::policy();
        p.approval = "hourly-read-only-watch".into();
        p.fallback = Some(Uuid::new_v4());
        p.slot = 1770001500;
        p.validate().unwrap();
        let mut fallback = p.schedule();
        fallback.fields.execution = None;
        fallback.fields.provider = "pi".into();
        fallback.id = p.fallback.unwrap().to_string();
        fallback.fields.enabled = false;
        db.execute(
            "INSERT INTO schedules VALUES(?,1,NULL,?)",
            params![fallback.id, checked(&fallback).unwrap()],
        )
        .unwrap();
        (db, p)
    }

    #[test]
    fn cannot_take_over_an_active_or_undrained_fallback() {
        let (mut db, mut p) = fixture();
        let key = p.fallback.unwrap().to_string();
        db.execute(
            "UPDATE schedules SET data=json_set(data,'$.enabled',json('true'))",
            [],
        )
        .unwrap();
        assert!(register(&mut db, &p).is_err());
        db.execute(
            "UPDATE schedules SET data=json_set(data,'$.enabled',json('false'))",
            [],
        )
        .unwrap();
        db.execute(
            "INSERT INTO schedule_runs VALUES(?,1,'launched','{}')",
            [&key],
        )
        .unwrap();
        assert!(register(&mut db, &p).is_err());
        db.execute("UPDATE schedule_runs SET phase='finished'", [])
            .unwrap();
        register(&mut db, &p).unwrap();
        assert!(claim(&mut db, p.slot).unwrap().is_none());
        p.targets[0].number += 1;
        assert!(claim_hour(&mut db, &p, p.slot).is_err());
        p.targets[0].number -= 1;
        assert!(claim_hour(&mut db, &p, p.slot + 91).unwrap().is_none());
        assert!(claim_hour(&mut db, &p, p.slot + 91).is_err());
        assert!(!read_schedule(&db, &key).unwrap().fields.enabled);
    }

    #[test]
    fn recurring_baseline_survives_restart_and_routes_only_new_exceptions() {
        let (mut db, mut p) = fixture();
        let id = p.id.to_string();
        for (i, checks) in ["passed", "failed", "failed", "failed"].iter().enumerate() {
            if i == 3 {
                p.targets[0].number += 1;
            }
            recover(&mut db).unwrap();
            if i > 0 {
                assert!(!read_schedule(&db, &id).unwrap().fields.enabled);
            }
            assert_eq!(register(&mut db, &p).unwrap(), p.slot);
            let run = claim_hour(&mut db, &p, p.slot).unwrap().unwrap();
            let data = json!({"slot":p.slot,"version":1,"rows":[{"target":"alpha","head":"aa111111","state":"open","queue":false,"checks":checks,"reviews":[],"comments":[],"bots":[]}]});
            let report = parse(&serde_json::to_vec(&data).unwrap()).unwrap();
            let saved = import(&mut db, &id, run.workflow.unwrap().id, report)
                .unwrap()
                .workflow
                .unwrap();
            assert_eq!(saved.event_recorded, i == 1 || i == 3);
            assert_eq!(saved.pins, Some(p.pins()));
            assert_eq!(
                saved.digest[0].changes.iter().any(|v| v == "baseline"),
                i == 0 || i == 3
            );
            assert!(claim_hour(&mut db, &p, p.slot).is_err());
            p.slot += 3600;
        }
        let count: i64 = db
            .query_row(
                "SELECT count(*) FROM wake_inbox WHERE kind='workflow.exception'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(count, 2);
    }
    #[test]
    fn hourly_selection_is_guarded_persistent_and_receipted() {
        use definition::{Change::*, change};
        let (mut db, mut p) = fixture();
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path();
        p.targets.push(Target {
            target: "beta".into(),
            number: 11,
            ..p.targets[0].clone()
        });
        register(&mut db, &p).unwrap();
        let draft = p.drafts(home).unwrap().join("targets.json");
        let preview = || Preview { revision: 1 };
        let original = p.pins();
        for invalid in [
            json!([]),
            json!([p.targets[0], p.targets[0]]),
            json!([{"target":"alpha","repo":"sample/repo","ticket":1,"number":99}]),
            json!([{"target":"alpha","repo":"other/repo","ticket":1,"number":10}]),
            json!([{"target":"alpha","repo":"sample/repo","ticket":1,"number":10,"command":"extra"}]),
        ] {
            fs::write(&draft, invalid.to_string()).unwrap();
            assert!(change(&mut db, &p, home, preview()).is_err());
        }
        let write = |i: usize| fs::write(&draft, json!([p.targets[i]]).to_string()).unwrap();
        write(0);
        let result = change(&mut db, &p, home, preview()).unwrap();
        let apply = || Apply {
            revision: 1,
            sha256: result["sha256"].as_str().unwrap().into(),
        };
        write(1);
        assert!(change(&mut db, &p, home, apply()).is_err());
        write(0);
        change(&mut db, &p, home, apply()).unwrap();
        assert!(change(&mut db, &p, home, apply()).is_err());
        recover(&mut db).unwrap();
        assert_eq!(register(&mut db, &p).unwrap(), p.slot);
        let (active, _) = definition::active(&db, &p).unwrap();
        assert_eq!(active.targets.len(), 1);
        let run = claim_hour(&mut db, &active, p.slot).unwrap().unwrap();
        assert_eq!(
            run.workflow.unwrap().pins.unwrap()["targets_sha256"],
            result["sha256"]
        );
        let rollback = || Rollback {
            revision: 3,
            sha256: original["targets_sha256"].as_str().unwrap().into(),
        };
        assert!(change(&mut db, &p, home, rollback()).is_err());
        db.execute("UPDATE schedule_runs SET phase='finished'", [])
            .unwrap();
        change(&mut db, &p, home, rollback()).unwrap();
        assert_eq!(definition::active(&db, &p).unwrap().0.pins(), original);
    }
}
