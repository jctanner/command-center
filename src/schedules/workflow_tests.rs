use super::*;
const PROFILE: &[u8] = include_bytes!("../../workflows/pr-watch/fixtures/profile.json");
const FIRST: i64 = 1770001500;
fn fixture(notify: bool) -> Connection {
    let c = Connection::open_in_memory().unwrap();
    prepare(&c, notify);
    c
}
fn prepare(c: &Connection, notify: bool) {
    let mut profile: Value = serde_json::from_slice(PROFILE).unwrap();
    if !notify {
        profile.as_object_mut().unwrap().remove("notify");
    }
    setup(c, serde_json::from_value(profile).unwrap(), FIRST).unwrap();
    crate::wakes::tests::bind_replay(c);
}
fn report(hour: i64) -> Value {
    json!({"slot":FIRST+hour*3600,"version":1,"rows":[
        {"target":"sample-a","head":"aa111111","state":"open","checks":"passed","queue":true,
        "reviews":[{"id":8,"revision":1,"verdict":"approved"}],"comments":[],"bots":[]},
        {"target":"sample-b","head":"bb222222","state":"open","checks":"pending","queue":false,
        "reviews":[],"comments":[],"bots":[]}
    ]})
}
fn parsed(v: &Value) -> Report {
    parse(&serde_json::to_vec(v).unwrap()).unwrap()
}
fn claim_id(c: &mut Connection, v: &Value) -> Uuid {
    let (_, r) = claim(c, v["slot"].as_i64().unwrap()).unwrap().unwrap();
    assert!(r.launch_id.is_none() && !r.close_when_done);
    r.workflow.unwrap().id
}
fn take(c: &mut Connection, v: &Value) -> Receipt {
    let id = claim_id(c, v);
    import(c, OFFLINE_ID, id, parsed(v))
        .unwrap()
        .workflow
        .unwrap()
}
fn count(c: &Connection) -> usize {
    c.query_row(
        "SELECT count(*) FROM wake_inbox WHERE ack IS NULL",
        [],
        |r| r.get(0),
    )
    .unwrap()
}

#[test]
fn baseline_no_change_and_merged_are_quiet_even_with_watch_all() {
    let mut c = fixture(true);
    let r = take(&mut c, &report(0));
    assert_eq!(r.digest[0].changes, ["baseline"]);
    let mut next = report(1);
    next["rows"].as_array_mut().unwrap().reverse();
    let r = take(&mut c, &next);
    assert!(
        r.digest
            .iter()
            .all(|e| e.changes.is_empty() && e.exceptions.is_empty())
    );
    let mut merged = report(2);
    merged["rows"][0]["state"] = json!("merged");
    merged["rows"][0]["queue"] = json!(false);
    let r = take(&mut c, &merged);
    assert_eq!(r.digest[0].changes, ["merged"]);
    assert_eq!(count(&c), 0);
}

#[test]
fn head_scopes_bot_results_and_exceptions_coalesce_only_on_opt_in() {
    for enabled in [false, true] {
        let mut c = fixture(enabled);
        take(&mut c, &report(0));
        let mut change = report(1);
        change["rows"][0]["head"] = json!("cc333333");
        change["rows"][0]["bots"] = json!([{"id":1,"revision":1,"head":"aa111111","verdict":"changes_requested","findings":3}]);
        change["rows"][1]["checks"] = json!("failed");
        let r = take(&mut c, &change);
        assert_eq!(r.digest[0].exceptions, ["head_changed"]);
        assert_eq!(r.digest[0].gaps, ["bots"]);
        assert_eq!(r.digest[1].exceptions, ["checks_failed"]);
        assert_eq!(r.event_recorded, enabled);
        change["slot"] = json!(FIRST + 7200);
        assert!(!take(&mut c, &change).event_recorded);
        assert_eq!(count(&c), usize::from(enabled));
        change["slot"] = json!(FIRST + 10800);
        change["rows"][0]["bots"][0]["head"] = json!("cc333333");
        assert_eq!(take(&mut c, &change).digest[0].exceptions, ["bot_findings"]);
        assert_eq!(count(&c), 2 * usize::from(enabled));
    }
}

#[test]
fn incomplete_fields_and_expired_login_preserve_last_good_facts() {
    let mut c = fixture(true);
    take(&mut c, &report(0));
    let mut v = report(1);
    v["rows"][0].as_object_mut().unwrap().remove("reviews");
    v["rows"][1] = json!({"target":"sample-b","error":"expired_login"});
    let r = take(&mut c, &v);
    assert_eq!(r.digest[0].gaps, ["reviews"]);
    assert_eq!(r.digest[1].gaps, ["expired_login"]);
    assert_eq!(r.digest[1].last_complete, Some(FIRST));
    v["slot"] = json!(FIRST + 7200);
    assert!(take(&mut c, &v).digest[1].changes.is_empty());
    assert_eq!(count(&c), 0);
    let mut v = report(3);
    v["rows"][0]["reviews"][0] = json!({"id":8,"revision":2,"verdict":"changes_requested"});
    let r = take(&mut c, &v);
    assert_eq!(r.digest[0].exceptions, ["review_edited"]);
    assert_eq!(r.digest[1].changes, ["coverage_restored"]);
    v["slot"] = json!(FIRST + 14400);
    v["rows"].as_array_mut().unwrap().pop();
    let r = take(&mut c, &v);
    assert_eq!(r.digest[1].gaps, ["missing_target"]);
    assert_eq!(count(&c), 1);
}

#[test]
fn restart_between_import_and_ack_preserves_one_event_and_original_receipt() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("fixture.sqlite");
    let mut c = Connection::open(&path).unwrap();
    prepare(&c, true);
    take(&mut c, &report(0));
    let mut v = report(1);
    v["rows"][0]["reviews"][0] = json!({"id":8,"revision":2,"verdict":"commented"});
    let id = take(&mut c, &v).id;
    drop(c);
    let mut c = Connection::open(path).unwrap();
    init(&c).unwrap();
    crate::wakes::init(&c).unwrap();
    let r = import(&mut c, OFFLINE_ID, id, parsed(&v)).unwrap();
    assert_eq!(r.workflow.unwrap().digest[0].exceptions, ["review_edited"]);
    assert_eq!(count(&c), 1);
    let kind: String = c
        .query_row("SELECT kind FROM wake_inbox", [], |r| r.get(0))
        .unwrap();
    assert_eq!(kind, "workflow.exception");
    crate::wakes::tests::acknowledge_replay(&c);
    import(&mut c, OFFLINE_ID, id, parsed(&v)).unwrap();
    assert_eq!(count(&c), 0);
    v["rows"][0]["checks"] = json!("failed");
    assert!(import(&mut c, OFFLINE_ID, id, parsed(&v)).is_err());
}

#[test]
fn missed_claim_is_not_importable_and_http_save_is_blocked() {
    let mut c = fixture(true);
    let cfg = read_schedule(&c, OFFLINE_ID).unwrap();
    assert!(
        validate(&Write {
            id: cfg.id,
            entry: cfg.fields,
            revision: None
        })
        .unwrap_err()
        .1
        .contains("cannot be saved through this API")
    );
    assert!(claim(&mut c, FIRST + 91).unwrap().is_none());
    let missed: Run = read_rows(&c, "SELECT data FROM schedule_runs", [])
        .unwrap()
        .pop()
        .unwrap();
    assert_eq!(missed.phase, "missed");
    assert!(
        import(
            &mut c,
            OFFLINE_ID,
            missed.workflow.unwrap().id,
            parsed(&report(0))
        )
        .is_err()
    );
    assert!(!take(&mut c, &report(1)).event_recorded);
}

#[test]
fn rejected_data_or_failed_journal_insert_cannot_advance_baseline() {
    let mut c = fixture(true);
    take(&mut c, &report(0));
    let mut v = report(1);
    v["rows"][0]["queue"] = json!(false);
    let id = claim_id(&mut c, &v);
    assert!(import(&mut c, OFFLINE_ID, Uuid::new_v4(), parsed(&v)).is_err());
    let mut foreign = v.clone();
    foreign["rows"][0]["target"] = json!("foreign");
    assert!(import(&mut c, OFFLINE_ID, id, parsed(&foreign)).is_err());
    let mut unsafe_row = v.clone();
    unsafe_row["rows"][0]["body"] = json!("fixture");
    assert!(parse(unsafe_row.to_string().as_bytes()).is_err());
    assert!(parse(&vec![0; LIMIT + 1]).is_err());
    let mut dup = v.clone();
    dup["rows"][1] = dup["rows"][0].clone();
    assert!(parse(dup.to_string().as_bytes()).is_err());
    c.execute_batch(
        "CREATE TRIGGER fail BEFORE INSERT ON wake_inbox BEGIN SELECT RAISE(ABORT,'fixture'); END;",
    )
    .unwrap();
    assert!(import(&mut c, OFFLINE_ID, id, parsed(&v)).is_err());
    c.execute_batch("DROP TRIGGER fail").unwrap();
    let r = import(&mut c, OFFLINE_ID, id, parsed(&v))
        .unwrap()
        .workflow
        .unwrap();
    assert_eq!(r.digest[0].exceptions, ["queue_dropped"]);
    assert_eq!(count(&c), 1);
}

#[test]
fn current_decision_supersedes_old_reviews_and_survives_truncation() {
    let mut c = fixture(false);
    let mut v = report(0);
    v["rows"][0]["reviews"][0]["verdict"] = json!("changes_requested");
    v["rows"][0]["review_decision"] = json!("approved");
    let b = &mut v["rows"][1];
    b["review_decision"] = json!("changes_requested");
    b["review_count"] = json!(107);
    b.as_object_mut().unwrap().remove("reviews");
    let r = take(&mut c, &v);
    assert!(r.digest[0].exceptions.is_empty());
    assert_eq!(r.digest[1].exceptions, ["changes_requested"]);
    assert_eq!(r.digest[1].gaps, ["reviews"]);
    v["slot"] = json!(FIRST + 3600);
    assert!(
        take(&mut c, &v)
            .digest
            .iter()
            .all(|item| item.exceptions.is_empty())
    );
}

#[test]
fn baseline_past_request_without_current_decision_is_not_a_new_objection() {
    let mut c = fixture(false);
    let mut v = report(0);
    v["rows"][0]["review_count"] = json!(2);
    v["rows"][0]["reviews"] = json!([
        {"id":1,"revision":1,"verdict":"changes_requested"},
        {"id":2,"revision":1,"verdict":"approved"}
    ]);
    let r = take(&mut c, &v);
    assert!(r.digest[0].exceptions.is_empty());
    assert_eq!(r.digest[0].gaps, ["review_decision"]);
    v["slot"] = json!(FIRST + 3600);
    v["rows"][0]["reviews"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id":3,"revision":1,"verdict":"changes_requested"}));
    assert_eq!(take(&mut c, &v).digest[0].exceptions, ["review_received"]);
}

#[test]
fn submitted_state_and_opinion_are_distinct_from_policy_and_head() {
    let mut c = fixture(true);
    let mut v = report(0);
    let row = &mut v["rows"][0];
    row["commits"] = json!([{"head":"aa111111","at":FIRST-6000,"author":"dev"}]);
    row["review_decision"] = json!("changes_requested");
    row["reviews"] = json!([
        {"id":6371899698u64,"revision":1,"verdict":"approved","head":"c9843fe","author":"Owner","at":FIRST-5000},
        {"id":14,"revision":2,"verdict":"commented","head":"aa111111","author":"owner","at":FIRST-3900},
        {"id":15,"revision":1,"verdict":"changes_requested","author":"other","at":FIRST-6000}
    ]);
    let r = take(&mut c, &v);
    let e = &r.digest[0];
    let reviewer = &e.reviewers["owner"];
    assert_eq!(reviewer.latest.as_ref().unwrap().id, 14);
    assert_eq!(
        reviewer.opinion.as_ref().unwrap().head.as_deref(),
        Some("c9843fe")
    );
    assert_eq!(e.exceptions, ["changes_requested"]);
    assert_eq!(e.activity.len(), 1);
    assert_eq!(e.activity[0].author.as_deref(), Some("owner"));
    v["slot"] = json!(FIRST + 3600);
    v["rows"][0]["reviews"][0]["verdict"] = json!("dismissed");
    let r = take(&mut c, &v);
    assert!(matches!(
        r.digest[0].reviewers["owner"]
            .opinion
            .as_ref()
            .unwrap()
            .verdict,
        Verdict::Dismissed
    ));
    assert!(!r.event_recorded);
}

#[test]
fn known_items_do_not_hide_new_revisions_and_only_exceptions_wake() {
    let c = Connection::open_in_memory().unwrap();
    let mut profile: Value = serde_json::from_slice(PROFILE).unwrap();
    profile["known"] = json!({"sample-a":["changes_requested/aa111111","comment/7/1"]});
    setup(&c, serde_json::from_value(profile).unwrap(), FIRST).unwrap();
    crate::wakes::tests::bind_replay(&c);
    let mut c = c;
    let mut v = report(0);
    let a = &mut v["rows"][0];
    a["commits"] = json!([{"head":"aa111111","at":FIRST-8000,"author":"dev"}]);
    a["comments"] = json!([{"id":7,"revision":1,"author":"team","at":FIRST-300}]);
    a["review_decision"] = json!("changes_requested");
    let r = take(&mut c, &v);
    assert!(r.digest[0].activity.is_empty());
    assert!(!r.event_recorded);
    v["slot"] = json!(FIRST + 3600);
    let a = &mut v["rows"][0];
    a["head"] = json!("bb222222");
    a["commits"]
        .as_array_mut()
        .unwrap()
        .push(json!({"head":"bb222222","at":FIRST+45,"author":"dev"}));
    a["comments"][0]["revision"] = json!(2);
    a["comments"][0]["updated"] = json!(FIRST + 120);
    let r = take(&mut c, &v);
    assert_eq!(r.digest[0].activity[0].key, "commit/bb222222");
    assert_eq!(r.digest[0].activity[1].key, "comment/7/2");
    assert!(!r.event_recorded);
    v["slot"] = json!(FIRST + 7200);
    v["rows"][0]["reviews"] = json!([{"id":8,"revision":2,"at":FIRST+4000,"verdict":"changes_requested","head":"bb222222","author":"owner"}]);
    let r = take(&mut c, &v);
    assert!(r.event_recorded);
    assert_eq!(r.digest[0].exceptions, ["reviewer_requested_changes"]);
    v["slot"] = json!(FIRST + 10800);
    let r = take(&mut c, &v);
    assert!(r.digest[0].activity.is_empty());
    assert!(!r.event_recorded);
    assert_eq!(count(&c), 1);
}
