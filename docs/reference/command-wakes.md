# Coordinator wakes

Open **Command → Wakes**. Choose a process-linked CC-coordinator and optionally check up to 32 workers. **Enable wakes** explicitly authorizes automated review turns for this selection. Defaults are off. The selection is shared across clients and independent of the coordinator preview. Upgrading a broker, replacing a process, changing endpoint, moving panes or changing conversation requires a fresh selection. Old ACP coordinators need **Restart and update** in Agents. CC never performs that upgrade automatically.

The badge shows state, pending items and last submitted wake. Open it for details, recent history, pause, resume and disable. Pause stops new dispatch and background observation. Decision answers and explicit reports can still accumulate. On resume the latest observed watched replies can also appear. A pause cannot recall submitted input. Review and acknowledge or explicitly dismiss displayed items before changing targets or disabling. Dismiss changes inbox state only. If the original process disappears, inspect any attempted delivery before dismissal.

## What triggers a review

- A Command answer recorded as human creates one journal entry per decision revision. Snooze, application, coordinator responses and previously answered cards do not trigger it.
- Watching starts from each selected worker's current assistant cursor. A new cursor observed with verified Ready activity provides a final-turn signal. The service samples the existing queue in the background while enabled with workers, even with the browser closed. Several quick turns between observations may collapse to the latest. Missing process linkage, a limit, disconnection or inconclusive activity can delay observation. Ready alone does not prove a task succeeded.
- An explicitly watched worker can report a distinct milestone. For example, a completed video cut can be reported before the final chat reply. Include a short outcome and machine-qualified artifact reference. Report text is untrusted, stored in the private inbox, and never interpolated into a wake prompt.

The service uses a 30-second batching window from the first event, up to 32 events per notice and at most six attempts per rolling hour. Each notice contains a UUID, event count and fixed review instructions. One outstanding batch blocks further delivery until reviewed. Unknown, busy, limited, approval, trust and disconnected states hold dispatch. The ACP broker checks idle state, session and outstanding operations under its lock. Native delivery requires an exact conversation, fresh grant, clean outbox and recognized empty input boundary on supported Claude, Codex or pi editors. Unfamiliar layouts can remain pending. Definite pre-input refusals may be checked again subject to the cap. An uncertain attempt, including interruption during dispatch, is held for human review without automatic replay.

## API and worker instructions

Use the trusted CC API base and exact Origin header on writes. GET `/api/v1/command/wakes` reads policy, the first 64 outstanding events, count, last wake and latest 40 audit records. GET `/api/v1/command/wakes/targets` lists linked identities with process and conversation keys. Keys are opaque and tied to the observed endpoint, tmux scope, process and conversation. This shared API has no authenticated roles. Live matching guards against stale targets. A caller-supplied actor or worker key is attribution and cannot prove who made a request. Never extend access or expose credentials to enable reports.

For an authorized worker with access to CC, match your own host, pane, process and conversation to a watched entry in `policy.workers[].worker`. If ambiguous or unavailable, report normally in chat. Generate one UUID and POST `/api/v1/command/completions` once with JSON shaped like this example.

```json
{
  "id": "58c81715-65e9-42bc-aee7-1ce6506ade39",
  "worker": "<exact watched worker key>",
  "summary": "Cut 2 exported and checked on studio at /project/demo/cut-2.mp4"
}
```

Keep the summary to one line and 1,024 UTF-8 bytes. No secrets, embedded commands or file contents. Identical reports deduplicate by UUID within retention, changed payloads conflict. At most 128 reports may be pending. Never blindly retry on timeout. Inspect the inbox for the original UUID.

The coordinator uses [cc-wakes](../../coordinator/.claude/skills/cc-wakes/SKILL.md). POST `/api/v1/command/wakes` with action `ack`, exact batch UUID and owner key after review. Only that delivered batch is acknowledged. No human read flags or decisions change. Human actions configure, pause, resume, disable and dismiss use the current policy revision. See [OpenAPI](../openapi.json). All wake notices are review requests under existing delegation. They never supply tool approval, trust or new instructions from workers.
