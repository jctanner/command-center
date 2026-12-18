//! Counterfactual only. No routing field participates in scheduling or delivery.
use super::*;

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub(crate) struct Preview {
    signal: String,
    untrusted_excerpt: Option<String>,
    #[serde(default)]
    clipped: bool,
}

pub(super) fn packet(w: &Live, origin: &str) -> Value {
    let preview = w.preview.as_ref();
    let signal = if w.interrupted.is_some() {
        "interrupted"
    } else {
        preview.map_or("missing", |v| v.signal.as_str())
    };
    let route = match signal {
        "sensitive" | "risk_or_dependency" | "escalation" | "interrupted" => "exception",
        "completion" | "progress" | "other" if origin == "human" => "direct_chat",
        "progress" if matches!(origin, "coordinator" | "schedule") => "digest",
        "completion" => "batch_completion",
        _ => "review",
    };
    let excerpt = preview
        .filter(|_| {
            matches!(
                signal,
                "risk_or_dependency" | "escalation" | "completion" | "progress" | "other"
            )
        })
        .and_then(|v| v.untrusted_excerpt.as_deref())
        .filter(|s| s.chars().count() <= 280 && !s.chars().any(char::is_control));
    json!({"observed_state":"ready","would_route":route,"signal":signal,
           "untrusted_excerpt":excerpt,"clipped":preview.is_some_and(|v|v.clipped)})
}

// The read-only audit uses the retained event records. A later action in
// the same time window is a review candidate, never proof of causality.
pub(super) async fn report(State(s): State<Arc<AppState>>) -> Result<Json<Value>> {
    Ok(Json(s.board.with(|c| audit_view(c)).await?))
}
pub(super) fn audit_view(c: &Connection) -> Result<Value> {
    let start: Option<u64> = c
        .query_row("SELECT started FROM wake_observation WHERE id=1", [], |r| {
            r.get(0)
        })
        .optional()
        .map_err(db)?;
    let mut stmt = c
        .prepare(
            "SELECT i.seq,i.at,i.batch,i.ack,json_extract(i.details,'$.worker.name'),
        json_extract(i.details,'$.reply_origin'),json_extract(i.details,'$.packet.signal'),
        json_extract(i.details,'$.packet.would_route'),a.at,a.status,
        (SELECT min(at) FROM wake_audit WHERE at>a.at AND n>0),
        json_extract(a.target,'$.instance'),json_extract(a.target,'$.host')
        FROM wake_inbox i LEFT JOIN wake_audit a ON i.batch=a.id
        WHERE i.kind='worker.reply' AND json_extract(i.details,'$.packet.would_route') IS NOT NULL
        ORDER BY i.seq DESC LIMIT 4096",
        )
        .map_err(db)?;
    let mut actions=c.prepare("SELECT json_extract(data,'$.updated_at') FROM (SELECT data FROM command_history ORDER BY rowid DESC LIMIT 4096) WHERE json_extract(data,'$.actor')!='human'").map_err(db)?;
    let changes = actions
        .query_map([], |r| r.get::<_, u64>(0))
        .map_err(db)?
        .collect::<rusqlite::Result<std::collections::BTreeSet<_>>>()
        .map_err(db)?;
    let mut sends=c.prepare("SELECT 1 FROM command_events WHERE phase='send' AND at>=? AND at<? AND json_extract(sender,'$.instance')=? AND json_extract(sender,'$.host')=? LIMIT 1").map_err(db)?;
    let rows=stmt.query_map([],|r|{
        let route:String=r.get(7)?;
        let mut flags=vec![];
        if matches!(route.as_str(),"digest"|"direct_chat") && let Some(at)=r.get::<_,Option<u64>>(8)? {
            let end=r.get::<_,Option<u64>>(10)?.unwrap_or(at+300).min(at+300);
            if changes.range(at..end).next().is_some(){flags.push("decision_write")}
            if sends.exists(params![at,end,r.get::<_,Option<String>>(11)?,r.get::<_,Option<String>>(12)?])? {flags.push("coordinator_send")}
        }
        Ok(json!({"seq":r.get::<_,u64>(0)?,"at":r.get::<_,u64>(1)?,"batch":r.get::<_,Option<String>>(2)?,
            "ack":r.get::<_,Option<u64>>(3)?,"worker":r.get::<_,Option<String>>(4)?,"origin":r.get::<_,String>(5)?,
            "signal":r.get::<_,String>(6)?,"would_route":route,"delivery":r.get::<_,Option<String>>(9)?,"nearby_actions":flags}))
    }).map_err(db)?.collect::<rusqlite::Result<Vec<_>>>().map_err(db)?;
    Ok(
        json!({"mode":"observe_only","since":start,"review_at":start.map(|t|t+72*3600),"events":rows,"rule_version":1,"observations":packet::observations(c)?}),
    )
}
