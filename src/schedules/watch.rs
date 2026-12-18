//! Coordinator list changes share the pilot's effective selection and claim barrier.
use super::*;

impl Target {
    pub(in crate::schedules::workflow::shadow) fn repository(&self) -> String {
        format!(
            "{}/{}",
            if self.gitlab {
                "gitlab.com"
            } else {
                "github.com"
            },
            self.repo
        )
    }
    pub(in crate::schedules::workflow::shadow) fn url(&self) -> String {
        format!(
            "https://{}/{}/{}",
            self.repository(),
            if self.gitlab {
                "-/merge_requests"
            } else {
                "pull"
            },
            self.number
        )
    }
    pub(in crate::schedules::workflow::shadow) fn query(&self) -> Value {
        // No annotations, owner information or workflow syntax in remote input.
        json!({"target":self.target,"repo":self.repo,"number":self.number,"gitlab":self.gitlab})
    }
}

pub(in crate::schedules::workflow::shadow) fn allowed_repo(key: &str) -> bool {
    let parts: Vec<_> = key.split('/').collect();
    key.len() <= 300
        && match parts[0] {
            "github.com" => parts.len() == 3,
            "gitlab.com" => (3..=12).contains(&parts.len()),
            _ => false,
        }
        && parts[1..].iter().all(|p| {
            !p.is_empty()
                && p.len() <= 100
                && !matches!(*p, "." | ".." | "-")
                && p.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"_.-".contains(&c))
        })
}
fn generated_id(t: &Target) -> String {
    format!("watch-{}", &hash(t.url())[..24])
}
pub(super) fn dynamic(p: &Policy, t: &Target) -> bool {
    p.watch_repositories.contains(&t.repository())
        && generated_id(t) == t.target
        && !p
            .targets
            .iter()
            .any(|a| a.target == t.target || a.url() == t.url())
}
fn parse_url(p: &Policy, url: &str) -> Result<Target, ApiError> {
    let invalid = || bad("Expected a canonical HTTPS PR or MR URL in an approved repository.");
    let rest = url.strip_prefix("https://").ok_or_else(invalid)?;
    let gitlab = rest.starts_with("gitlab.com/");
    let (key, n) = rest
        .rsplit_once(if gitlab {
            "/-/merge_requests/"
        } else {
            "/pull/"
        })
        .ok_or_else(invalid)?;
    if !allowed_repo(key) || !p.watch_repositories.contains(key) {
        return Err(invalid());
    }
    let mut t = Target {
        repo: key.split_once('/').unwrap().1.into(),
        number: n.parse().map_err(|_| invalid())?,
        gitlab,
        ..Target::default()
    };
    if t.number == 0 || t.number > i32::MAX as u32 || t.url() != url {
        return Err(invalid());
    }
    t.target = p
        .targets
        .iter()
        .find(|a| a.url() == url)
        .map(|a| a.target.clone())
        .unwrap_or_else(|| generated_id(&t));
    Ok(t)
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Request {
    operation_id: Uuid,
    revision: i64,
    instance: String,
    url: String,
    action: Action,
    ticket: Option<u32>,
    #[serde(default)]
    note: String,
    #[serde(default)]
    until_closed: bool,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Action {
    Add,
    Remove,
}

fn policy(s: &AppState, id: &str) -> Result<Arc<Policy>, ApiError> {
    s.shadow
        .clone()
        .filter(|p| p.id.to_string() == id && p.fallback.is_some())
        .ok_or_else(|| conflict("Expected the configured hourly watch"))
}
fn receipt(c: &Connection, op: Uuid) -> Result<Option<(String, Value)>, ApiError> {
    c.query_row(
        "SELECT fingerprint,data FROM watch_receipts WHERE operation=?",
        [op.to_string()],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()
    .map_err(db)?
    .map(|(fp, data)| Ok((fp, decode(data)?)))
    .transpose()
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Lookup {
    operation_id: Option<Uuid>,
}

pub(crate) async fn list(
    State(s): axum::extract::State<Arc<AppState>>,
    Path(id): Path<String>,
    Query(q): Query<Lookup>,
) -> Result<impl axum::response::IntoResponse, ApiError> {
    let p = policy(&s, &id)?;
    let result = s
        .board
        .with(move |c| {
            if let Some(op) = q.operation_id {
                return receipt(c, op)?
                    .map(|(_, r)| r)
                    .filter(|r| r["schedule"] == id)
                    .ok_or_else(|| {
                        ApiError(StatusCode::NOT_FOUND, "Unknown watch operation".into())
                    });
            }
            let cfg = read_schedule(c, &id)?;
            let (current, _) = active(c, &p)?;
            current.definition(&cfg)?;
            let rows: Vec<_> = current
                .targets
                .iter()
                .map(|t| {
                    json!({
                        "url":t.url(), "target":t.target, "ticket":t.ticket, "note":t.note,
                        "until_closed":current.follow_until_closed.contains(&t.target)
                    })
                })
                .collect();
            let recent: Vec<Value> = read_rows(
                c,
                "SELECT data FROM watch_receipts WHERE schedule=? ORDER BY rowid DESC LIMIT 20",
                [&id],
            )?;
            Ok(
                json!({"schedule":id, "revision":cfg.revision, "enabled":cfg.fields.enabled,
                  "repositories":p.watch_repositories, "targets":rows, "recent":recent}),
            )
        })
        .await?;
    Ok(([("Cache-Control", "no-store")], Json(result)))
}

pub(crate) async fn mutate(
    State(s): axum::extract::State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(req): Json<Request>,
) -> Result<Json<Value>, ApiError> {
    let p = policy(&s, &id)?;
    s.board.with(move |c| apply(c, &p, req)).await.map(Json)
}

pub(in crate::schedules::workflow::shadow) fn apply(
    c: &mut Connection,
    p: &Policy,
    req: Request,
) -> Result<Value, ApiError> {
    let tx = c.transaction().map_err(db)?;
    let id = p.id.to_string();
    let op = req.operation_id;
    if op.is_nil() {
        return Err(bad("Supply a non-nil operation UUID"));
    }
    let fp = hash(checked(&(&id, &req))?);
    if let Some((old, r)) = receipt(&tx, op)? {
        return if fp == old {
            Ok(r)
        } else {
            Err(conflict(
                "Watch operation UUID reused with different intent",
            ))
        };
    }
    let mut t = parse_url(p, &req.url)?;
    let owner = json!(crate::wakes::policy(&tx)?)["owner"].clone();
    if req.instance.is_empty() || owner["instance"] != req.instance {
        return Err(conflict("Expected the current coordinator instance"));
    }
    let cfg = read_schedule(&tx, &id)?;
    if cfg.revision != req.revision || cfg.retired || !cfg.fields.enabled {
        return Err(conflict("Refresh the watch revision"));
    }
    hourly::fallback(&tx, p)?;
    if tx
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM schedule_runs WHERE id=? AND phase='claimed')",
            [&id],
            |r| r.get::<_, bool>(0),
        )
        .map_err(db)?
    {
        return Err(conflict("Wait for the active run to finish"));
    }
    let (current, _) = active(&tx, p)?;
    current.definition(&cfg)?;
    let mut rows = current.targets.clone();
    let index = rows.iter().position(|v| v.url() == req.url);
    match req.action {
        Action::Add => {
            if index.is_some() {
                return Err(conflict("Already watched"));
            }
            t.ticket = req
                .ticket
                .filter(|n| *n > 0)
                .ok_or_else(|| bad("Supply a positive CC ticket number"))?;
            t.note = req.note;
            t.until_closed = req.until_closed;
            let exists = tx
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM tickets WHERE json_extract(data,'$.number')=?
                    AND id NOT IN (SELECT id FROM ticket_deletions))",
                    [t.ticket],
                    |r| r.get::<_, bool>(0),
                )
                .map_err(db)?;
            if !exists {
                return Err(bad("Unknown owner ticket"));
            }
            rows.push(t.clone());
        }
        Action::Remove => {
            if req.ticket.is_some() || !req.note.is_empty() || req.until_closed {
                return Err(bad("Remove takes only a URL and operation identity"));
            }
            t = rows.remove(index.ok_or_else(|| conflict("Not watched"))?);
        }
    }
    let next = select(p, rows)?;
    let revision = save_selection(&tx, p, cfg, &current, &next)?;
    let result = json!({
        "schedule":id, "operation_id":op, "action":req.action, "at":now(),
        "actor":{"name":owner["name"],"host":owner["host"],"instance":req.instance},
        "url":req.url, "target":t.target, "ticket":t.ticket, "note":t.note,
        "until_closed":t.until_closed || p.follow_until_closed.contains(&t.target),
        "prior_revision":req.revision, "revision":revision, "targets_sha256":next.pins()["targets_sha256"]
    });
    tx.execute(
        "INSERT INTO watch_receipts(operation,schedule,fingerprint,data) VALUES(?,?,?,?)",
        params![op.to_string(), id, fp, checked(&result)?],
    )
    .map_err(db)?;
    tx.commit().map_err(db)?;
    Ok(result)
}
