use super::*;
fn fixture() -> (Connection, Catalog, Mutation) {
    let c = Connection::open_in_memory().unwrap();
    crate::schedules::init(&c).unwrap();
    crate::decisions::init(&c).unwrap();
    crate::signals::init(&c).unwrap();
    let p = Catalog {
        host: "lab".into(),
        endpoint: "a".repeat(64),
        binary: "/tmp/test".into(),
        sha256: "b".repeat(64),
        lifecycle_verified: true,
    };
    let d = Definition {
        name: "Collection".into(),
        operation: OP.into(),
        machine: p.host.clone(),
        timing: Timing::Cron {
            expression: "47 * * * *".into(),
            timezone: "America/New_York".into(),
        },
        singleton: true,
        parameters: Parameters { poll_seconds: 60 },
    };
    let m = Mutation {
        action: Change::Create,
        operation_id: Uuid::new_v4(),
        id: Uuid::new_v4(),
        revision: 0,
        instance: "one".into(),
        sha256: Some(d.bind(&p).unwrap().sha256),
        definition: Some(d),
        decision: None,
    };
    (c, p, m)
}
fn submit(c: &mut Connection, p: &Catalog, m: &Mutation, at: i64) -> Result<Value, ApiError> {
    let tx = c.transaction().unwrap();
    let v = apply(&tx, m, Some(p), json!("fixture"), at)?;
    tx.commit().unwrap();
    Ok(v)
}
fn request(c: &mut Connection, p: &Catalog, m: &mut Mutation) {
    let first = submit(c, p, m, now()).unwrap();
    assert_eq!(first["after"]["enabled"], false);
    assert!(first["after"]["next_at"].is_null());
    assert_eq!(submit(c, p, m, now()).unwrap(), first);
    m.revision = 1;
    m.action = Change::RequestEnable;
    m.definition = None;
    assert!(submit(c, p, m, now()).is_err());
    m.operation_id = Uuid::new_v4();
    let v = submit(c, p, m, now()).unwrap();
    m.decision = Some(serde_json::from_value(v["decision"].clone()).unwrap());
    m.action = Change::Enable;
    m.operation_id = Uuid::new_v4();
}
#[test]
fn bound_once_and_recoverable() {
    let (mut c, p, mut m) = fixture();
    request(&mut c, &p, &mut m);
    assert!(submit(&mut c, &p, &m, now()).is_err());
    crate::decisions::test_job_answer(&mut c, m.decision.unwrap(), "Enable this schedule");
    assert!(submit(&mut c, &p, &m, now() + 86401).is_err());
    let mut changed = p.clone();
    changed.sha256 = "c".repeat(64);
    assert!(submit(&mut c, &changed, &m, now()).is_err());
    let v = submit(&mut c, &p, &m, now()).unwrap();
    assert_eq!(v["after"]["enabled"], true);
    assert_eq!(lookup(&c, m.operation_id).unwrap().unwrap().1, v);
    assert_eq!(submit(&mut c, &p, &m, now()).unwrap(), v);
    m.operation_id = Uuid::new_v4();
    assert!(submit(&mut c, &p, &m, now()).is_err());
    let due = v["after"]["next_at"].as_i64().unwrap();
    assert!(crate::schedules::claim(&mut c, due).unwrap().is_none());
    let (_, _, r) = take(&mut c, due).unwrap().unwrap();
    assert!(take(&mut c, due + 3600).unwrap().is_none());
    m.action = Change::Pause;
    m.revision = 2;
    m.sha256 = None;
    m.decision = None;
    let v = submit(&mut c, &p, &m, now()).unwrap();
    assert!(v["after"]["next_at"].is_null());
    finish_job(&mut c, &m.id.to_string(), r, Outcome::unavailable("lost")).unwrap();
    assert!(take(&mut c, due + 3600).unwrap().is_none());
}
#[test]
fn stale_declined_and_unverified() {
    let (mut c, mut p, mut m) = fixture();
    p.lifecycle_verified = false;
    assert!(submit(&mut c, &p, &m, now()).is_err());
    p.lifecycle_verified = true;
    let d = m.definition.clone();
    request(&mut c, &p, &mut m);
    crate::decisions::test_job_answer(&mut c, m.decision.unwrap(), "Keep paused");
    assert!(submit(&mut c, &p, &m, now()).is_err());
    m.action = Change::Update;
    m.definition = d;
    m.decision = None;
    assert_eq!(
        submit(&mut c, &p, &m, now()).unwrap()["after"]["revision"],
        2
    );
    m.operation_id = Uuid::new_v4();
    assert!(submit(&mut c, &p, &m, now()).is_err());
}
#[test]
fn incidents_rearm_only_on_recovery() {
    let (mut c, p, mut m) = fixture();
    request(&mut c, &p, &mut m);
    crate::decisions::test_job_answer(&mut c, m.decision.unwrap(), "Enable this schedule");
    let t = submit(&mut c, &p, &m, now()).unwrap()["after"]["next_at"]
        .as_i64()
        .unwrap();
    let policy = json!({"owner":{"key":"a","host":"local","instance":"one","name":"CC-coordinator","conversation":"x","pane":"%1"},"revision":1,"paused":false,"workers":[],"reason":""});
    c.execute("INSERT INTO wake_policy VALUES(1,?)", [policy.to_string()])
        .unwrap();
    for i in 0..4 {
        let (_, _, r) = take(&mut c, t + i * 3600).unwrap().unwrap();
        let outcome = if i == 2 {
            Outcome::parse(
                br#"{"outcome":"skipped","reason":"busy","exception":false,"started":false}"#,
            )
            .unwrap()
        } else {
            Outcome::unavailable("timeout")
        };
        finish_job(&mut c, &m.id.to_string(), r, outcome).unwrap();
    }
    let count: i64 = c
        .query_row(
            "SELECT COUNT(*) FROM wake_inbox WHERE kind='workflow.exception'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(count, 2);
}
#[test]
fn invalid_definition_or_report() {
    let (_, p, m) = fixture();
    let d = m.definition.unwrap();
    for (k, v) in [
        ("command", json!("x")),
        ("token", json!("x")),
        ("parameters", json!({"url":"x"})),
    ] {
        let mut raw = json!(d);
        raw[k] = v;
        assert!(serde_json::from_value::<Definition>(raw).is_err())
    }
    for (k, v) in [
        ("operation", json!("shell")),
        ("machine", json!("other")),
        ("singleton", json!(false)),
        ("parameters", json!({"poll_seconds":0})),
        ("parameters", json!({"poll_seconds":1801})),
    ] {
        let mut raw = json!(d);
        raw[k] = v;
        assert!(
            serde_json::from_value::<Definition>(raw)
                .unwrap()
                .bind(&p)
                .is_err()
        )
    }
    assert!(
        Outcome::parse(
            br#"{"outcome":"finished","reason":"complete","started":true,"exception":false}"#
        )
        .is_err()
    );
}

#[test]
fn crash_fences_the_claim_and_keeps_next_slot() {
    let (mut c, p, mut m) = fixture();
    request(&mut c, &p, &mut m);
    crate::decisions::test_job_answer(&mut c, m.decision.unwrap(), "Enable this schedule");
    let t = submit(&mut c, &p, &m, now()).unwrap()["after"]["next_at"]
        .as_i64()
        .unwrap();
    assert!(take(&mut c, t).unwrap().is_some());
    super::recover(&mut c).unwrap();
    assert!(take(&mut c, t).unwrap().is_none());
    let phase: String = c
        .query_row("SELECT phase FROM schedule_runs", [], |r| r.get(0))
        .unwrap();
    assert_eq!(phase, "uncertain");
    assert!(take(&mut c, t + 3600).unwrap().is_some());
}

#[test]
fn browser_edits_require_paused_revision_and_invalidate_old_approval() {
    let (mut c, p, mut m) = fixture();
    let mut d = m.definition.clone().unwrap();
    request(&mut c, &p, &mut m);
    crate::decisions::test_job_answer(&mut c, m.decision.unwrap(), "Enable this schedule");
    d.parameters.poll_seconds = 1800;
    let mut change = Mutation {
        action: Change::Update,
        operation_id: Uuid::new_v4(),
        id: m.id,
        revision: 1,
        instance: "human-ui".into(),
        sha256: Some(d.bind(&p).unwrap().sha256),
        definition: Some(d),
        decision: None,
    };
    let tx = c.transaction().unwrap();
    let saved = apply_paused(&tx, &change, Some(&p)).unwrap();
    assert_eq!(saved["after"]["enabled"], false);
    assert_eq!(saved["after"]["revision"], 2);
    assert_eq!(saved["actor"]["name"], "human");
    assert_eq!(apply_paused(&tx, &change, Some(&p)).unwrap(), saved);
    change.operation_id = Uuid::new_v4();
    assert!(apply_paused(&tx, &change, Some(&p)).is_err());
    assert!(apply_paused(&tx, &m, Some(&p)).is_err());
    assert_eq!(
        tx.query_row("SELECT count(*) FROM job_approval", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        0
    );
    tx.commit().unwrap();
    assert!(submit(&mut c, &p, &m, now()).is_err());
    let (mut c, p, mut m) = fixture();
    request(&mut c, &p, &mut m);
    crate::decisions::test_job_answer(&mut c, m.decision.unwrap(), "Enable this schedule");
    submit(&mut c, &p, &m, now()).unwrap();
    change.id = m.id;
    change.revision = 2;
    assert!(apply_paused(&c, &change, Some(&p)).is_err());
}
