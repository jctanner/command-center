//! Only a scheduled launch and the acknowledged last reply can authorize this path.
use super::*;
use crate::{agents::Target, tmux_management, wakes};
use std::collections::HashMap;

#[derive(Clone, Serialize)]
pub(crate) struct RunGroup {
    pub(crate) id: String,
    title: String,
    due: i64,
    pub launch: String,
    #[serde(skip)]
    pub auto: bool,
    #[serde(skip)]
    host: String,
    #[serde(skip)]
    endpoint: String,
    #[serde(skip)]
    window: String,
    #[serde(skip)]
    pane: String,
    #[serde(skip)]
    instance: Option<String>,
}
impl RunGroup {
    pub fn matches(
        &self,
        host: &str,
        endpoint: &str,
        window: &str,
        pane: &str,
        instance: &str,
    ) -> bool {
        !instance.is_empty()
            && self.host == host
            && self.endpoint == endpoint
            && self.window == window
            && self.pane == pane
            && self.instance.as_deref().is_none_or(|i| i == instance)
    }
}
pub(crate) fn groups(
    c: &Connection,
    ids: Vec<String>,
) -> Result<HashMap<String, RunGroup>, ApiError> {
    let mut groups = HashMap::new();
    let mut q=c.prepare_cached("SELECT s.id,s.data,r.data FROM schedule_runs r JOIN schedules s ON s.id=r.id WHERE json_extract(r.data,'$.launch_id')=? AND r.phase='launched'").map_err(db)?;
    for launch in ids {
        let row: Option<(String, String, String)> = q
            .query_row([&launch], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .optional()
            .map_err(db)?;
        if let Some((id, config, run)) = row {
            let cfg: Schedule = decode(config)?;
            let r: Run = decode(run)?;
            let auto = r.manual_id.is_none()
                && r.close_when_done
                && r.close_status.is_none()
                && !cfg.retired
                && (cfg.fields.enabled || matches!(cfg.fields.timing, Timing::Once { .. }))
                && cfg.fields.close_when_done
                && cfg.endpoint == r.endpoint
                && cfg.fields.host == r.host;
            groups.insert(
                launch.clone(),
                RunGroup {
                    id,
                    title: cfg.fields.title,
                    due: r.due,
                    launch,
                    auto,
                    host: r.host,
                    endpoint: r.endpoint,
                    window: r.window.unwrap_or_default(),
                    pane: r.pane.unwrap_or_default(),
                    instance: r.instance,
                },
            );
        }
    }
    Ok(groups)
}
#[derive(Clone)]
pub(crate) struct Closing {
    pub group: RunGroup,
    pub target: Target,
    pub instance: String,
    pub conversation: String,
    pub cursor: String,
    pub worker: String,
    pub owner: String,
}
impl Closing {
    fn archived(&self, c: &Connection) -> Result<bool, ApiError> {
        c.query_row("SELECT EXISTS(SELECT 1 FROM schedule_runs WHERE id=? AND phase='launched'
            AND json_extract(data,'$.launch_id')=? AND json_extract(data,'$.instance')=?
            AND json_extract(data,'$.final_reply.conversation')=? AND json_extract(data,'$.final_reply.cursor')=?
            AND length(json_extract(data,'$.final_reply.text'))>0)",
            params![self.group.id,self.group.launch,self.instance,self.conversation,self.cursor],|r|r.get(0)).map_err(db)
    }
    fn archive(&self, c: &mut Connection, mut value: Value) -> Result<(), ApiError> {
        value["captured_at"] = json!(now());
        let report: FinalReply = serde_json::from_value(value).map_err(db)?;
        if report.cursor != self.cursor
            || report.conversation != self.conversation
            || report.text.trim().is_empty()
            || report.text.chars().count() > 16000
            || report
                .native_session
                .as_ref()
                .is_some_and(|id| id.len() > 256)
        {
            return Err(conflict("Missing or mismatched final report"));
        }
        let tx = c.transaction().map_err(db)?;
        let g = &self.group;
        let current = groups(&tx, vec![g.launch.clone()])?;
        if !current.get(&g.launch).is_some_and(|row| {
            row.auto
                && row.id == g.id
                && row.matches(
                    &g.host,
                    &g.endpoint,
                    &self.target.window,
                    &self.target.pane,
                    &self.instance,
                )
        }) {
            return Err(conflict("Scheduled agent changed"));
        }
        let count=tx.execute("UPDATE schedule_runs SET data=json_set(data,'$.instance',?3,'$.final_reply',json(?4))
            WHERE id=?1 AND json_extract(data,'$.launch_id')=?2 AND phase='launched' AND json_extract(data,'$.close_status') IS NULL",
            params![g.id,g.launch,self.instance,checked(&report)?]).map_err(db)?;
        if count != 1 {
            return Err(conflict("Schedule receipt changed"));
        }
        tx.commit().map_err(db)
    }
    fn reviewed(&self, c: &Connection) -> Result<bool, ApiError> {
        self.eligible_at(c, now())
    }
    fn eligible_at(&self, c: &Connection, time: i64) -> Result<bool, ApiError> {
        let g = &self.group;
        if !self.archived(c)? || !wakes::policy(c)?.permits_cleanup(&self.owner, &self.worker) {
            return Ok(false);
        }
        c.query_row("SELECT EXISTS(SELECT 1 FROM wake_inbox WHERE source=? AND kind='worker.reply' AND batch IS NOT NULL AND ack IS NOT NULL AND ack<=?
 AND json_extract(details,'$.reviewed_by')=? AND json_extract(details,'$.scheduled_launch')=?
 AND json_extract(details,'$.worker.instance')=? AND json_extract(details,'$.worker.conversation')=?)
 AND NOT EXISTS(SELECT 1 FROM wake_inbox WHERE ack IS NULL AND json_extract(details,'$.worker.key')=?)
 AND NOT EXISTS(SELECT 1 FROM agent_outbox WHERE phase IN ('queued','submitting','submitted','blocked','uncertain') AND json_extract(data,'$.instance')=? AND json_extract(data,'$.host')=?)",
 params![format!("reply/{}/{}",self.worker,self.cursor),time-600,self.owner,g.launch,self.instance,self.conversation,self.worker,self.instance,g.host],|r|r.get(0)).map_err(db)
    }
    pub fn guard(&self) -> Value {
        json!({"launch":self.group.launch,"conversation":self.conversation,"cursor":self.cursor})
    }
    fn claim_once(&self, c: &mut Connection) -> Result<(), ApiError> {
        let tx = c.transaction().map_err(db)?;
        let g = &self.group;
        let current = groups(&tx, vec![g.launch.clone()])?;
        if !self.reviewed(&tx)?
            || !current.get(&g.launch).is_some_and(|row| {
                row.auto
                    && row.id == g.id
                    && row.matches(
                        &g.host,
                        &g.endpoint,
                        &self.target.window,
                        &self.target.pane,
                        &self.instance,
                    )
            })
        {
            return Err(conflict("Schedule or acknowledgement changed"));
        }
        let claimed=tx.execute(
            "UPDATE schedule_runs SET data=json_set(data,'$.close_status','attempted',
              '$.instance',?3,'$.note','Close claimed once. Inspect before taking any further action.')
             WHERE id=?1 AND phase='launched' AND json_extract(data,'$.launch_id')=?2
               AND json_extract(data,'$.close_status') IS NULL",
            params![g.id,g.launch,self.instance]).map_err(db)?;
        if claimed != 1 {
            return Err(conflict("Close already claimed"));
        }
        tx.commit().map_err(db)
    }
    pub async fn claim(&self, s: &AppState) -> Result<(), ApiError> {
        let run = self.clone();
        s.board.with(move |c| run.claim_once(c)).await
    }
    pub async fn check(self, s: &Arc<AppState>) -> Result<(), ApiError> {
        let run = self.clone();
        // Save while the exact worker is still available, independently of acknowledgement.
        let (archived, eligible) = s
            .board
            .with(move |c| Ok((run.archived(c)?, run.reviewed(c)?)))
            .await?;
        if !archived {
            let _slot = s
                .file_slots
                .try_acquire()
                .map_err(|_| conflict("Machine operations busy"))?;
            let machine = s.registry.get(&self.group.host).await?;
            if machine.connection_revision != self.target.connection_revision
                || crate::attention::scope(&machine.config, "", "", "").0 != self.group.endpoint
            {
                return Ok(());
            }
            let mut req = self.target.request();
            req["action"] = json!("schedule_report");
            req["scheduled"] = self.guard();
            req["identity"] = json!(self.instance);
            let value = crate::agents::result(machine.transport.agent_request(req).await?)?;
            if s.registry.get(&self.group.host).await?.connection_revision
                != self.target.connection_revision
            {
                return Ok(());
            }
            return s.board.with(move |c| self.archive(c, value)).await;
        }
        if !eligible {
            return Ok(());
        }
        let _lock = s
            .schedule_dispatch
            .try_lock()
            .map_err(|_| conflict("Schedule dispatch running"))?;
        let machine = s.registry.get(&self.group.host).await?;
        if machine.connection_revision != self.target.connection_revision
            || crate::attention::scope(&machine.config, "", "", "").0 != self.group.endpoint
        {
            return Ok(());
        }
        let result = tmux_management::scheduled_close(s, &self.group.host, &self).await;
        let (state, note) = match &result {
            Ok(()) => (
                "closed",
                "Final reply saved. Closed after the ten-minute acknowledgement grace period.",
            ),
            Err(e) if e.0 == StatusCode::CONFLICT => {
                ("held", "Close refused. Inspect the original window.")
            }
            Err(_) => (
                "uncertain",
                "Close outcome uncertain. Inspect the original window. No automatic retry.",
            ),
        };
        let g = self.group;
        s.board.with(move|c|{
            let phase=if state=="closed"{"finished"}else{"launched"};
            c.execute(
                "UPDATE schedule_runs SET phase=?1,data=json_set(data,'$.phase',?1,'$.close_status',?2,'$.note',?3)
                 WHERE id=?4 AND json_extract(data,'$.launch_id')=?5 AND json_extract(data,'$.close_status')='attempted'",
                params![phase,state,note,g.id,g.launch]).map_err(db)?;
            Ok(())
        }).await?;
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_exact_ack_allows_one_claim() {
        let mut c = Connection::open_in_memory().unwrap();
        super::super::init(&c).unwrap();
        wakes::init(&c).unwrap();
        c.execute_batch("CREATE TABLE agent_outbox(phase TEXT,data TEXT);")
            .unwrap();
        let schedule = json!({"title":"Hourly","id":"schedule","revision":1,"endpoint":"ep","host":"host","enabled":true,"singleton":false,"provider":"pi","path":"/tmp","prompt":"report","timing":{"kind":"cron","expression":"0 * * * *","timezone":"UTC"},"close_when_done":true});
        c.execute(
            "INSERT INTO schedules VALUES('schedule',1,NULL,?)",
            [schedule.to_string()],
        )
        .unwrap();
        let mut r = json!({"due":1,"phase":"launched","note":"","host":"host","endpoint":"ep","launch_id":"launch","pane":"%2","window":"@2"});
        c.execute(
            "INSERT INTO schedule_runs VALUES('schedule',1,'launched',?)",
            [r.to_string()],
        )
        .unwrap();
        let group = |c: &Connection| {
            groups(c, vec!["launch".into()])
                .unwrap()
                .remove("launch")
                .unwrap()
        };
        assert!(!group(&c).auto);
        r["close_when_done"] = json!(true);
        c.execute("UPDATE schedule_runs SET data=?", [r.to_string()])
            .unwrap();
        let binding = |key: &str| json!({"key":key,"host":"host","instance":key,"name":key,"conversation":"thread","pane":"%2"});
        let policy = json!({"revision":1,"owner":binding("owner"),"workers":[{"worker":binding("process"),"cursor":"last"}],"paused":false,"reason":""});
        c.execute("INSERT INTO wake_policy VALUES(1,?)", [policy.to_string()])
            .unwrap();
        let run = Closing {
            group: group(&c),
            target: serde_json::from_value(
                json!({"session":"$2","window":"@2","pane":"%2","connection_revision":"rev"}),
            )
            .unwrap(),
            instance: "process".into(),
            conversation: "thread".into(),
            cursor: "last".into(),
            worker: "process".into(),
            owner: "owner".into(),
        };
        let details = json!({"scheduled_launch":"launch","worker":binding("process")});
        c.execute(
            "INSERT INTO wake_inbox VALUES(1,'reply/process/last','worker.reply',1,?,'batch',NULL)",
            [details.to_string()],
        )
        .unwrap();
        assert!(!run.reviewed(&c).unwrap());
        c.execute_batch("UPDATE wake_inbox SET ack=2;").unwrap();
        assert!(!run.reviewed(&c).unwrap()); // Dismissal is not acknowledgement.
        c.execute_batch("UPDATE wake_inbox SET details=json_set(details,'$.reviewed_by','owner');")
            .unwrap();
        assert!(!run.reviewed(&c).unwrap()); // Even an old ack cannot close without a report.
        let report =
            json!({"cursor":"last","conversation":"thread","text":"exact reply","truncated":false});
        let mut wrong = report.clone();
        wrong["cursor"] = json!("older");
        assert!(run.archive(&mut c, wrong).is_err());
        run.archive(&mut c, report).unwrap();
        assert!(!run.eligible_at(&c, 601).unwrap());
        assert!(run.eligible_at(&c, 602).unwrap());
        assert!(run.reviewed(&c).unwrap());
        assert!(
            !Closing {
                cursor: "new".into(),
                ..run.clone()
            }
            .reviewed(&c)
            .unwrap()
        );
        assert!(
            !Closing {
                instance: "replacement".into(),
                ..run.clone()
            }
            .reviewed(&c)
            .unwrap()
        );
        c.execute(
            "INSERT INTO agent_outbox VALUES('queued',?)",
            [binding("process").to_string()],
        )
        .unwrap();
        assert!(run.claim_once(&mut c).is_err());
        c.execute_batch("UPDATE agent_outbox SET phase='seen';")
            .unwrap();
        run.claim_once(&mut c).unwrap();
        let saved: Run = decode(
            c.query_row("SELECT data FROM schedule_runs", [], |r| r.get(0))
                .unwrap(),
        )
        .unwrap();
        assert_eq!(saved.final_reply.unwrap().text, "exact reply");
        assert!(run.claim_once(&mut c).is_err());
    }
}
