//! Only count continuously verified idle time. A gap invalidates the timer.
//! The inbox source, unlike the timer, survives process and service restarts.
use super::*;
use std::collections::HashMap;

const IDLE: u64 = 180;
#[derive(Default)]
pub(super) struct Watchdog {
    clocks: HashMap<String, (String, u64)>,
    last: Option<(u64, u64)>,
}

impl Watchdog {
    pub(super) fn scan(
        &mut self,
        c: &Connection,
        p: &Policy,
        live: &[Live],
        time: u64,
    ) -> Result<()> {
        let Some(owner) = &p.owner else { return Ok(()) };
        let mut previous = std::mem::take(&mut self.clocks);
        if !self
            .last
            .is_some_and(|(rev, t)| rev == p.revision && (t..=t + 30).contains(&time))
        {
            previous.clear();
        }
        self.last = Some((p.revision, time));
        for w in live.iter().filter(|w| {
            p.watches(w)
                && w.ready
                && w.approval.is_none()
                && w.schedule.is_none()
                && w.acp
                    .as_ref()
                    .is_none_or(|a| a["command_running"] != true && a["wake_ready"] == true)
        }) {
            let b = &w.binding;
            let Some((assignment, reason)) = unfinished(c, owner, w, time)? else {
                continue;
            };
            let progress = fingerprint(owner, w, &assignment);
            let since = previous
                .remove(&b.key)
                .filter(|(key, _)| key == &progress)
                .map_or(time, |(_, t)| t);
            if time >= since + IDLE && !c.query_row(
                "SELECT EXISTS(SELECT 1 FROM wake_inbox WHERE kind='worker.completed'
                 AND json_extract(details,'$.worker.key')=? AND json_extract(details,'$.progress')=?)",
                params![b.key,progress],|r|r.get::<_,bool>(0)).map_err(db)? {
                event(
                    c,
                    owner,
                    &format!("stall/{progress}"),
                    "worker.stalled",
                    json!({"worker":b,"progress":progress,"ready_since":since,"reason":reason}),
                    time,
                )?;
            }
            self.clocks.insert(b.key.clone(), (progress, since));
        }
        Ok(())
    }
}

fn fingerprint(owner: &Binding, w: &Live, assignment: &str) -> String {
    format!(
        "{:x}",
        Sha256::digest(json!([owner.key, w.binding.key, assignment, w.cursor]).to_string())
    )
}

pub(super) fn completion(
    c: &Connection,
    owner: &Binding,
    w: &Live,
    time: u64,
) -> Result<Option<String>> {
    Ok(unfinished(c, owner, w, time)?.map(|(assignment, _)| fingerprint(owner, w, &assignment)))
}

fn unfinished(
    c: &Connection,
    owner: &Binding,
    w: &Live,
    time: u64,
) -> Result<Option<(String, &'static str)>> {
    let b = &w.binding;
    // A confirmed delivery without any paired assistant output is actionable
    // even when the most recent assistant cursor belongs to the prior turn.
    let delivery: Option<(String, bool)> = c
        .prepare_cached(
            "SELECT e.message,NOT EXISTS(SELECT 1 FROM command_events a
         WHERE a.transport=e.transport AND a.host=e.host AND a.instance=e.instance
         AND a.message=e.message AND a.phase IN ('reply','failed'))
         FROM command_events e WHERE e.host=? AND e.instance=? AND e.phase='received'
         AND e.at>=? AND (e.transport='acp' OR json_extract(e.anchor,'$[0]')=?) AND json_extract(e.sender,'$.host')=? AND json_extract(e.sender,'$.instance')=?
         ORDER BY e.seq DESC LIMIT 1",
        )
        .map_err(db)?
        .query_row(
            params![
                b.host,
                b.instance,
                time.saturating_sub(86400),
                b.conversation,
                owner.host,
                owner.instance
            ],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(db)?;
    let assignment = if let Some((id, true)) = delivery {
        (id, "no_reply")
    } else if let (Some(id), Some(position)) = (&w.launch, &w.interrupted) {
        (format!("{id}/{position}"), "interrupted")
    } else if let Some(input) = w
        .input
        .as_ref()
        .filter(|i| i.unfinished && w.cursor.is_some())
    {
        if reply_origin(c, owner, w).unwrap_or("unknown") == "coordinator" {
            (format!("input/{}", input.position), "progress_only")
        } else if input.first
            && let Some(id) = &w.launch
        {
            (id.clone(), "progress_only")
        } else {
            return Ok(None);
        }
    } else {
        return Ok(None);
    };
    Ok(Some(assignment))
}
