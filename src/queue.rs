//! Observed agent state. Provider evidence and inferred terminal prompts stay distinct.
mod tickets;
use crate::{AppState, tmux};
use axum::{Json, extract::State};
use futures_util::{StreamExt, stream};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::sync::Mutex;

#[derive(Default)]
pub(crate) struct Queue {
    cache: Mutex<Option<(Instant, u64, Snapshot)>>,
    epoch: AtomicU64,
    tickets: Mutex<Arc<tickets::Index>>,
}
impl Queue {
    pub(crate) fn invalidate(&self) {
        self.epoch.fetch_add(1, Ordering::Relaxed);
        if let Ok(mut cache) = self.cache.try_lock() {
            *cache = None;
        }
    }
}
#[derive(Clone, Serialize)]
pub(crate) struct Snapshot {
    #[serde(skip_serializing_if = "Vec::is_empty")]
    workflow_runs: Vec<serde_json::Value>,
    layout: Option<crate::agent_layout::Layout>,
    checked_at: u64,
    hosts: Vec<HostResult>,
}
#[derive(Clone, Serialize)]
struct HostResult {
    id: String,
    name: String,
    connection_revision: String,
    error: Option<String>,
    limited: bool,
    items: Vec<Item>,
}
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum AgentState {
    Working,
    Ready,
    Approval,
    AwaitingTrust,
    RateLimited,
    Unknown,
    Disconnected,
}
#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct Activity {
    pub state: AgentState,
    source: String,
    reason: String,
    evidence_at: Option<u64>,
    observed_at: u64,
    #[serde(default)]
    pub transition: Option<String>,
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
impl Activity {
    fn unknown(reason: &str) -> Self {
        Self {
            state: AgentState::Unknown,
            source: "none".into(),
            reason: reason.into(),
            evidence_at: None,
            observed_at: now(),
            transition: None,
        }
    }
    pub(crate) fn from_value(value: &serde_json::Value, context: &str) -> Self {
        let mut activity: Self = serde_json::from_value(value.clone())
            .unwrap_or_else(|_| Self::unknown("Provider status unavailable"));
        if !matches!(
            activity.source.as_str(),
            "pi_bridge" | "terminal_question" | "claude_input" | "folder_trust" | "terminal_prompt"
        ) && prompt(context).is_some()
        {
            activity = Self {
                state: AgentState::Approval,
                source: "terminal_prompt".into(),
                reason: "Possible approval prompt detected in terminal output".into(),
                evidence_at: Some(now()),
                observed_at: now(),
                transition: None,
            };
        }
        activity
    }
}
#[derive(Clone, Serialize)]
struct Item {
    #[serde(skip)]
    original_launch: Option<(String, String)>,
    #[serde(skip)]
    reply_turn: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    schedule: Option<crate::schedules::RunGroup>,
    #[serde(skip_serializing_if = "Option::is_none")]
    wake_watch: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    wake_control: Option<Value>,
    #[serde(skip)]
    linked: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    ticket_number: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    acp: Option<Value>,
    id: String,
    session: String,
    session_name: String,
    window: String,
    window_name: String,
    pane: String,
    project: String,
    agent: String,
    prompt: String,
    context: String,
    status: String,
    activity: Activity,
    last_seen: u64,
    runtime_seconds: Option<u64>,
    attention: crate::attention::View,
    card: crate::agent_cards::Card,
    background_tasks: Value,
    folder_trust: Value,
    token_metrics: Value,
}
type PaneTarget = (String, String, String);
fn retain_disconnected(
    items: &mut Vec<Item>,
    previous: &[Item],
    at: u64,
    reason: &str,
    present: Option<&HashSet<PaneTarget>>,
) {
    for old in previous {
        if at.saturating_sub(old.last_seen) > 300
            || items.iter().any(|item| item.id == old.id)
            || present.is_some_and(|targets| {
                !targets.contains(&(old.session.clone(), old.window.clone(), old.pane.clone()))
            })
        {
            continue;
        }
        let mut item = old.clone();
        item.status = "disconnected".into();
        if item.token_metrics.is_object() {
            item.token_metrics["stale"] = json!(true);
        }
        item.activity = Activity {
            state: AgentState::Disconnected,
            source: "transport".into(),
            reason: reason.into(),
            evidence_at: Some(old.last_seen),
            observed_at: at,
            transition: None,
        };
        items.push(item);
    }
}
pub(crate) fn prompt(text: &str) -> Option<String> {
    let lines: Vec<_> = text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    // Require a recognizable question and actual choices in the screen's tail.
    // General shell output, agent activity, and an idle input cursor aren't requests.
    let tail = &lines[lines.len().saturating_sub(16)..];
    let question = tail.iter().rposition(|line| {
        let l = line.to_lowercase();
        [
            "would you like",
            "do you want",
            "allow ",
            "approve",
            "permission",
            "proceed?",
            "(y/n)",
        ]
        .iter()
        .any(|s| l.contains(s))
    })?;
    let choices = tail[question..].iter().any(|l| {
        let l = l.trim_start_matches(['❯', '›', '>', ' ']);
        l.starts_with("1.") || l.starts_with("1)") || l.to_lowercase().contains("(y/n)")
    });
    let footer = tail.last()?.to_lowercase();
    let live = footer.contains("esc")
        || footer.contains("enter")
        || footer.contains("(y/n)")
        || footer.starts_with("2.")
        || footer.starts_with("3.")
        || footer.starts_with("2)")
        || footer.starts_with("3)");
    (choices && live).then(|| tail[question].chars().take(240).collect())
}
async fn hydrate(state: &AppState, mut snapshot: Snapshot) -> Snapshot {
    if let Some(p) = state.shadow.clone() {
        snapshot.workflow_runs = state
            .board
            .with(move |c| crate::schedules::shadow::feed(c, p.id))
            .await
            .unwrap_or_default();
    }
    for host in &mut snapshot.hosts {
        for item in &mut host.items {
            let current = state.attention.view(&item.attention.key).await;
            // Detail reads can observe a replacement or a new prompt before the
            // four-second queue cache expires. Never combine the two identities.
            if current.instance != item.attention.instance
                || (item.activity.state == AgentState::Approval
                    && current.open_approval_revision != item.attention.open_approval_revision)
            {
                item.linked = false;
                item.status = "disconnected".into();
                item.activity.state = AgentState::Disconnected;
                item.activity.reason = "Agent or request changed. Refreshing inventory.".into();
                state.queue.invalidate();
                continue;
            }
            item.attention = current;
            item.attention.needs_attention = matches!(
                item.activity.state,
                AgentState::Approval | AgentState::AwaitingTrust
            ) || item.attention.unread();
        }
    }
    let scopes = snapshot
        .hosts
        .iter()
        .flat_map(|h| {
            h.items
                .iter()
                .map(|i| (i.attention.key.clone(), i.attention.instance.clone()))
        })
        .collect();
    if let Ok(cards) = crate::agent_cards::views(state, scopes).await {
        for (item, card) in snapshot
            .hosts
            .iter_mut()
            .flat_map(|h| h.items.iter_mut())
            .zip(cards)
        {
            item.card = card;
        }
    }
    let launches: Vec<_> = snapshot
        .hosts
        .iter()
        .flat_map(|h| &h.items)
        .filter_map(|i| i.original_launch.as_ref().map(|(_, id)| id.clone()))
        .collect();
    if let Ok((layout, policy, groups)) = state
        .board
        .with(move |c| {
            Ok((
                crate::agent_layout::read(c).ok(),
                crate::wakes::policy(c).ok(),
                crate::schedules::groups(c, launches)?,
            ))
        })
        .await
    {
        snapshot.layout = layout;
        for h in &mut snapshot.hosts {
            for i in &mut h.items {
                if let Some((endpoint, id)) = &i.original_launch
                    && let Some(group) = groups.get(id)
                    && group.matches(&h.id, endpoint, &i.window, &i.pane, &i.attention.instance)
                {
                    i.schedule = Some(group.clone());
                }
            }
        }
        if let Some(policy) = policy.filter(|p| p.enabled()) {
            let coverage = policy.coverage(&snapshot.wake_targets());
            for item in snapshot.hosts.iter_mut().flat_map(|h| &mut h.items) {
                if let Some((status, worker, revision)) = coverage.get(&item.id) {
                    item.wake_watch = Some(status);
                    item.wake_control = Some(json!({"worker":worker,"revision":revision}));
                }
            }
        }
    }
    snapshot
}
pub(crate) async fn snapshot(State(state): State<Arc<AppState>>) -> Json<Snapshot> {
    let mut cache = state.queue.cache.lock().await;
    if let Some((at, epoch, value)) = &*cache
        && *epoch == state.queue.epoch.load(Ordering::Relaxed)
        && at.elapsed() < Duration::from_secs(4)
    {
        return Json(hydrate(&state, value.clone()).await);
    }
    let previous = cache
        .as_ref()
        .map(|(_, _, snapshot)| snapshot.hosts.clone())
        .unwrap_or_default();
    let epoch = state.queue.epoch.load(Ordering::Relaxed);
    crate::machines::discover(&state);
    let hosts = state.registry.list().await.hosts;
    let tickets = {
        let mut cached = state.queue.tickets.lock().await;
        let previous = cached.clone();
        let index = state
            .board
            .with(move |db| {
                tickets::Index::read(db, previous).map_err(|_| {
                    crate::ApiError(
                        axum::http::StatusCode::INTERNAL_SERVER_ERROR,
                        "Ticket index unavailable".into(),
                    )
                })
            })
            .await
            .unwrap_or_default();
        *cached = index.clone();
        index
    };
    let results = stream::iter(hosts.into_iter().map(|host| {
        let state = state.clone();
        let tickets=tickets.clone();
        let before = previous.iter().find(|h| h.id == host.id && h.connection_revision == host.connection_revision).map(|h| h.items.clone()).unwrap_or_default();
        async move {
            let mut result = HostResult { id:host.id.clone(), name:host.name, connection_revision:host.connection_revision.clone(), error:None, limited:false, items:vec![] };
            let mut present=None;
            let mut card_links=Vec::new();
            let scan = async {
                let machine = state.registry.get(&host.id).await.map_err(|e| anyhow::anyhow!(e.1))?;
                let inventory = tmux::inventory(&machine.transport).await?;
                present=Some(inventory.sessions.iter().flat_map(|s|s.windows.iter().flat_map(move|w|w.panes.iter().map(move|p|(s.id.clone(),w.id.clone(),p.id.clone())))).collect::<HashSet<PaneTarget>>());
                if inventory.sessions.is_empty() {return Ok::<(),anyhow::Error>(())}
                // One bounded process-discovery RPC per host, not per shell pane.
                // Keep the cheap tmux-name fallback for hosts without /proc support.
                let mut acp_panes=HashSet::new();
                if let Ok(value)=machine.transport.acp_request(json!({"action":"inventory"})).await {
                    result.limited|=value["ok"]["limited"]==true;
                    if let Some(agents)=value["ok"]["agents"].as_array(){for agent in agents.iter().take(64){
                        if agent["state"]=="unavailable" {continue}
                        let target=&agent["target"];
                        let Some((session,window,pane))=inventory.sessions.iter().find_map(|s|s.windows.iter().find_map(|w|w.panes.iter().find(|p|target["session"]==s.id&&target["window"]==w.id&&target["pane"]==p.id).map(|p|(s,w,p)))) else {continue};
                        let Ok(observed)=crate::acp::enrich(&state,&machine.config,agent).await else{result.limited=true;continue};
                        acp_panes.insert(pane.id.clone());
                        let activity=Activity::from_value(&observed["activity"],"");
                        let attention=serde_json::from_value(observed["read_state"].clone()).unwrap_or_default();
                        let ticket_number=tickets.lookup(&crate::attention::scope(&machine.config,"","","").0,agent["provider"].as_str().unwrap_or(""),agent["session_id"].as_str(),"",None);
                        result.items.push(Item{reply_turn:if agent["reply_cursor"]==observed["read_state"]["reply_cursor"]{agent["_reply_turn"].as_str().map(str::to_owned)}else{None},original_launch:None,schedule:None,wake_watch:None,wake_control:None,linked:agent["session_id"].is_string(),ticket_number,acp:Some(json!({"wake_ready":agent["wake_ready"],"command_running":agent["command_running"]==true,"broker":agent["broker"],"instance":agent["instance"],"conversation":agent["session_id"],"endpoint":crate::attention::scope(&machine.config,"","","").0})),id:format!("{}/{}/{}/{}/{}",host.id,host.connection_revision,session.id,window.id,pane.id),session:session.id.clone(),session_name:session.name.clone(),window:window.id.clone(),window_name:window.name.clone(),pane:pane.id.clone(),project:agent["path"].as_str().unwrap_or("").into(),agent:agent["provider"].as_str().unwrap_or("claude").into(),prompt:agent["permission_title"].as_str().unwrap_or("ACP agent").into(),context:String::new(),status:if activity.state==AgentState::Approval{"attention"}else if activity.state==AgentState::Disconnected{"disconnected"}else{"live"}.into(),activity,last_seen:now(),runtime_seconds:agent["runtime_seconds"].as_u64(),attention,card:Default::default(),background_tasks:Value::Null,folder_trust:Value::Null,token_metrics:observed["token_metrics"].clone()});
                    }} else { result.limited=true; }
                } else { result.limited=true; }
                let discovery=machine.transport.agent_request(json!({"action":"discover_agents"})).await;
                let mut providers=std::collections::HashMap::new();
                if let Ok(value)=discovery && let Some(agents)=value["ok"]["agents"].as_array() {
                    result.limited |= value["ok"]["limited"]==true;
                    for agent in agents.iter().take(256) {
                        if let (Some(pane),Some(provider))=(agent["pane"].as_str(),agent["provider"].as_str())
                            && matches!(provider,"codex"|"claude"|"pi"|"goose") {
                            providers.insert(pane.to_owned(),provider.to_owned());
                        }
                    }
                } else { result.limited=true; }
                let mut seen = std::collections::HashSet::new();
                for session in inventory.sessions {
                    for window in session.windows {
                        for pane in window.panes {
                            if acp_panes.contains(&pane.id){continue}
                            let command = pane.command.to_lowercase();
                            let hinted=if command.contains("codex"){Some("codex")}else if command.contains("claude"){Some("claude")}else if command=="pi"||command=="pi-coding-agent"{Some("pi")}else if command=="goose"{Some("goose")}else{None};
                            let provider=providers.get(&pane.id).cloned().or_else(||hinted.map(str::to_owned));
                            let Some(provider)=provider else {continue;};
                            if !seen.insert(pane.id.clone()) { continue; }
                            if seen.len() > 256 { result.limited = true; continue; }
                            let (endpoint,attention_key)=crate::attention::scope(&machine.config,&session.id,&window.id,&pane.id);
                            let (watch,version)=state.attention.observation_args(&attention_key).await;
                            let observation = state.token_metrics.observe(&machine.connection_revision,&machine.transport,json!({"action":"status", "session":session.id,"window":window.id,"pane":pane.id,"conversation":watch,"known_reply_version":version})).await;
                            let mut ticket_number=None;
                            let mut linked=false;let mut original_launch=None;
                            let (context, activity, instance, reply, background_tasks, folder_trust, token_metrics, runtime_seconds) = match observation {
                                // A dead/replaced foreground process is retained below
                                // with its original last-seen time, never refreshed as live.
                                Ok(value) if value["status"] == 409 => continue,
                                Ok(value) if value.get("ok").is_some() => {
                                    let value = &value["ok"];
                                    let text = value["context"].as_str().unwrap_or("").to_owned();
                                    let activity = Activity::from_value(&value["activity"], &text);
                                    let instance=value["instance"].as_str().map(str::to_owned);
                                    original_launch=value["original_launch"].as_str().map(|id|(endpoint.clone(),id.to_owned()));
                                    crate::agent_cards::observe_launch(&state,&endpoint,&attention_key,value).await;
                                    let link=crate::agent_cards::verified_link(&endpoint,&provider,&attention_key,value);
                                    let conversation=link.as_ref().and_then(|_|value["card_link"]["session"].as_str());
                                    linked=link.is_some() && value["reply"]["conversation"]==value["card_link"]["candidate_id"];
                                    ticket_number=tickets.lookup(&endpoint,&provider,conversation,&attention_key,instance.as_deref());
                                    if let Some(link)=link {
                                        card_links.push(link);
                                    }
                                    if let Some(identity)=instance.as_deref(){
                                        crate::signals::replies(&state.board,&host.id,identity,&value["reply"]["_answered"]).await;
                                    }
                                    let reply=serde_json::from_value::<crate::attention::Reply>(value["reply"].clone()).ok();
                                    (text, activity, instance, reply, value["background_tasks"].clone(),crate::folder_trust::prompt_view(&value["folder_trust"]),value["token_metrics"].clone(),value["runtime_seconds"].as_u64())
                                }
                                _ => (String::new(), Activity::unknown("Agent observation unavailable; refresh or open terminal"),None,None,Value::Null,Value::Null,Value::Null,None),
                            };
                            let attention=match state.attention.observe((&attention_key,&endpoint),instance.as_deref(),&activity,reply,true,None).await {
                                Ok(view)=>view,
                                Err(error)=>{result.error=Some(error.1);crate::attention::View::default()},
                            };
                            let detected = if activity.source=="terminal_question" {Some(activity.reason.chars().take(240).collect())} else {prompt(&context)};
                            result.items.push(Item {
                                reply_turn:None,original_launch,schedule:None,wake_watch:None,wake_control:None,linked,ticket_number,
                                id:format!("{}/{}/{}/{}/{}",host.id,host.connection_revision,session.id,window.id,pane.id),
                                session:session.id.clone(), session_name:session.name.clone(), window:window.id.clone(), window_name:window.name.clone(),
                                pane:pane.id, project:pane.cwd, agent:provider,
                                status:if matches!(activity.state,AgentState::Approval|AgentState::AwaitingTrust) {"attention"} else {"live"}.into(),
                                prompt:detected.unwrap_or_else(|| if activity.state == AgentState::Approval {if matches!(activity.source.as_str(),"pi_bridge"|"claude_input") {"Agent is waiting for input"} else if activity.source=="terminal_question" {&activity.reason} else {"Agent is awaiting approval"}} else {"Live agent"}.into()),
                                context:context.chars().take(24000).collect(), activity, last_seen:now(), attention,card:Default::default(),background_tasks,folder_trust,token_metrics,runtime_seconds,acp:None,
                            });
                        }
                    }
                }
                Ok::<_, anyhow::Error>(())
            };
            match tokio::time::timeout(Duration::from_secs(13), scan).await {
                Ok(Ok(())) => {},
                Ok(Err(e)) => result.error = Some(e.to_string()),
                Err(_) => result.error = Some("Scan timed out".into()),
            }
            // Never retain observations across an endpoint edit or host removal.
            if !state.registry.get(&host.id).await.is_ok_and(|m| m.connection_revision == host.connection_revision) {
                result.items.clear(); result.error = Some("Machine changed; refreshing".into()); return result;
            }
            let reason = if result.error.is_some() { "Machine unavailable; showing last observed agent" } else if result.limited { "Agent was not observed within the scan limit" } else { "Agent is no longer foreground in this pane" };
            // A complete scan establishes absence, including exited agents whose
            // tmux pane remains alive. Only incomplete/unavailable scans need grace.
            if result.error.is_none() && !result.limited {
                if !card_links.is_empty() && let Err(error)=state.board.with(move |db| crate::agent_cards::reconcile(db,card_links)).await {
                    eprintln!("Agent card recovery skipped: {}",error.1);
                }
                present=Some(result.items.iter().map(|item|(item.session.clone(),item.window.clone(),item.pane.clone())).collect());
            }
            retain_disconnected(&mut result.items, &before, now(), reason,present.as_ref());
            result
        }
    })).buffer_unordered(4).collect().await;
    let snapshot = Snapshot {
        workflow_runs: vec![],
        layout: None,
        checked_at: now(),
        hosts: results,
    };
    *cache = Some((Instant::now(), epoch, snapshot.clone()));
    Json(hydrate(&state, snapshot).await)
}
impl Snapshot {
    pub(crate) fn observe_metrics(
        &self,
        tracker: &mut crate::telemetry::Tracker,
    ) -> crate::telemetry::Sample {
        let mut sample = crate::telemetry::Sample::default();
        tracker.begin();
        for h in &self.hosts {
            sample.missing_hosts += u64::from(h.error.is_some() || h.limited);
            if h.error.is_some() {
                continue;
            }
            sample.hosts += 1;
            for i in &h.items {
                if i.linked
                    && i.activity.state != AgentState::Disconnected
                    && !i.attention.instance.is_empty()
                {
                    tracker.observe(
                        &mut sample,
                        &h.connection_revision,
                        &i.agent,
                        i.activity.state == AgentState::Working,
                        &i.token_metrics,
                    );
                }
            }
        }
        sample
    }
    pub(crate) fn capacity_agents(&self) -> Vec<(String, String, String, String, Value)> {
        let mut rows = vec![];
        for h in &self.hosts {
            if h.error.is_some() {
                continue;
            }
            for i in &h.items {
                if !i.linked
                    || i.activity.state == AgentState::Disconnected
                    || i.attention.instance.is_empty()
                {
                    continue;
                }
                let metrics = &i.token_metrics;
                let provider = if i.agent == "pi" {
                    format!("pi/{}", metrics["upstream"].as_str().unwrap_or("unknown"))
                } else {
                    i.agent.clone()
                };
                let name = if i.card.name.is_empty() {
                    &i.window_name
                } else {
                    &i.card.name
                };
                rows.push((h.id.clone(),h.name.clone(),h.connection_revision.clone(),provider,json!({"name":name,"state":i.activity.state,"limit":(i.activity.state==AgentState::RateLimited).then_some(&i.activity.reason),"transport":if i.acp.is_some(){"ACP"}else{"native"},"model":metrics["model"],"tokens":metrics["session"]["total"],"windows":metrics["windows"]})));
            }
        }
        rows
    }
    pub(crate) fn wake_targets(&self) -> Vec<crate::wakes::Live> {
        let mut targets = vec![];
        for h in &self.hosts {
            if h.error.is_some() {
                continue;
            }
            for item in &h.items {
                if !item.linked
                    || item.activity.state == AgentState::Disconnected
                    || item.attention.instance.is_empty()
                {
                    continue;
                }
                let Some(conversation) = item.attention.history_id.clone() else {
                    continue;
                };
                let name = if item.card.name.is_empty() {
                    &item.window_name
                } else {
                    &item.card.name
                };
                let ready = item.activity.state == AgentState::Ready
                    && matches!(
                        item.activity.source.as_str(),
                        "acp_broker"
                            | "pi_bridge"
                            | "claude_registry"
                            | "claude_events"
                            | "codex_events"
                    );
                let mut live = crate::wakes::Live::new(
                    &h.id,
                    name,
                    &item.attention,
                    conversation,
                    ready,
                    item.acp.clone(),
                    crate::agents::Target {
                        session: item.session.clone(),
                        window: item.window.clone(),
                        pane: item.pane.clone(),
                        connection_revision: h.connection_revision.clone(),
                        conversation: None,
                        before: None,
                        known_version: None,
                        known_branch: None,
                    },
                );
                live.turn = item.reply_turn.clone();
                live.launch = item
                    .original_launch
                    .as_ref()
                    .map(|(_, id)| id.clone())
                    .or_else(|| item.schedule.as_ref().map(|g| g.launch.clone()));
                live.schedule = item.schedule.clone().filter(|g| g.auto);
                if item.acp.is_none() && !matches!(item.agent.as_str(), "pi" | "claude" | "codex") {
                    live.supported = false;
                }
                if item.activity.state == AgentState::Approval
                    && item.activity.source != "terminal_question"
                {
                    live.approval = item.attention.open_approval_revision;
                }
                targets.push(live);
            }
        }
        targets
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn disconnection_keeps_last_seen_and_expires_without_refreshing_it() {
        let item = Item {
            wake_watch: None,
            wake_control: None,
            reply_turn: None,
            original_launch: None,
            schedule: None,
            ticket_number: None,
            id: "target".into(),
            session: "$0".into(),
            session_name: "s".into(),
            window: "@0".into(),
            window_name: "w".into(),
            pane: "%0".into(),
            project: "/tmp".into(),
            agent: "codex".into(),
            prompt: "Live agent".into(),
            context: String::new(),
            status: "live".into(),
            activity: Activity::unknown("No evidence"),
            last_seen: 100,
            runtime_seconds: Some(60),
            attention: crate::attention::View::default(),
            card: Default::default(),
            background_tasks: Value::Null,
            folder_trust: Value::Null,
            token_metrics: Value::Null,
            linked: false,
            acp: None,
        };
        let mut items = vec![];
        retain_disconnected(
            &mut items,
            std::slice::from_ref(&item),
            200,
            "Host offline",
            None,
        );
        assert_eq!(items[0].activity.state, AgentState::Disconnected);
        assert_eq!(items[0].last_seen, 100);
        let mut expired = vec![];
        retain_disconnected(&mut expired, &items, 401, "Host offline", None);
        assert!(expired.is_empty());
        let mut live = vec![item.clone()];
        retain_disconnected(&mut live, &items, 201, "Host offline", None);
        assert_eq!(live.len(), 1);
        assert_eq!(live[0].activity.state, AgentState::Unknown);
    }
    #[test]
    fn confirmed_deleted_targets_are_not_retained_but_probe_failures_are() {
        let old = Item {
            wake_watch: None,
            wake_control: None,
            reply_turn: None,
            original_launch: None,
            schedule: None,
            ticket_number: None,
            id: "old".into(),
            session: "$1".into(),
            session_name: "work".into(),
            window: "@1".into(),
            window_name: "agent".into(),
            pane: "%1".into(),
            project: "/tmp".into(),
            agent: "codex".into(),
            prompt: "Live agent".into(),
            context: String::new(),
            status: "live".into(),
            activity: Activity::unknown("Unavailable"),
            last_seen: 100,
            runtime_seconds: Some(60),
            attention: Default::default(),
            card: Default::default(),
            background_tasks: Value::Null,
            folder_trust: Value::Null,
            token_metrics: Value::Null,
            linked: false,
            acp: None,
        };
        let mut missing = vec![];
        retain_disconnected(
            &mut missing,
            std::slice::from_ref(&old),
            101,
            "Unavailable",
            Some(&HashSet::new()),
        );
        assert!(missing.is_empty());
        let present = HashSet::from([("$1".into(), "@1".into(), "%1".into())]);
        let mut existing = vec![];
        retain_disconnected(
            &mut existing,
            std::slice::from_ref(&old),
            101,
            "Probe failed",
            Some(&present),
        );
        assert_eq!(existing.len(), 1);
        assert_eq!(existing[0].activity.state, AgentState::Disconnected);
        let wrong_session = HashSet::from([("$2".into(), "@1".into(), "%1".into())]);
        let mut moved = vec![];
        retain_disconnected(&mut moved, &[old], 101, "Moved", Some(&wrong_session));
        assert!(moved.is_empty());
    }
    #[test]
    fn native_pi_status_is_not_overridden_by_old_terminal_prompts() {
        let activity = Activity::from_value(
            &json!({"state":"working","source":"pi_bridge","reason":"Native bridge","observed_at":1}),
            "Do you want to proceed? (y/n)",
        );
        assert_eq!(activity.state, AgentState::Working);
    }
    #[test]
    fn native_question_sources_are_not_reclassified_as_tool_permissions() {
        for source in ["terminal_question", "claude_input"] {
            let activity = Activity::from_value(
                &json!({"state":"approval","source":source,"reason":"Which fixture?","observed_at":1,"transition":"question"}),
                "Would you like permission?\n1. Yes\n2. No\nEsc to cancel",
            );
            assert_eq!(activity.source, source);
            assert_eq!(activity.transition.as_deref(), Some("question"));
            assert_eq!(activity.state, AgentState::Approval);
        }
    }
    #[test]
    fn recognized_menu_keeps_its_exact_transition_when_terminal_heuristics_also_match() {
        let activity = Activity::from_value(
            &json!({"state":"approval","source":"terminal_prompt","reason":"Recognized","observed_at":1,"transition":"menu-id"}),
            "Would you like to run this command?\n❯ 1. Yes\n  2. No\nEsc to cancel",
        );
        assert_eq!(activity.transition.as_deref(), Some("menu-id"));
    }
    #[test]
    fn requires_choices_and_live_footer() {
        assert!(
            prompt("Would you like to run this command?\n❯ 1. Yes\n  2. No\nEsc to cancel")
                .is_some()
        );
        assert!(prompt("Do you want to proceed? (y/n)").is_some());
        assert!(prompt("Would you like to run this command?\n1. Yes\n2. No\nNow executing tests\nTests passed").is_none());
        assert!(prompt("Agent idle\n› ").is_none());
        assert!(prompt("permission denied").is_none());
    }
}
