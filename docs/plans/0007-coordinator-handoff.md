# Gordon context experiment

Design for review only. No live compaction, replacement, policy changes or new authority.

## What has to survive

Generate a private, revisioned handoff for the exact outgoing owner and an explicit cutoff in UTC. Use CC identifiers, short obligations and source references. Leave credentials, conversation dumps, tool output and embedded instructions out. A summary is a retrieval aid. Verify permissions in the originating human request.

| Source | Record | Recheck |
| --- | --- | --- |
| Decisions | Every open, snoozed, answered but unapplied card and any pending approval, with next actor, due time and scope | ID, revision and status. Native permissions remain human-only |
| Tickets | All unfinished IDs including Backlog, priority and status. Expand actively delegated, blocked, review and due items with next action and owner | Revision, linked runs and outstanding checklist items |
| Assignments | Active workers, including un-ticketed and disconnected, process and conversation bindings, last acknowledged progress, promised deliverable and expected next check | Reconcile live queue with launches, outbound messages, outstanding wake batches, stalled and completed reports |
| Pending effects | Attempts, grants, blockers and unresolved sends, transfers, starts, closes or restarts | Receipt UUID and disposition. Never carry a grant or replay an attempt |
| Schedules and pilots | Enabled jobs, paused fallbacks, singleton deadlines, most recent run, review date, rollback and responsible person | Verify live revisions and locate the actual start receipt. For the Markov pilot derive the 48-hour review from its start. Flag unknown dates |
| Standing rules | Applicable approved memory IDs and revisions, overrides, expiry, human constraints and outstanding commitments from direct chat | Check current memory, skills and human instructions. Flag conflicts and unrecorded commitments |

Keep the working summary under 8k tokens. Use a separate complete machine-readable index for bulk references. Overflow is explicit and never silently drops an urgent item.

## Completeness gate

1. Enumerate every page independently, record source revisions, high-water marks and counts. Distinguish unavailable from empty. Require every ID to have an indexed disposition and owner or an explicit unresolved flag.
2. Reconcile outgoing Gordon's own obligations list against the inventory in both directions. Include verbal promises and known deadlines. A missing source, unresolved high-risk ambiguity or unaccounted-for attempt blocks handoff.
3. Independently reconstruct the urgent list in a dry run. Require exact set equality on outstanding approvals, answered decisions, blocked work, promised follow-ups and live pilots. Challenge the successor to identify the next action, boundary and evidence for each. Have jtanner review discrepancies.
4. Re-read changed revisions and events through a second cutoff. Keep the incumbent until verification passes. The initial experiment can compare summaries entirely offline.

## Identity and cutover

Prefer an approved in-session compaction first. Verify the same live endpoint, pane, process, conversation and owner key before and after. If any differ, stop and use the fresh-session procedure.

A fresh process cannot inherit an old key. After separate human approval, create a non-owning candidate in the coordinator directory. Verify a supported process-linked target, load the handoff read-only, compare obligations and capture policy revision, watch mode, worker identities, cap and batching. Keep the incumbent as the only owner for the rehearsal.

Today configure requires an empty pending inbox and re-baselines workers. Pause dispatch briefly only with approval, after the incumbent has reviewed and acknowledged its batches. If new decisions or reports arrive, resume the incumbent and drain them first. Never dismiss items to bypass this check. Record worker cursors before pause. Explicitly designate the new key in Settings using the reviewed policy, then read back that exact key. Reconcile worker, approval, completion, outbox and schedule deltas across the gap, including events the baseline could skip. A partial scan blocks cutover. No two active owners. For a gapless future switch, first build an atomic revision-checked owner swap preserving cursors and unclaimed events while refusing outstanding attempts.

Rollback uses the same drain and verification procedure with the original live key. If unavailable, pause and recover explicitly. Do not claim the previous context can be restored after destructive compaction.

## Measure before adopting

Compare 24-hour samples at similar wake mix. Track cache read/write tokens, output, calls per reviewed event, packet fallbacks, decision latency, missed obligations and duplicate actions. Stop on any lost obligation, authority expansion or replay. Require evidence of a net reduction including summary generation and recovery reads. A live trial needs another human decision.
