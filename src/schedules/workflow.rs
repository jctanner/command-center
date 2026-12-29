//! Shared PR comparison and import. Only the pinned operator worker can dispatch.
//! The replay owns an isolated SQLite connection, never an AppState.
#[path = "shadow.rs"]
pub(crate) mod shadow;
use super::*;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use uuid::Uuid;

#[derive(Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub(super) enum Execution {
    Workflow {
        profile: Profile,
        revision: u64,
        #[serde(default)]
        notify: Notify,
        targets: BTreeMap<String, u32>,
        #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
        known: BTreeMap<String, BTreeSet<String>>,
        #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
        sources: BTreeMap<String, String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        fallback: Option<Uuid>,
    },
}
#[derive(Clone, Serialize, Deserialize)]
pub(super) enum Profile {
    #[serde(rename = "pr-watch")]
    PrWatch,
    #[serde(rename = "observatory-collect")]
    Observatory,
    #[serde(rename = "ensure-pi-node")]
    PiNode,
    #[serde(rename = "harness-update")]
    HarnessUpdate,
}
#[derive(Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub(super) enum Notify {
    #[default]
    Digest,
    Exceptions,
}

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Receipt {
    id: Uuid,
    schedule_revision: i64,
    profile_revision: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) pins: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    result_sha256: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    job_digest: Option<Value>,
    digest: Vec<Entry>,
    event_recorded: bool,
}
impl Receipt {
    pub(super) fn claimed(schedule_revision: i64, execution: &Execution) -> Self {
        let Execution::Workflow { revision, .. } = execution;
        Self {
            id: Uuid::new_v4(),
            schedule_revision,
            profile_revision: *revision,
            pins: None,
            result_sha256: None,
            job_digest: None,
            digest: Vec::new(),
            event_recorded: false,
        }
    }
}
#[derive(Clone, Serialize, Deserialize)]
struct Entry {
    target: String,
    ticket: u32,
    current: Option<Observation>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    source: Option<String>,
    gaps: Vec<String>,
    changes: Vec<String>,
    exceptions: Vec<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    reviewers: BTreeMap<String, Reviewer>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    activity: Vec<Activity>,
    #[serde(default)]
    since: Option<i64>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    exclusions: Vec<String>,
    last_complete: Option<i64>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Report {
    version: u32,
    slot: i64,
    rows: Vec<Observation>,
}
#[derive(Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
enum State {
    Open,
    Merged,
    Closed,
}
#[derive(Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Checks {
    Pending,
    Passed,
    Failed,
}
#[derive(Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Verdict {
    Approved,
    ChangesRequested,
    Commented,
    Dismissed,
}
#[derive(Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Failure {
    ExpiredLogin,
    Forbidden,
    Throttled,
    Unavailable,
}
#[derive(Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Review {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    head: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    author: Option<String>,
    #[serde(default)]
    bot: bool,
    #[serde(default)]
    at: i64,
    #[serde(default)]
    updated: i64,
    id: u64,
    revision: u64,
    verdict: Verdict,
}
#[derive(Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Comment {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    author: Option<String>,
    #[serde(default)]
    bot: bool,
    #[serde(default)]
    at: i64,
    #[serde(default)]
    updated: i64,
    id: u64,
    revision: u64,
}
#[derive(Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Bot {
    head: String,
    id: u64,
    revision: u64,
    verdict: Verdict,
    findings: u32,
}

#[derive(Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
enum ReviewDecision {
    Approved,
    ChangesRequested,
    ReviewRequired,
}

#[derive(Clone, Default, Serialize, Deserialize)]
struct Reviewer {
    latest: Option<Review>,
    opinion: Option<Review>,
}
#[derive(Clone, Serialize, Deserialize)]
struct Activity {
    key: String,
    at: i64,
    author: Option<String>,
    gist: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Commit {
    head: String,
    at: i64,
    author: Option<String>,
}
fn valid_login(author: &Option<String>) -> bool {
    author.as_ref().is_none_or(|a| {
        !a.is_empty()
            && a.len() <= 100
            && a.bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"-_.[]".contains(&c))
    })
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Observation {
    #[serde(skip_serializing_if = "Option::is_none")]
    review_decision: Option<ReviewDecision>,
    #[serde(skip_serializing_if = "Option::is_none")]
    review_count: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    graphql_cost: Option<u32>,
    target: String,
    error: Option<Failure>,
    head: Option<String>,
    state: Option<State>,
    checks: Option<Checks>,
    queue: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    commits: Option<Vec<Commit>>,
    reviews: Option<Vec<Review>>,
    comments: Option<Vec<Comment>>,
    bots: Option<Vec<Bot>>,
}
#[derive(Default, Serialize, Deserialize)]
struct Baseline {
    good: Observation,
    #[serde(default)]
    observed: Option<i64>,
    gaps: Vec<String>,
    last_complete: Option<i64>,
}

fn valid_head(s: &str) -> bool {
    (7..=64).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}
fn unique(ids: impl Iterator<Item = (u64, u64)>) -> bool {
    let mut seen = BTreeSet::new();
    ids.into_iter()
        .all(|(id, revision)| id > 0 && revision > 0 && seen.insert(id))
}
impl Observation {
    fn validate(&mut self) -> Result<(), ApiError> {
        if self.graphql_cost.is_some_and(|v| v > 10000) {
            return Err(bad("Invalid query cost"));
        }
        if self.error.is_some() {
            if self.head.is_some()
                || self.state.is_some()
                || self.checks.is_some()
                || self.queue.is_some()
                || self.review_decision.is_some()
                || self.review_count.is_some()
                || self.commits.is_some()
                || self.reviews.is_some()
                || self.comments.is_some()
                || self.bots.is_some()
            {
                return Err(bad("Provider error mixed with facts"));
            }
            return Ok(());
        }
        if !self.head.as_deref().is_some_and(valid_head) || self.state.is_none() {
            return Err(bad("Missing head or pull request state"));
        }
        if let Some(items) = &self.commits
            && (items.len() > 20
                || items.last().map(|c| &c.head) != self.head.as_ref()
                || items
                    .iter()
                    .any(|c| !valid_head(&c.head) || !valid_login(&c.author) || c.at <= 0))
        {
            return Err(bad("Invalid commits"));
        }
        if let Some(items) = &mut self.reviews {
            if items.iter().any(|r| {
                !valid_login(&r.author)
                    || r.head.as_deref().is_some_and(|h| !valid_head(h))
                    || r.at < 0
                    || r.updated < 0
            }) {
                return Err(bad("Invalid reviewer"));
            }
            items.sort_by_key(|r| r.id);
            if !unique(items.iter().map(|r| (r.id, r.revision))) {
                return Err(bad("Invalid review IDs"));
            }
        }
        if let Some(items) = &mut self.comments {
            if items
                .iter()
                .any(|c| !valid_login(&c.author) || c.at < 0 || c.updated < 0)
            {
                return Err(bad("Invalid comment author"));
            }
            items.sort_by_key(|r| r.id);
            if !unique(items.iter().map(|r| (r.id, r.revision))) {
                return Err(bad("Invalid comment IDs"));
            }
        }
        if let Some(items) = &mut self.bots {
            if !unique(items.iter().map(|r| (r.id, r.revision)))
                || items.iter().any(|b| !valid_head(&b.head))
            {
                return Err(bad("Invalid bot observation"));
            }
            let had_verdicts = !items.is_empty();
            items.retain(|b| Some(&b.head) == self.head.as_ref());
            items.sort_by_key(|r| r.id);
            // An old-head verdict alone cannot attest to current coverage.
            if had_verdicts && items.is_empty() {
                self.bots = None;
            }
        }
        Ok(())
    }
}

// Operator-supplied migration seeds are local to one target. Never send them to gh.
fn valid_seed(key: &str) -> bool {
    let positive = |s: &str| s.parse::<u64>().is_ok_and(|v| v > 0 && v.to_string() == s);
    match key.split('/').collect::<Vec<_>>().as_slice() {
        ["review" | "comment", id, rev] => positive(id) && positive(rev),
        ["commit" | "changes_requested" | "checks_failed", head] => valid_head(head),
        _ => false,
    }
}

// Match the hourly watcher's overlapping lookback on initial collection only.
// Subsequent diffs use provider identities, including after an outage.
const LOOKBACK: i64 = 70 * 60;

fn compare(
    target: &str,
    ticket: u32,
    current: Option<Observation>,
    prior: &mut Baseline,
    known: Option<&BTreeSet<String>>,
    slot: i64,
    gitlab: bool,
) -> Entry {
    let mut row = Entry {
        target: target.into(),
        ticket,
        current,
        source: None,
        gaps: vec![],
        changes: vec![],
        exceptions: vec![],
        reviewers: BTreeMap::new(),
        activity: Vec::new(),
        exclusions: vec![],
        since: Some(prior.observed.unwrap_or(slot - LOOKBACK)),
        last_complete: prior.last_complete,
    };
    let seeded = |k: &str| known.is_some_and(|keys| keys.contains(k));
    let old = &mut prior.good;
    match row.current.as_ref() {
        None => row.gaps.push("missing_target".into()),
        Some(o) if o.error.is_some() => row.gaps.push(
            serde_json::to_value(o.error)
                .unwrap()
                .as_str()
                .unwrap()
                .into(),
        ),
        Some(o) => {
            prior.observed = Some(slot);
            let first = old.head.is_none();
            let known_initial = |reason: &str| {
                first && seeded(&format!("{}/{}", reason, o.head.as_deref().unwrap()))
            };
            let open = o.state == Some(State::Open);
            let structured = o.commits.is_some() || gitlab;
            if gitlab {
                row.exclusions
                    .extend(["merge_queue".into(), "commit_history".into()]);
            }
            if structured {
                row.exclusions.push("bot_finding_counts".into());
            }
            if let Some(commits) = &o.commits {
                if first {
                    for c in commits
                        .iter()
                        .filter(|c| c.at > slot - LOOKBACK && c.at <= slot)
                    {
                        row.activity.push(Activity {
                            key: format!("commit/{}", c.head),
                            at: c.at,
                            author: c.author.clone(),
                            gist: format!("Commit {} · committed in initial window", &c.head[..7]),
                        });
                    }
                } else if old.head != o.head {
                    let start = commits
                        .iter()
                        .position(|c| Some(&c.head) == old.head.as_ref())
                        .map(|i| i + 1)
                        .unwrap_or_else(|| {
                            row.gaps.push("commit_range".into());
                            commits.len() - 1
                        });
                    for c in &commits[start..] {
                        row.activity.push(Activity {
                            key: format!("commit/{}", c.head),
                            at: c.at,
                            author: c.author.clone(),
                            gist: format!(
                                "New head history · commit {} (commit author and time)",
                                &c.head[..7]
                            ),
                        });
                    }
                }
                old.commits.clone_from(&o.commits);
            }
            if first {
                row.changes.push("baseline".into());
            }
            if !first && old.head != o.head {
                if open {
                    if structured {
                        row.changes.push("head_changed".into());
                    } else {
                        row.exceptions.push("head_changed".into());
                    }
                }
                old.checks = None;
                old.queue = None;
                old.bots = None;
            }
            if !first && old.state != o.state {
                match o.state {
                    Some(State::Merged) => row.changes.push("merged".into()),
                    Some(State::Closed) => row.changes.push("closed".into()),
                    _ => row.exceptions.push("reopened".into()),
                }
            }
            old.head.clone_from(&o.head);
            old.state = o.state;
            if let Some(checks) = o.checks {
                if open && old.checks != o.checks {
                    if checks == Checks::Failed {
                        if !known_initial("checks_failed") {
                            row.exceptions.push("checks_failed".into());
                        }
                    } else if !first {
                        row.changes.push("checks_changed".into());
                    }
                }
                old.checks = Some(checks);
            } else {
                row.gaps.push("checks".into());
            }
            if let Some(queued) = o.queue {
                if open && old.queue == Some(true) && !queued {
                    row.exceptions.push("queue_dropped".into());
                }
                if open && old.queue == Some(false) && queued {
                    row.changes.push("queued".into());
                }
                old.queue = Some(queued);
            } else if !gitlab {
                row.gaps.push("queue".into());
            }
            // The aggregate includes current policy and reviews beyond page one.
            // Historical change requests can have been superseded by approvals.
            if let Some(decision) = o.review_decision {
                if open && old.review_decision != Some(decision) {
                    if decision == ReviewDecision::ChangesRequested {
                        if !known_initial("changes_requested") {
                            row.exceptions.push("changes_requested".into());
                        }
                    } else if !first {
                        row.changes.push("review_decision_changed".into());
                    }
                }
                old.review_decision = Some(decision);
            } else if structured {
                old.review_decision = None;
            } else if old.review_decision.is_some()
                || o.review_count.is_some()
                    && o.reviews.as_ref().is_some_and(|reviews| {
                        reviews
                            .iter()
                            .any(|r| r.verdict == Verdict::ChangesRequested)
                    })
            {
                row.gaps.push("review_decision".into());
            }
            // A present list represents complete coverage. Missing fields retain
            // their own baseline, never an invented empty observation.
            if let Some(reviews) = &o.reviews {
                let previous = old.reviews.as_deref().unwrap_or_default();
                for r in reviews {
                    if let Some(login) = &r.author {
                        let state = row.reviewers.entry(login.to_ascii_lowercase()).or_default();
                        let later = |prev: &Option<Review>| {
                            prev.as_ref().is_none_or(|v| (r.at, r.id) > (v.at, v.id))
                        };
                        if later(&state.latest) {
                            state.latest = Some(r.clone());
                        }
                        if r.verdict != Verdict::Commented && later(&state.opinion) {
                            state.opinion = Some(r.clone());
                        }
                    }
                    let before = previous
                        .binary_search_by_key(&r.id, |v| v.id)
                        .ok()
                        .map(|i| &previous[i]);
                    if before == Some(r) {
                        continue;
                    }
                    if structured {
                        if (old.reviews.is_some() || r.updated.max(r.at) > slot - LOOKBACK)
                            && !seeded(&format!("review/{}/{}", r.id, r.revision))
                        {
                            let verb = if before.is_some() {
                                "Edited review"
                            } else {
                                "Review"
                            };
                            let verdict = match r.verdict {
                                Verdict::Approved => "approved",
                                Verdict::ChangesRequested => "changes requested",
                                Verdict::Commented => "commented",
                                Verdict::Dismissed => "dismissed",
                            };
                            row.activity.push(Activity {
                                key: format!("review/{}/{}", r.id, r.revision),
                                at: r.updated.max(r.at),
                                author: r.author.clone(),
                                gist: format!(
                                    "{} · {} · {}",
                                    verb,
                                    verdict,
                                    r.head
                                        .as_deref()
                                        .map(|h| &h[..7])
                                        .unwrap_or("unknown commit")
                                ),
                            });
                            row.changes.push("review_changed".into());
                        }
                        continue;
                    }
                    // The first complete page is history, not a newly arrived review.
                    if open && old.reviews.is_some() && r.verdict != Verdict::Approved {
                        row.exceptions.push(
                            if before.is_some() {
                                "review_edited"
                            } else {
                                "review_received"
                            }
                            .into(),
                        );
                    } else if old.reviews.is_some() {
                        row.changes.push("review_changed".into());
                    }
                }
                if open
                    && previous
                        .iter()
                        .any(|r| reviews.binary_search_by_key(&r.id, |x| x.id).is_err())
                {
                    row.exceptions.push("review_removed".into());
                }
                if structured && open && old.reviews.is_some() {
                    for r in row.reviewers.values().filter_map(|v| v.opinion.as_ref()) {
                        if r.verdict == Verdict::ChangesRequested
                            && r.head == o.head
                            && !previous.contains(r)
                            && !seeded(&format!("review/{}/{}", r.id, r.revision))
                            && o.review_decision != Some(ReviewDecision::Approved)
                        {
                            row.exceptions.push("reviewer_requested_changes".into());
                        }
                    }
                }
                old.reviews.clone_from(&o.reviews);
            } else {
                row.gaps.push("reviews".into());
            }
            if let Some(comments) = &o.comments {
                if structured {
                    let prev = old.comments.as_deref().unwrap_or_default();
                    for c in comments {
                        let before = prev
                            .binary_search_by_key(&c.id, |v| v.id)
                            .ok()
                            .map(|i| &prev[i]);
                        if before == Some(c)
                            || (old.comments.is_none() && c.updated.max(c.at) <= slot - LOOKBACK)
                            || seeded(&format!("comment/{}/{}", c.id, c.revision))
                        {
                            continue;
                        }
                        row.activity.push(Activity {
                            key: format!("comment/{}/{}", c.id, c.revision),
                            at: c.updated.max(c.at),
                            author: c.author.clone(),
                            gist: if before.is_some() {
                                "Edited PR comment"
                            } else {
                                "New PR comment"
                            }
                            .into(),
                        });
                        row.changes.push("discussion_changed".into());
                    }
                } else if open && !first && old.comments.as_deref().unwrap_or_default() != comments
                {
                    row.exceptions.push("discussion_changed".into());
                }
                old.comments.clone_from(&o.comments);
            } else {
                row.gaps.push("comments".into());
            }
            if let Some(bots) = &o.bots {
                let previous = old.bots.as_deref().unwrap_or_default();
                for bot in bots {
                    if previous
                        .binary_search_by_key(&bot.id, |b| b.id)
                        .is_ok_and(|i| previous[i] == *bot)
                    {
                        continue;
                    }
                    if open && (bot.verdict != Verdict::Approved || bot.findings > 0) {
                        row.exceptions.push("bot_findings".into());
                    } else if !first {
                        row.changes.push("bot_verdict".into());
                    }
                }
                old.bots.clone_from(&o.bots);
            } else if !structured {
                row.gaps.push("bots".into());
            }
        }
    }
    if row.gaps.is_empty() {
        prior.last_complete = Some(slot);
        row.last_complete = Some(slot);
    }
    if row.gaps != prior.gaps {
        row.changes.push(
            if row.gaps.is_empty() {
                "coverage_restored"
            } else {
                "coverage_gap"
            }
            .into(),
        );
        prior.gaps.clone_from(&row.gaps);
    }
    row.activity.retain(|a| !seeded(&a.key));
    row.activity.sort_by_key(|a| a.at);
    row.exceptions.sort();
    row.exceptions.dedup();
    row.changes.sort();
    row.changes.dedup();
    row
}

const OFFLINE_ID: &str = "00000000-0000-4000-8000-000000000001";
const LIMIT: usize = 256 * 1024;

// Only private replay databases get this schema. HTTP save and dispatch
// reject workflows even if a future schedule is opened by this version.
fn setup(c: &Connection, execution: Execution, first: i64) -> Result<(), ApiError> {
    let Execution::Workflow {
        revision,
        targets,
        known,
        sources,
        fallback,
        ..
    } = &execution;
    if !sources.is_empty()
        || fallback.is_some()
        || *revision != 1
        || targets.is_empty()
        || targets.len() > 64
        || known.iter().any(|(k, v)| {
            !targets.contains_key(k) || v.len() > 128 || v.iter().any(|s| !valid_seed(s))
        })
        || targets.iter().any(|(k, t)| {
            *t == 0
                || k.is_empty()
                || k.len() > 64
                || !k
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
        })
    {
        return Err(bad("Invalid offline profile or manifest"));
    }
    let timing = Timing::Cron {
        expression: "5 * * * *".into(),
        timezone: "America/New_York".into(),
    };
    if first <= 0 || timing.next(first - 1)? != Some(first) {
        return Err(bad("Expected hourly slot at minute 05"));
    }
    init(c).map_err(db)?;
    crate::signals::init(c).map_err(db)?;
    crate::wakes::init(c).map_err(db)?;
    let cfg = Schedule {
        id: OFFLINE_ID.into(),
        endpoint: "offline".into(),
        revision: 1,
        retired: false,
        fields: Fields {
            title: "PR watch replay".into(),
            timing,
            execution: Some(execution),
            enabled: true,
            singleton: true,
            close_when_done: false,
            host: "offline".into(),
            provider: String::new(),
            path: String::new(),
            prompt: String::new(),
            model: None,
            python_venv: None,
        },
    };
    c.execute(
        "INSERT INTO schedules VALUES(?,?,?,?)",
        params![cfg.id, cfg.revision, first, checked(&cfg)?],
    )
    .map_err(db)?;
    Ok(())
}

fn parse(bytes: &[u8]) -> Result<Report, ApiError> {
    if bytes.len() > LIMIT {
        return Err(bad("Oversized workflow result"));
    }
    let mut report: Report =
        serde_json::from_slice(bytes).map_err(|_| bad("Malformed workflow result"))?;
    if report.version != 1 || report.rows.len() > 64 || report.slot <= 0 {
        return Err(bad("Invalid workflow version, size or time"));
    }
    for row in &mut report.rows {
        row.validate()?;
    }
    report.rows.sort_by(|a, b| a.target.cmp(&b.target));
    if report.rows.windows(2).any(|w| w[0].target == w[1].target) {
        return Err(bad("Duplicate observation"));
    }
    Ok(report)
}

fn import(c: &mut Connection, id: &str, expected: Uuid, report: Report) -> Result<Run, ApiError> {
    let tx = c.transaction().map_err(db)?;
    let result = import_tx(&tx, id, expected, report, None)?;
    tx.commit().map_err(db)?;
    Ok(result)
}

fn import_tx(
    tx: &Connection,
    id: &str,
    expected: Uuid,
    report: Report,
    policy: Option<&shadow::Policy>,
) -> Result<Run, ApiError> {
    let slot = report.slot;
    let cfg = read_schedule(tx, id)?;
    let Some(Execution::Workflow {
        targets,
        known,
        sources,
        notify,
        revision,
        ..
    }) = &cfg.fields.execution
    else {
        return Err(conflict("Not a workflow"));
    };
    let mut run: Run = decode(
        tx.query_row(
            "SELECT data FROM schedule_runs WHERE id=? AND due=?",
            params![id, slot],
            |r| r.get(0),
        )
        .optional()
        .map_err(db)?
        .ok_or_else(|| conflict("Unclaimed workflow slot"))?,
    )?;
    let receipt = run
        .workflow
        .as_mut()
        .ok_or_else(|| conflict("Expected a workflow receipt"))?;
    if expected != receipt.id
        || cfg.revision != receipt.schedule_revision
        || *revision != receipt.profile_revision
        || cfg.endpoint != run.endpoint
        || cfg.retired
    {
        return Err(conflict("Workflow identity changed"));
    }
    let hash = format!("{:x}", Sha256::digest(checked(&report)?.as_bytes()));
    if let Some(saved) = &receipt.result_sha256 {
        if saved == &hash {
            return Ok(run);
        }
        return Err(conflict("Conflicting result for completed workflow"));
    }
    if run.phase != "claimed" || report.rows.iter().any(|r| !targets.contains_key(&r.target)) {
        return Err(conflict("Inactive slot or target outside manifest"));
    }
    let previous: Option<(i64, String)> = tx
        .query_row(
            "SELECT slot,data FROM workflow_baseline WHERE schedule=?",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(db)?;
    let mut baseline: BTreeMap<String, Baseline> = match previous {
        Some((at, _)) if at >= slot => return Err(conflict("Stale workflow result")),
        Some((_, data)) => decode(data)?,
        None => BTreeMap::new(),
    };
    let mut items: BTreeMap<_, _> = report
        .rows
        .into_iter()
        .map(|o| (o.target.clone(), o))
        .collect();
    let follow = policy.filter(|p| p.id.to_string() == id && (p.fallback.is_some()));
    let active_follow = follow
        .map(|p| shadow::definition::active(tx, p).map(|(a, _)| a.follow_until_closed))
        .transpose()?
        .unwrap_or_default();
    let mut retired = BTreeSet::new();
    let mut exceptions = vec![];
    let mut complete = 0;
    for (target, ticket) in targets {
        if let Some(cost) = items.get(target).and_then(|o| o.graphql_cost) {
            run.progress.query_costs.insert(target.clone(), cost);
        }
        let mut row = compare(
            target,
            *ticket,
            items.remove(target),
            baseline.entry(target.clone()).or_default(),
            known.get(target),
            slot,
            sources
                .get(target)
                .is_some_and(|url| url.starts_with("https://gitlab.com/")),
        );
        row.source = sources.get(target).cloned();
        if active_follow.contains(target) && follow_activity(&mut row) {
            retired.insert(target.clone());
        }
        if row.gaps.is_empty() {
            complete += 1;
        }
        if !row.exceptions.is_empty() {
            exceptions.push(json!({"target":target,"ticket":ticket,"reasons":row.exceptions}));
        }
        receipt.digest.push(row);
    }
    tx.execute(
        "INSERT OR REPLACE INTO workflow_baseline VALUES(?,?,?)",
        params![id, slot, checked(&baseline)?],
    )
    .map_err(db)?;
    if *notify == Notify::Exceptions && !exceptions.is_empty() {
        receipt.event_recorded =
            crate::wakes::workflow_exception(tx, id, slot, expected, Value::Array(exceptions))?;
    }
    receipt.result_sha256 = Some(hash);
    run.phase = if complete == targets.len() {
        "finished"
    } else {
        "partial"
    }
    .into();
    if run.progress.started.is_some() {
        run.progress.ended = Some(now());
        run.progress.sequence += 1;
    }
    run.note = format!("{complete}/{} targets complete", targets.len());
    if tx
        .execute(
            "UPDATE schedule_runs SET phase=?,data=? WHERE id=? AND due=? AND phase='claimed'",
            params![run.phase, checked(&run)?, id, slot],
        )
        .map_err(db)?
        != 1
    {
        return Err(conflict("Workflow claim changed"));
    }
    if let Some(p) = follow.filter(|_| !retired.is_empty()) {
        shadow::definition::retire(tx, p, &retired)?;
    }
    Ok(run)
}

// Only explicit operator opt-ins promote routine activity to coordinator wakes.
// Never infer closure from missing data or a previous baseline.
fn follow_activity(row: &mut Entry) -> bool {
    let Some(o) = row.current.as_ref().filter(|o| o.error.is_none()) else {
        return false;
    };
    for change in &row.changes {
        if matches!(
            change.as_str(),
            "head_changed" | "review_changed" | "review_decision_changed"
        ) {
            row.exceptions.push(change.clone());
        }
    }
    if row.changes.iter().any(|c| c == "baseline")
        && row.activity.iter().any(|a| a.key.starts_with("commit/"))
    {
        row.exceptions.push("recent_commit".into());
    }
    let terminal = match o.state {
        Some(State::Merged) => Some("merged"),
        Some(State::Closed) => Some("closed"),
        _ => None,
    };
    if let Some(reason) = terminal {
        row.exceptions.push(reason.into());
        row.changes.push("watch_ended".into());
    }
    row.exceptions.sort();
    row.exceptions.dedup();
    terminal.is_some()
}

/// Replay synthetic Markov reports against a disposable scheduler. No app
/// configuration, transport, wake worker or persistent database is opened.
pub fn replay_pr_watch(profile: &[u8], reports: &[Vec<u8>]) -> Result<Value, String> {
    fn run(profile: &[u8], reports: &[Vec<u8>]) -> Result<Value, ApiError> {
        if profile.len() > 16384 || reports.is_empty() || reports.len() > 48 {
            return Err(bad("Expected a profile and 1–48 hourly reports"));
        }
        let mut c = Connection::open_in_memory().map_err(db)?;
        let mut out = Vec::new();
        for (i, bytes) in reports.iter().enumerate() {
            let report = parse(bytes)?;
            if i == 0 {
                setup(
                    &c,
                    serde_json::from_slice(profile).map_err(|_| bad("Invalid workflow profile"))?,
                    report.slot,
                )?;
            }
            let (cfg, r) = claim(&mut c, report.slot)?
                .ok_or_else(|| conflict("Supply consecutive hourly reports"))?;
            let receipt = r
                .workflow
                .ok_or_else(|| conflict("Missing workflow identity"))?;
            out.push(import(&mut c, &cfg.id, receipt.id, report)?);
        }
        serde_json::to_value(out).map_err(db)
    }
    run(profile, reports).map_err(|e| e.1)
}

#[cfg(test)]
#[path = "workflow_tests.rs"]
mod tests;
