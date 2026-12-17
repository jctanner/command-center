//! Presentation-only evidence. Nothing here may submit, retry or acknowledge agent input.
use crate::{ApiError, AppState, board::Board};
use axum::{
    Router,
    extract::State,
    http::StatusCode,
    response::{
        Sse,
        sse::{Event, KeepAlive},
    },
    routing::get,
};
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{convert::Infallible, sync::Arc, time::Duration};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub(crate) struct Sender {
    host: String,
    instance: String,
}
impl Sender {
    pub fn validate(&self) -> Result<(), ApiError> {
        if self.host.is_empty()
            || self.host.len() > 128
            || self.host.chars().any(char::is_control)
            || self.instance.len() != 64
            || !self
                .instance
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        {
            return Err(ApiError(
                StatusCode::BAD_REQUEST,
                "Expected sender host and queue attention.instance".into(),
            ));
        }
        Ok(())
    }
}

pub fn init(c: &Connection) -> rusqlite::Result<()> {
    c.execute_batch(
        "CREATE TABLE IF NOT EXISTS command_events(
 seq INTEGER PRIMARY KEY, at INTEGER DEFAULT(unixepoch()), transport TEXT, host TEXT, instance TEXT,
 message TEXT, phase TEXT, sender TEXT, anchor TEXT,
 UNIQUE(transport,host,instance,message,phase));
 CREATE INDEX IF NOT EXISTS command_deliveries ON command_events(host,instance,seq) WHERE phase='received';
 CREATE INDEX IF NOT EXISTS command_reply ON command_events(anchor) WHERE anchor IS NOT NULL;
 CREATE TRIGGER IF NOT EXISTS command_bound AFTER INSERT ON command_events BEGIN
 DELETE FROM command_events WHERE seq<=NEW.seq-4096; END;",
    )
}
fn error(_: rusqlite::Error) -> ApiError {
    ApiError(
        StatusCode::INTERNAL_SERVER_ERROR,
        "Command journal unavailable".into(),
    )
}

pub fn native(
    c: &Connection,
    host: &str,
    instance: &str,
    id: &str,
    sender: &Sender,
    status: &str,
    anchor: Option<String>,
) -> Result<(), ApiError> {
    let phase = match status {
        "queued" => "send",
        "seen" => "received",
        "blocked" | "cancelled" | "expired" => "failed",
        _ => return Ok(()),
    };
    c.execute("INSERT OR IGNORE INTO command_events(transport,host,instance,message,phase,sender,anchor) VALUES('native',?,?,?,?,?,?)",params![host,instance,id,phase,json!(sender).to_string(),anchor]).map_err(error)?;
    Ok(())
}
pub async fn replies(board: &Board, host: &str, instance: &str, anchors: &Value) {
    let Some(items) = anchors.as_array().filter(|v| !v.is_empty()) else {
        return;
    };
    let (host, instance, items) = (host.to_owned(), instance.to_owned(), items.clone());
    let result = board
        .with(move |c| {
            // No-op on historical positions or repeated polls. Do not scan outbox text.
            let mut insert = c.prepare_cached(
            "INSERT OR IGNORE INTO command_events(transport,host,instance,message,phase,sender)
             SELECT transport,host,instance,message,'reply',sender FROM command_events
             WHERE anchor=? AND host=? AND instance=? AND phase='received' AND transport='native'"
        ).map_err(error)?;
            for item in items.iter().take(8) {
                insert
                    .execute(params![item.to_string(), host, instance])
                    .map_err(error)?;
            }
            Ok(())
        })
        .await;
    if result.is_err() {
        eprintln!("Unable to record Command reply evidence");
    }
}

fn acp_events(
    c: &Connection,
    host: &str,
    instance: &str,
    sender: Option<Sender>,
    items: &Value,
) -> rusqlite::Result<()> {
    // Avoid one query per historical receipt on every streamed snapshot.
    if sender.is_none() && !c.query_row(
        "SELECT EXISTS(SELECT 1 FROM command_events s
         WHERE s.transport='acp' AND s.host=? AND s.instance=? AND s.phase='send'
         AND NOT EXISTS (SELECT 1 FROM command_events e WHERE e.transport='acp'
          AND e.host=s.host AND e.instance=s.instance AND e.message=s.message AND e.phase IN ('reply','failed')))",
        params![host,instance],|r|r.get::<_,bool>(0)
    )?{return Ok(())}
    let mut advance = c.prepare_cached(
        "INSERT OR IGNORE INTO command_events(transport,host,instance,message,phase,sender)
         SELECT transport,host,instance,message,?,sender FROM command_events
         WHERE transport='acp' AND host=? AND instance=? AND message=? AND phase='send'",
    )?;
    for item in items.as_array().into_iter().flatten().take(64) {
        let (Some(id), Some(status)) = (item["id"].as_str(), item["state"].as_str()) else {
            continue;
        };
        if item["kind"] != "prompt" {
            continue;
        }
        if let Some(sender) = &sender {
            c.execute("INSERT OR IGNORE INTO command_events(transport,host,instance,message,phase,sender) VALUES('acp',?,?,?,'send',?)",params![host,instance,id,json!(sender).to_string()])?;
        }
        let phases: &[&str] = match status {
            "completed" if item["answered"] == true => &["received", "reply"],
            "completed" | "submitted" => &["received"],
            "failed" | "blocked" | "expired" | "cancelled" | "rate_limited" => &["failed"],
            _ => continue,
        };
        for phase in phases {
            advance.execute(params![phase, host, instance, id])?;
        }
    }
    Ok(())
}
pub async fn acp(
    board: &Board,
    host: &str,
    instance: String,
    sender: Option<Sender>,
    items: Value,
) {
    if items.as_array().is_none_or(Vec::is_empty) {
        return;
    }
    let host = host.to_owned();
    let result = board
        .with(move |c| {
            let tx = c.transaction().map_err(error)?;
            acp_events(&tx, &host, &instance, sender, &items).map_err(error)?;
            tx.commit().map_err(error)
        })
        .await;
    if result.is_err() {
        eprintln!("Unable to record ACP Command evidence");
    }
}
pub fn routes() -> Router<Arc<AppState>> {
    Router::new().route("/api/v1/command/events", get(events))
}
fn tail(c: &Connection) -> Result<u64, ApiError> {
    c.query_row("SELECT coalesce(max(seq),0) FROM command_events", [], |r| {
        r.get(0)
    })
    .map_err(error)
}
fn batch(c: &Connection, after: u64) -> Result<Vec<(u64, String)>, ApiError> {
    let mut q=c.prepare("SELECT seq,json_object('seq',seq,'at',at,'sender',json(sender),'host',host,'instance',instance,'message',message,'transport',transport,'phase',phase) FROM command_events WHERE seq>? AND transport!='wake' ORDER BY seq LIMIT 64").map_err(error)?;
    q.query_map([after], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(error)?
        .collect::<rusqlite::Result<_>>()
        .map_err(error)
}
async fn events(
    State(s): State<Arc<AppState>>,
) -> Result<Sse<impl futures_util::Stream<Item = Result<Event, Infallible>>>, ApiError> {
    // Each subscription starts at the high water mark, including automatic reconnects.
    let cursor = s.board.with(|c| tail(c)).await?;
    let stream = futures_util::stream::unfold((s, cursor), |(s, after)| async move {
        loop {
            tokio::time::sleep(Duration::from_millis(700)).await;
            let rows = s.board.with(move |c| batch(c, after)).await.ok()?;
            if let Some((last, _)) = rows.last() {
                let data = format!(
                    "[{}]",
                    rows.iter()
                        .map(|r| r.1.as_str())
                        .collect::<Vec<_>>()
                        .join(",")
                );
                return Some((Ok(Event::default().data(data)), (s, *last)));
            }
        }
    });
    Ok(Sse::new(stream).keep_alive(KeepAlive::default()))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sender() -> Sender {
        Sender {
            host: "local".into(),
            instance: "a".repeat(64),
        }
    }
    #[tokio::test]
    async fn native_only_after_seen_in_same_log_process_and_position() {
        let b = Board::new(None).unwrap();
        let anchors = json!([["thread", 1, 2, 3]]);
        b.with(|c| {
            native(c, "worker", "proc", "id", &sender(), "queued", None)?;
            native(c, "worker", "proc", "id", &sender(), "uncertain", None)?;
            native(
                c,
                "worker",
                "proc",
                "id",
                &sender(),
                "seen",
                Some(json!(["thread", 1, 2, 3]).to_string()),
            )?;
            Ok(())
        })
        .await
        .unwrap();
        replies(&b, "worker", "replacement", &anchors).await;
        replies(
            &b,
            "worker",
            "proc",
            &json!([["thread", 1, 9, 3], ["thread", 1, 2, 4]]),
        )
        .await;
        let cursor = b.with(|c| tail(c)).await.unwrap();
        assert_eq!(cursor, 2);
        for _ in 0..2 {
            replies(&b, "worker", "proc", &anchors).await;
        }
        b.with(move |c| {
            let events = batch(c, cursor)?;
            assert_eq!(events.len(), 1);
            let event: Value = serde_json::from_str(&events[0].1).unwrap();
            assert_eq!(event["phase"], "reply");
            assert_eq!(event["sender"], json!(sender()));
            assert!(event.get("anchor").is_none());
            assert!(batch(c, tail(c)?)?.is_empty());
            Ok(())
        })
        .await
        .unwrap();
    }
    #[test]
    fn acp_prompt_only_and_completed_turn_evidence() {
        let c = Connection::open_in_memory().unwrap();
        init(&c).unwrap();
        let apply = |id: &str, status: &str, answered: bool, who: Option<Sender>| {
            acp_events(
                &c,
                "box",
                "instance",
                who,
                &json!([{"id":id,"kind":"prompt","state":status,"answered":answered}]),
            )
            .unwrap()
        };
        apply("human", "completed", true, None);
        apply("a", "queued", false, Some(sender()));
        apply("a", "submitted", false, None);
        apply("a", "completed", false, None);
        assert_eq!(tail(&c).unwrap(), 2);
        for _ in 0..2 {
            apply("a", "completed", true, None);
        }
        apply("b", "queued", false, Some(sender()));
        apply("b", "failed", false, None);
        let phases: Vec<_> = batch(&c, 0)
            .unwrap()
            .iter()
            .map(|(_, v)| serde_json::from_str::<Value>(v).unwrap()["phase"].clone())
            .collect();
        assert_eq!(phases, ["send", "received", "reply", "send", "failed"]);
    }
}
