//! Display-only associations. Never use this index to select an input or action target.
use crate::{attention::agent_scope, board::Ticket};
use rusqlite::Connection;
use std::{collections::HashMap, sync::Arc};

#[derive(Default)]
pub(super) struct Index {
    versions: String,
    // None marks conflicting evidence from different tickets.
    links: HashMap<(String, String, String), Option<i64>>,
}

impl Index {
    pub(super) fn read(db: &Connection, previous: Arc<Self>) -> rusqlite::Result<Arc<Self>> {
        // A ticket revision changes with its context and every launch receipt update.
        let versions:String=db.query_row("SELECT coalesce(group_concat(version),'') FROM (SELECT version FROM tickets t WHERE NOT EXISTS (SELECT 1 FROM ticket_deletions d WHERE d.id=t.id) ORDER BY rowid LIMIT 1000)",[],|r|r.get(0))?;
        if previous.versions == versions {
            return Ok(previous);
        }
        let mut index = Self {
            versions,
            ..Default::default()
        };
        let mut q=db.prepare("SELECT data FROM tickets t WHERE NOT EXISTS (SELECT 1 FROM ticket_deletions d WHERE d.id=t.id) ORDER BY rowid LIMIT 1000")?;
        for row in q.query_map([], |r| r.get::<_, String>(0))? {
            if let Ok(ticket) = serde_json::from_str::<Ticket>(&row?) {
                index.add(ticket);
            }
        }
        Ok(Arc::new(index))
    }

    fn add(&mut self, ticket: Ticket) {
        let mut record = |scope: &str, provider: &str, id: &str| {
            if scope.is_empty() || provider.is_empty() || id.is_empty() {
                return;
            }
            let entry = self
                .links
                .entry((scope.into(), provider.into(), id.into()))
                .or_insert(Some(ticket.number));
            if *entry != Some(ticket.number) {
                *entry = None
            }
        };
        let ctx = ticket.context;
        if let Some(endpoint) = ctx.endpoint {
            record(&endpoint, &ctx.provider, &ctx.conversation);
        }
        for run in ticket.runs {
            let Some(result) = run.result else { continue };
            let verified = &result["verified_conversation"];
            if verified["verified_at"].is_u64()
                && let Some(session) = verified["session"].as_str()
            {
                // A released launch's conversation may be resumed in another pane.
                record(&run.endpoint, &run.provider, session);
            } else if !run.released
                && result["replacement"] != true
                && result["found"] == true
                && let (Some(session), Some(window), Some(pane), Some(instance)) = (
                    result["session"].as_str(),
                    result["window"].as_str(),
                    result["pane"].as_str(),
                    result["identity"].as_str(),
                )
            {
                record(
                    &agent_scope(&run.endpoint, session, window, pane),
                    &run.provider,
                    instance,
                );
            }
        }
    }

    pub(super) fn lookup(
        &self,
        endpoint: &str,
        provider: &str,
        session: Option<&str>,
        scope: &str,
        instance: Option<&str>,
    ) -> Option<i64> {
        let find = |scope: &str, id: Option<&str>| {
            self.links
                .get(&(scope.into(), provider.into(), id?.into()))
                .copied()
        };
        match (find(endpoint, session), find(scope, instance)) {
            (Some(a), Some(b)) if a != b => None,
            (a, b) => a.or(b).flatten(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn unique_evidence_can_join_two_sessions_but_never_guesses() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE tickets(id TEXT,version TEXT,data TEXT); CREATE TABLE ticket_deletions(id TEXT);").unwrap();
        let mut ticket = json!({
         "id":"one","number":41,"revision":"a","title":"CC-99","description":"","status":"ready","priority":"normal","created_at":1,"updated_at":1,
         "context":{"endpoint":"e","provider":"pi","conversation":"first"},"checklist":[],
         "runs":[{"id":"r","host":"h","endpoint":"other","project":"/same","provider":"codex","prompt":"","created_at":1,"released":true,
          "result":{"verified_conversation":{"verified_at":1,"session":"second"}}},
          {"id":"s","host":"h","endpoint":"e","project":"/same","provider":"pi","prompt":"","created_at":2,"released":false,
          "result":{"found":true,"session":"$1","window":"@2","pane":"%3","identity":"original"}}]
        });
        db.execute(
            "INSERT INTO tickets VALUES('one','a',?1)",
            [ticket.to_string()],
        )
        .unwrap();
        let index = Index::read(&db, Arc::default()).unwrap();
        assert!(Arc::ptr_eq(
            &index,
            &Index::read(&db, index.clone()).unwrap()
        ));
        let scope = agent_scope("e", "$1", "@2", "%3");
        assert_eq!(index.lookup("e", "pi", Some("first"), "", None), Some(41));
        assert_eq!(
            index.lookup("other", "codex", Some("second"), "", None),
            Some(41)
        );
        assert_eq!(index.lookup("other", "pi", Some("first"), "", None), None);
        assert_eq!(
            index.lookup("e", "pi", None, &scope, Some("original")),
            Some(41)
        );
        assert_eq!(
            index.lookup("e", "pi", None, &scope, Some("replacement")),
            None
        );
        ticket["number"] = json!(42);
        ticket["runs"] = json!([]);
        db.execute(
            "INSERT INTO tickets VALUES('two','b',?1)",
            [ticket.to_string()],
        )
        .unwrap();
        let index = Index::read(&db, index).unwrap();
        assert_eq!(
            index.lookup("e", "pi", Some("first"), &scope, Some("original")),
            None
        );
        db.execute("INSERT INTO ticket_deletions VALUES('two')", [])
            .unwrap();
        let index = Index::read(&db, index).unwrap();
        assert_eq!(index.lookup("e", "pi", Some("first"), "", None), Some(41));
    }
}
