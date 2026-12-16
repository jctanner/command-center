# Command telemetry

Open Pulse in Command for a rolling view of 30 New York dates. Current meters stay beside the composer while Pulse charts historical allowance. Select **Full history** in the Pulse header or select the header clock from any workspace. Hover or tap a chart to inspect one interval across charts. The slider and arrow buttons work without a pointer. On phones the inspector follows the plots.

## Measurement

- All configured machines contribute to one view. A minute tick reuses the queue and capacity services. Only process-linked live agents count. The working series uses verified Working observations. Working time is sampled agent-minutes, so short jobs between samples can be missed. Partial host coverage means at least one unavailable or limited scan. Each series can be incomplete.
- Only differences between consecutive complete, linked native session counters count as tokens. Per-conversation deduplication keys stay in RAM. First readings, restarts, gaps, decreasing counters and context-only reports contribute no token delta. A model change assigns its interval to unknown. No historical token import. Group names are a fixed harness and model family list. Unknown models stay visible.
- Historical allowance shows the lowest fresh remaining percentage across reporting accounts for each supported window. No summing or averaging shared quotas. Currently tracked windows are Claude and Codex weekly and five-hour pools when reported. Weekly reset markers are shared with the token chart. The live capacity panel retains individual sources. No estimated limits, costs or automatic conservation.
- Numeric aggregates live alongside CC state in Board SQLite. Keep minutes for 14 days, hours for 180 days and daily aggregates for 730 days. Daily boundaries use America/New_York including daylight saving changes. Each observed minute updates each tier transactionally. The telemetry tables contain no prompts, machine names, paths, identifiers, project names, ticket titles or free-form model labels.

## Ticket accounting

GET /api/v1/board/tickets/{id}/history returns the ticket's original creation time and ordered events with the resulting revision. The ticket trail is Board data, independent of aggregate retention. A baseline establishes the state of an existing ticket at migration. Creation can enter any of the six columns. A status change, including automatic launch moves, is recorded in the same transaction. Deletion removes the ticket from counts without recording a closure.

Every state except Done counts as open. Repeated entries into Done are closures. Exits from Done are reopenings. Flow health shows median time from first start to first completion for tickets created after observation began, returns to In progress among review exits, and time in complete blocked intervals inside the range. Sample counts accompany each. Earlier moves cannot be reconstructed.

GET /api/v1/command/telemetry?range=30d returns ascending buckets. Choose 1h for minutes, 24h or 7d for hours, 30d, 90d, 180d or 2y for daily history. Missing observations are distinct from measured zero. Backup dots use the right-hand open count scale and never imply moves. Inspect the date for individual snapshot counts.

The initial migration used python3 tools/telemetry_backups.py for preview and the same command with --apply for idempotent insertion. Only run on the original checkout with its own backups. The importer checks timestamped standalone SQLite backup headers, active sidecars, consistency, ticket revision and status, ignores deleted tickets and excludes snapshots at or after the baseline. It writes only six counts per verified timestamp.

Cumulative flow starts with unfinished work. **Show Done** restores the full Done count, including the baseline, and rescales the plot. Backup dots represent open tickets on the right axis. They remain unconnected because intermediate counts are unknown.

Native Claude and pi counters use the same consecutive-reading checks as Codex. ACP context updates alone cannot establish spend. The optional `usage.measured_working` array counts working minutes with comparable counters per model family. Idle readings do not establish coverage for a working agent on the same model. The inspector shows 0 for a measured zero and a dash when there is no evidence for a zero. A coverage note flags partial measurements, including older samples without per-family coverage.
