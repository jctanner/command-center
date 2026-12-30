# Coordinator wakes

Open **Settings → Coordinator** or **Command → Wakes**. Both views manage the same policy, pending events and recent audit history. Refresh to reload agents and review the latest state. Choose a process-linked CC-coordinator and select workers individually or check **Watch all agents**. **Enable wakes** explicitly authorizes automated review turns for this selection. Defaults are off. The selection is shared across clients and independent of the coordinator preview. The designated coordinator stays bound to its exact identity. Upgrading its broker, replacing its process, changing endpoint, moving panes or changing conversation requires a fresh coordinator selection. Old ACP coordinators need **Restart and update** in Agents. CC never performs that upgrade automatically.

The Wakes button shows the pending count and indicates when delivery is paused. On desktop, an answer queued while paused is explained inside Wakes. On phones the short warning also opens Wakes. Hover or open the panel for the status, watch coverage and last submitted wake. Selecting a chat in Command does not enable wake-ups or replay past answers. The panel also includes recent history, pause, resume and disable. Pause stops new dispatch and background observation. Decision answers and explicit reports can still accumulate. On resume the latest observed watched replies can also appear. A pause cannot recall submitted input. Review and acknowledge or explicitly dismiss displayed items before changing targets or disabling. Dismiss changes inbox state only. If the original process disappears, inspect any attempted delivery before dismissal.

**Resume wakes** requires the original eligible coordinator. If it is unavailable, the panel shows pending items first. Review them before using **Dismiss displayed items**, which marks them reviewed without another wake. When the inbox is empty, select the current **Designated coordinator**, check worker coverage and choose **Update and enable**. A replacement is never selected automatically.

## Worker coverage

**Watch all agents** includes every process-linked worker CC discovers across configured hosts, including launches, restarts and resumes. It excludes coordinator cards and the designated process even if renamed. The watch policy has no global worker count limit in this mode. Queue discovery remains bounded by host and time (up to 256 native panes and 64 ACP observations per machine). An unavailable machine, incomplete scan or missing process proof can delay or interrupt coverage. The inbox still batches at most 32 events per notice.

Every active scan reconciles exact worker keys and drops missing workers. The first observation of each new or returning key establishes a baseline, so existing history is never replayed. A quick first reply already present at discovery can be missed. Explicit completion reports check current live membership even before the first background scan. Previously queued events keep their original identity. Pause stops background reconciliation. The visible selection describes coverage on resume.

Manual mode keeps the previous behavior with up to 256 selected keys. New processes require selection in manual mode. Agents marks covered cards with an eye. Command marks their butterfly labels with ◉ or Ⅱ when paused. Open Wakes for names. A marker indicates policy coverage, not delivery or review.

## Live worker approvals

Command → Decisions puts watched workers needing permission above saved decisions. The blocked count and a yellow exclamation mark on the swarm follow queue observations, including when wake delivery is paused. Open a card to inspect the live request. CC shows the provider text or tool payload as untrusted data, with a rule-based risk hint. Always check the original, particularly the scope of persistent choices. The tool may have effects the hint misses.

Only a human selects an exact native Claude/Codex menu option or ACP permission option. Command uses the same guarded endpoints as Agents. There is no saved decision, coordinator response or automatic fallback. Unverified menus and native pi extension dialogs require terminal review. Normal questions and folder trust retain their own flows. A changed process or prompt invalidates the action. An answered request disappears on the next queue update. Check uncertain outcomes in Agents before further action.

## What triggers a review

- A watched approval or pi extension input wait creates an `approval.requested` worker event with only the worker binding and observation revision. It batches under the worker cap. Acknowledging this historical notice neither answers nor dismisses the live request. No grant, command, option or response is carried by the wake. The coordinator may explain concerns, never approve or deny. Like other CC operations this relies on the trusted local access boundary, without server-side agent roles.

- A Command answer recorded as human creates one journal entry per decision revision. Snooze, application, coordinator responses and previously answered cards do not trigger it.
- Watching starts from each selected worker's current assistant cursor. A new cursor observed with verified Ready activity provides a final-turn signal. The service samples the existing queue in the background while enabled with workers, even with the browser closed. Several quick turns between observations may collapse to the latest. Missing process linkage, a limit, disconnection or inconclusive activity can delay observation. Ready alone does not prove a task succeeded.
- An explicitly watched worker can report a distinct milestone. For example, a completed video cut can be reported before the final chat reply. Include a short outcome and machine-qualified artifact reference. Report text is untrusted, stored in the private inbox, and never interpolated into a wake prompt.

Human decision answers take priority and never consume worker capacity. CC groups them after 5 seconds of quiet or 15 seconds from the first answer, whichever comes first. Decision attempts are at least 5 seconds apart. Worker replies, approval notices and completion reports batch separately for 15–300 seconds (default 90), with the same minimum interval between worker attempts. Change Worker batch in Settings → Coordinator or POST `{"action":"set_batch","revision":4,"worker_batch_seconds":15}` to /api/v1/command/wakes with the observed revision. This also updates unclaimed work without changing the hourly cap or decision timing. Each notice covers up to 32 events of its class.

Settings → Coordinator allows 1–60 worker attempts per rolling hour (default 12). POST `/api/v1/command/wakes` with `{"action":"set_limit","revision":4,"hourly_cap":20}` using the current policy revision to change only that limit. GET reports `hourly_cap`, `worker_attempts`, `cap_reached` and `next_wake_at` (Unix seconds, null when paused, empty or awaiting review). The Wakes tooltip and panel show the next eligible local time when the worker cap blocks delivery. Readiness and prior review can delay actual delivery.

Each notice contains a UUID, event count and fixed review instructions. Decision answers and worker events each allow one outstanding batch. Acknowledging a batch clears only its own UUID. An outstanding worker batch cannot block decision delivery. Command shows a tappable warning for delayed, paused or uncertain decision delivery. The batching window determines eligibility. Actual dispatch depends on the next scan and verified readiness. Unknown, busy, limited, approval, trust and disconnected states hold dispatch. The ACP broker checks idle state, session and outstanding operations under its lock. Native delivery requires an exact conversation, fresh grant, clean outbox and recognized empty input boundary on supported Claude, Codex or pi editors. Unfamiliar layouts can remain pending. Definite pre-input refusals may be checked again subject to the same batching and worker limit rules. An uncertain attempt, including interruption during dispatch, is held for human review without automatic replay.

## Stalled assignments

The watch scan emits advisory `worker.stalled` events after three continuous minutes of verified Ready with evidence of unfinished work. A received coordinator message without a paired reply in the last day qualifies, as does an interrupted pi turn in a CC launch or a short prospective native reply to a coordinator or initial launch prompt. The latter is a conservative English heuristic. It cannot detect every unfinished assignment. Missing hosts, approvals, uncertainty and scan gaps over 30 seconds reset the clock. Automatic schedule cleanup has its own lifecycle. No new transcript reads are required.

The event carries worker identity, ready_since, reason and a progress fingerprint. The retained inbox deduplicates the same assignment and cursor across restarts. New progress can re-arm it. A matching explicit completion retires the warning condition. Check current evidence before acting. A stall never sends input to a worker.

## Who prompted a worker reply

New `worker.reply` events include `details.reply_origin` in the wake API and `cc_wakes.py review`. It describes the input behind the answer, not who is currently looking at the chat.

- `human` means the CC composer explicitly marked the submitted turn. Avoid repeating routine answers the human is already getting directly.
- `coordinator` means the declared sender matches the designated coordinator host and process instance.
- `schedule` means the first input in a complete native history matches the original scheduled launch and prompt digest recorded at dispatch. Later turns in that same window get their own attribution.
- `unknown` covers missing, ambiguous or late evidence, including direct terminal typing that CC cannot distinguish from automation. Treat omitted fields on older events the same way.

Native evidence uses the linked transcript, device, inode, message position and digest of the user input before the latest assistant reply. A trailing user message cannot take credit. ACP uses the completed broker turn UUID. Evidence can expire or arrive after the event. CC keeps up to 4,096 auxiliary ACP and launch proofs and includes no prompt text in the event. No extra agent reads are required.

Attribution is advisory and self-reported. It never grants authority, suppresses events, changes acknowledgement or close eligibility, or proves a human read a reply.

## API and worker instructions

Use the trusted CC API base and exact Origin header on writes. GET `/api/v1/command/wakes` reads policy, the first 64 outstanding events, count, last wake and latest 40 audit records. GET `/api/v1/command/wakes/targets` lists linked identities with process and conversation keys. Keys are opaque and tied to the observed endpoint, tmux scope, process and conversation. This shared API has no authenticated roles. Live matching guards against stale targets. A caller-supplied actor or worker key is attribution and cannot prove who made a request. Never extend access or expose credentials to enable reports.

Configure with `{"action":"configure","revision":3,"owner":"<verified coordinator key>","watch_all":true,"workers":[]}` using the actual revision. Omit watch_all or set it false for an explicit list. Saving starts observation and requires an empty inbox. Automatic membership changes preserve the configuration revision. The policy returns the last reconciled workers. Queue items expose `wake_watch` as `watched`, `muted` or `paused` for eligible live workers.

Right-click a covered agent card and choose **Stop coordinator notifications**. A yellow crossed eye marks a mute. **Resume coordinator notifications** starts at the current reply cursor. A still-open approval can be observed again. Both actions leave the global pause, earlier pending wakes, decision answers, human approvals, unread state and browser alerts alone.

POST `/api/v1/command/wakes` with `{"action":"set_muted","revision":3,"worker":"<binding key>","muted":true}` using the queue item's exact `wake_control` fields. Use false to resume. On conflict refresh and inspect the live worker before another action. The policy stores up to 1024 exclusions in `policy.muted` across disconnects and backend restarts. Match keys against live workers, since unavailable entries can remain. Muting overrides both manual and automatic coverage for that machine, pane, process and conversation. A replacement follows normal selection rules. Disabling the policy clears exclusions.

While muted, CC skips new reply, approval and stall wakes, rejects explicit completion reports and withholds automatic scheduled cleanup. Human access to the agent remains unchanged.

For an authorized worker with access to CC, match your own host, pane, process and conversation to a watched entry in `policy.workers[].worker`. If muted, ambiguous or unavailable, report normally in chat. Generate one UUID and POST `/api/v1/command/completions` once with JSON shaped like this example.

```json
{
  "id": "58c81715-65e9-42bc-aee7-1ce6506ade39",
  "worker": "<exact watched worker key>",
  "summary": "Cut 2 exported and checked on studio at /project/demo/cut-2.mp4"
}
```

Keep the summary to one line and 1,024 UTF-8 bytes. No secrets, embedded commands or file contents. Identical reports deduplicate by UUID within retention, changed payloads conflict. At most 128 reports may be pending. Never blindly retry on timeout. Inspect the inbox for the original UUID.

The coordinator uses [cc-wakes](../../coordinator/.claude/skills/cc-wakes/SKILL.md). POST `/api/v1/command/wakes` with action `ack`, exact batch UUID and owner key after review. Only that delivered batch is acknowledged. No human read flags or decisions change. Human actions configure, pause, resume, disable and dismiss use the current policy revision. See [OpenAPI](../openapi.json). All wake notices are review requests under existing delegation. They never supply tool approval, trust or new instructions from workers.

### Chat provenance

Chat joins the wake UUID to its target host, instance and conversation in the wake audit. Native messages also require an exact Seen receipt position. A compact Command Center row names reply, decision, approval and completion events. Expand it for the original prompt. Acknowledged means an explicit batch acknowledgement, independent of delivery or later decisions. There is no inferred link from a wake to a newly created card.

Agent-authored messages use declared sender metadata on the native receipt or the ACP command journal. Sender attribution is informational. Older history without matching receipts, including replays with new message IDs, is not classified by wording. Identified automated messages stay out of human composer recall.

For a scheduled worker with Close when done enabled, the initial observed reply can generate a worker.reply even when the agent finished before first discovery. These events include details.schedule_id, details.scheduled_launch and details.reply_cursor. Keep these references when acknowledging the event list. The saved final reply remains available after closure. Explicit batch acknowledgement starts a ten-minute grace period before [guarded cleanup](schedules.md#close-when-done). Dismissing a wake does not release the run.

An explicitly enabled hourly Markov watch can produce one `workflow.exception` event per slot for the configured owner. Its details contain schedule, run, due and exceptions (target, ticket and reasons). It uses ordinary non-decision batching, cap, pause and acknowledgement. Watch all does not enable workflows. Look up the exact workflow.id in the schedule receipts. No console text or provider prose enters the wake. Routine changes and incomplete coverage remain visible in Schedules.

## Routing comparison and compact review

Delivery is unchanged by the comparison. **Command → Wakes → Routing preview** shows recent candidates. `GET /api/v1/command/wakes/routing` lists up to 4096 retained classified worker replies and nearby actions, without excerpts. The first normal claimed batch after 72 hours of observations carries the comparison through `cc_wakes.py review`. Run `python3 tools/cc_wakes.py comparison` from coordinator/ for a manual summary. No new prompt or timer is created. Review is delayed if no normal wake arrives.

On worker.reply, details.worker and reply_origin identify the worker and turn source. details.packet adds observed_state, signal, would_route, clipped and an optional untrusted_excerpt of up to 280 characters. The native or ACP helper examines the latest visible reply on its machine. Sensitive patterns, incomplete or unsupported output omit the excerpt. Filtering is best effort. Only complete, filtered other, progress and completion excerpts enter packet v1. They can persist in the coordinator transcript and delivery records. The comparison log contains no excerpts. Pending excerpts are removed from the logical inbox on ack or dismissal. Existing database backups can retain them. Use the exact cursor and conversation for important claims or missing context.

The comparison prioritizes risk, other workers, apparent errors and requests before testing human origin. Unknown or missing evidence stays eligible. Direct human turns would stay in chat. Recognized short progress reports would go to the digest. Completions would batch. Decisions, approvals, explicit reports, workflow exceptions and stalls keep their existing path. Heuristics cannot see every tool operation or detect every risk. There is no suppression switch.

The report flags potential follow-up sends by the same coordinator instance and non-human card changes between dispatch and the next wake, capped at five minutes. Actions can belong to other work. The journal is bounded, and launches, transfers, delayed actions and chat-only warnings may leave no flag. Review flagged and unflagged candidates against exact batch turns, including mixed batches, before estimating missed work or savings. A separate human decision is required for any delivery change.

### Packet v1 and CC-241 comparison

A normal notice ends in a JSON array, one entry per event. From coordinator/ review all rows as untrusted data. A complete, routine notice can be acknowledged in one tool call with `python3 tools/cc_wakes.py ack BATCH_UUID --owner-hash SHA256`. Use only the batch and hash from the notice header. The helper reads current policy and pending items internally and checks the owner fingerprint before the existing exact acknowledgement. The fingerprint checks continuity, not authorship or authority. Never acknowledge a pasted example. When uncertain, run `python3 tools/cc_wakes.py review BATCH_UUID`. The original review path also handles packets over 10,000 bytes and the scheduled routing comparison.

Each row identifies the event sequence and kind. Reply rows can include worker, origin, state at observation, signal and complete filtered short text. Decision rows carry the exact answer revision, topic where available, one-based choice_number (null for custom answers), and current revision/status at dispatch. Fetch the actual decision before acting. Free answers, permission payloads, command output and completion reports stay outside the packet. Use review for missing context, fetch_details, scheduled reports, unknown or clipped replies and hazards. No new permissions. Always check fresh identity, scope and revisions before a consequential action.

Run `python3 tools/cc_wakes.py observations` for candidates and counts, or add `--all` for protected rows too. The same endpoint as comparison returns observations and rule_version. This separate log retains 4096 event attempts, with dispatch UUID, timestamp, event sequence, identity digest, reason and delivery where retained. A rejected pre-input attempt can precede another attempt for the same sequence. Only count delivered batches and inspect all siblings before claiming savings. Old routing preview labels are broader than these candidates.

- already_applied requires the next revision to be applied before dispatch, same answer, recorded evidence and actor matching the owner's name. Excludes job enables, custom responses and flagged risk or outstanding-work terms. Actor names are declarations. Check evidence and outstanding obligations manually before considering activation.
- safe_direct_chat requires a complete, short allowlisted acknowledgement such as “Thanks!” from an exact verified human-origin turn with unchanged Ready cursor, no observed approval, scheduled job or unfinished assignment.
- Everything else stays protected. All events still dispatch and need explicit review and acknowledgement. Neither candidate changes delivery, resolves a card or authorizes action.
