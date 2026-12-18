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

    #[test]
    fn guarded_watch_operations() {
        let (mut c, mut p) = fixture();
        p.watch_repositories
            .extend(["github.com/sample/repo".into(), "gitlab.com/a/b/c".into()]);
        c.execute_batch("CREATE TABLE tickets(id TEXT,data TEXT);CREATE TABLE ticket_deletions(id TEXT);INSERT INTO tickets VALUES('x',json_object('number',20));").unwrap();
        register(&mut c, &p).unwrap();
        let owner = json!(crate::wakes::policy(&c).unwrap())["owner"]["instance"].clone();
        let mut body = json!({"action":"add","revision":1,"instance":owner,"operation_id":Uuid::new_v4(),"url":"https://gitlab.com/a/b/c/-/merge_requests/18","ticket":20,"note":"Follow up","until_closed":true});
        let send = |c: &mut Connection, b: &Value| {
            definition::watch::apply(c, &p, serde_json::from_value(b.clone()).unwrap())
        };
        for url in [
            "https://github.com/sample/other/pull/1",
            "https://github.com/sample/repo/pull/1?token=bad",
            "https://user@github.com/sample/repo/pull/1",
            "https://gitlab.com/a/b/c/../-/merge_requests/8",
            "https://github.com/sample/repo/pull/01",
        ] {
            let mut wrong = body.clone();
            wrong["url"] = json!(url);
            assert!(send(&mut c, &wrong).is_err());
        }
        for (field, value) in [
            ("instance", json!("stale")),
            ("revision", json!(0)),
            ("ticket", json!(21)),
            ("note", json!("{{ template }}")),
        ] {
            let mut wrong = body.clone();
            wrong[field] = value;
            assert!(send(&mut c, &wrong).is_err());
        }
        let r = send(&mut c, &body).unwrap();
        assert_eq!(r["revision"], 2);
        register(&mut c, &p).unwrap();
        assert_eq!(send(&mut c, &body).unwrap(), r);
        let (a, _) = definition::active(&c, &p).unwrap();
        let t = &a.targets[1];
        assert!(a.follow_until_closed.contains(&t.target));
        assert!(t.gitlab && t.query().get("note").is_none());
        body["revision"] = json!(3);
        assert!(send(&mut c, &body).is_err());
        body["operation_id"] = json!(Uuid::new_v4());
        assert!(send(&mut c, &body).is_err());
        let remove = json!({"action":"remove","revision":3,"instance":owner,"operation_id":Uuid::new_v4(),"url":t.url()});
        assert_eq!(send(&mut c, &remove).unwrap()["revision"], 4);
        body["revision"] = json!(4);
        body["url"] = json!("https://github.com/sample/repo/pull/22");
        assert_eq!(send(&mut c, &body).unwrap()["revision"], 5);
        let (a, _) = definition::active(&c, &p).unwrap();
        let run = claim_hour(&mut c, &a, p.slot).unwrap().unwrap();
        let remove = json!({"action":"remove","revision":5,"instance":owner,"operation_id":Uuid::new_v4(),"url":body["url"]});
        assert!(send(&mut c, &remove).is_err());
        let tx = c.transaction().unwrap();
        let report=parse(&serde_json::to_vec(&json!({"version":1,"slot":p.slot,"rows":[{"target":a.targets[1].target,"head":"abcdef12","state":"merged"}]})).unwrap()).unwrap();
        import_tx(
            &tx,
            &p.id.to_string(),
            run.workflow.unwrap().id,
            report,
            Some(&p),
        )
        .unwrap();
        tx.commit().unwrap();
        assert_eq!(definition::active(&c, &p).unwrap().0.targets.len(), 1);
    }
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
    fn opt_in_activity_and_terminal_removal_survive_restart() {
        for state in ["merged", "closed"] {
            let (mut c, mut p) = fixture();
            p.follow_until_closed.insert("alpha".into());
            assert!(p.validate().is_err());
            p.targets.push(Target {
                target: "beta".into(),
                number: 11,
                ..p.targets[0].clone()
            });
            p.validate().unwrap();
            let id = p.id.to_string();
            register(&mut c, &p).unwrap();
            for step in 0..6 {
                let run = claim_hour(&mut c, &p, p.slot).unwrap().unwrap();
                let head = if step < 2 { "aa111111" } else { "bb222222" };
                let reviews = if step < 3 {
                    json!([])
                } else {
                    json!([{"id":12,"revision":1,"verdict":"approved","author":"reviewer","at":1}])
                };
                let mut rows = json!([{"target":"beta","state":"open","checks":"passed","queue":false,"head":head,"reviews":[],"comments":[],"bots":[],"commits":[{"head":head,"at":1}]}]);
                if step != 1 {
                    rows.as_array_mut().unwrap().push(json!({"target":"alpha","state":if step==5{state}else{"open"},"checks":"passed","queue":false,"head":head,"reviews":reviews,"comments":[],"bots":[],"commits":[{"head":head,"at":1}]}));
                }
                let report = parse(
                    &serde_json::to_vec(&json!({"version":1,"slot":p.slot,"rows":rows})).unwrap(),
                )
                .unwrap();
                let tx = c.transaction().unwrap();
                let r = import_tx(&tx, &id, run.workflow.unwrap().id, report, Some(&p))
                    .unwrap()
                    .workflow
                    .unwrap();
                tx.commit().unwrap();
                assert_eq!(r.event_recorded, matches!(step, 2 | 3 | 5), "step {step}");
                assert!(r.digest[1].exceptions.is_empty());
                if step == 5 {
                    assert_eq!(r.digest[0].exceptions, [state]);
                }
                p.slot += 3600;
            }
            register(&mut c, &p).unwrap();
            let (active, previous) = definition::active(&c, &p).unwrap();
            assert_eq!(active.targets.len(), 1);
            assert_eq!(active.targets[0].target, "beta");
            assert_eq!(previous.unwrap().len(), 2);
            assert!(claim_hour(&mut c, &active, p.slot).unwrap().is_some());
        }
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
