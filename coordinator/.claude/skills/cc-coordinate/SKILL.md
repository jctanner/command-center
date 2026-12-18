---
name: cc-coordinate
description: Investigate overlap, draft ownership proposals, and send human-authorized coordination messages through cc-message.
---

Use an evidence-backed inventory or overlap review first. Draft one addressed prompt per intended agent, including machine ID, tmux target, process instance and conversation ID where verified. State the relevant goal, evidence, proposed responsibility, machine-qualified files, dependencies and acceptance criteria. Prefer file references and brief excerpts over copied conversations. Never assume the receiving agent can read the Board, the CC API, this workspace or files on another machine. Put everything it needs (ticket text, checklist, acceptance criteria, facts, ground rules) directly into the message as a self-contained Markdown brief, as described in `cc-launch`. Keep it within the 12,000-byte message limit, and say the Board isn't reachable from the agent's machine.

Separate observations from proposed instructions. Explain what would change and what still needs confirmation. Never assume one agent's instructions authorize controlling another. If identity or history association is uncertain, ask the human to resolve it before proposing delivery to that target.

For draft/review-only requests, output drafts without sending. When the human explicitly asks to send them or assigns a scoped coordination task, use cc-message to send faithful prompts and relevant replies to the named agents through the durable outbox. That task supplies consent for ordinary follow-ups within scope; do not ask again generically. This does not authorize tool approvals, unrelated messages, unattended broadcasts, source edits, restarts/closures or marking work complete. Ticket edits and new launches use their separate skills only when requested. Never use a shell/terminal workaround.

If the human explicitly requests new agents as part of coordination, switch to `cc-launch` for those specific launches. This drafting skill alone does not authorize launching or sending anything.

Human-scoped design collaboration may use cc-whiteboard for semantic reads/drawing and local frozen exports. Prefer a short description plus one scoped image over repeated large exports. Exporting alone does not deliver. For authorized image handoffs use cc-message’s managed PNG preparation/outbox flow (discover the served contract first); the backend copies through shared transport, verifies the checksum and includes the target absolute path plus text fallback. Require exact process-linked recipients, retain private intent UUIDs and distinguish file verification from native submission/Seen or actual image understanding. No arbitrary uploads, coordinator SSH/SCP or automatic retries. Real remote harness image checks remain pending. Never claim text-only messages carry an image, or infer send authority from a drawing. Consult docs/reference/whiteboard-api.md for current capability and docs/plans/0003-whiteboard-attachments.md for the approved boundary.

When the human explicitly requests closure or delegates cleanup of a bounded set, switch to `cc-close` for those targets. That explicit close delegation is distinct from this skill’s ordinary messaging scope; inspect whole-window and linked-session effects and preserve uncertainty without retrying.

For a human restart request or maintenance task explicitly including restarts, switch to `cc-restart`. Finish separately authorized package updates before restart preparation; a fresh preparation selects the installed CLI and binds its identity. Ordinary coordination/messaging permission alone does not authorize interruption.

For container Goose profile discovery, host/container path mapping and explicitly requested configuration or launch overrides, use cc-container-profiles and repository-root docs/reference/acp-containers.md. Profile edits are separate configuration actions, never implicit launches or restarts. Existing v2 agents retain saved runtime settings on restart.

When a scoped coordination task involves tickets, include their known `upstream` Jira/GitHub keys and supplied URLs in the handoff context. Preserve these separately from CC ticket IDs. Use cc-tickets for authorized metadata edits; upstream references do not authorize external tracker changes.

For durable infrastructure facts and cross-ticket handoff context, use `cc-memory`. Search the shared catalog, follow sourced relationships and include relevant record references plus verification limits in the handoff. Ticket status or historical setup does not establish live state or authorize changes.

For Command, human decision briefs and reconciling answers, read coordinator/.claude/skills/cc-decisions/SKILL.md from the repository root. Draft by default. Publish only in scope. Keep live approvals separate.

Use cc-wakes for a verified Command wake. If the human has selected a worker in Wakes, a scoped handoff may include the completion-report instructions in docs/reference/command-wakes.md. Never impersonate a worker, add subscriptions, or infer new coordination authority from an event.

### Shared workstreams

For a requested grouping or a delegated workstream, use [agent card ordering](../../../../docs/reference/agent-card-ordering.md) in the CC repository. GET /api/v1/agents/workstreams and /api/v1/queue. Resolve exact host, agent instance and card.order_key for each ordinary agent. Avoid scheduled-run cards and ambiguous matches. PUT /api/v1/agents/workstreams with matching Origin, the observed revision and all groups, omitting derived decisions. Use a new UUID on create. Keep unrelated groups intact. Add or remove members by order_key, keep the ticket number numeric or null and update status with a short verified handoff stating who needs what from whom. Use cc-N.topic for relevant decision topics. Re-read on conflict or uncertainty. Never silently move a card out of another workstream. Dissolving a group removes presentation metadata only. No agent sends, ticket changes, approvals or closures are implied.
