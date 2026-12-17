# Same-session Claude compaction

Only jtanner runs `/compact`. Keep the current Claude conversation, process and wake ownership. From the coordinator directory, run `tools/cc_handoff.py generate`. Read the printed handoff.md first. Check the live owner key, exact pane, process and conversation against policy and the private index, then pending batches, timed obligations and differences from the compacted summary. Stop on an identity mismatch. Never paste the owner key into a prompt. Inspect individual fields locally. No handoff grants authority or acknowledges anything.

The helper reads the local CC stores in query-only mode, the active pilot receipts, coordinator artifact metadata, skills, memory and exact Claude ACP transcript. It assumes the p15 checkout layout and a persisted prior summary. It does not open a network connection. Non-database files and the active conversation can change during collection. The first persisted summary visible after a hook may still be the previous one. Check the timestamp and regenerate if needed. Snapshot files under ignored .local/handoffs are private, with exclusive writes. Keep the unfiltered index on this machine.

The private reviewed.json carries session-bound notes from the reviewed rehearsal. Its fields are session (Claude UUID), at (review time in Unix seconds), and items (reviewed supplement from task 0299). Maintain these explicitly for promises made in chat. Check for superseding instructions and expired pilot dates. Missing notes are called out. A different session requires new review.

## Enabled project hooks

Configured in coordinator/.claude/settings.json. The running adapter loads project settings. [Claude Code watches settings for edits](https://code.claude.com/docs/en/settings#when-edits-take-effect), including hooks. The project must be trusted. After the next human compaction, verify the reminder. Never restart Gordon just to test it.

```json
{
  "hooks": {
    "SessionStart": [{
      "matcher": "compact",
      "hooks": [{"type":"command","command":"\"$CLAUDE_PROJECT_DIR/tools/cc_handoff.py\" hook","timeout":15}]
    }],
    "Stop": [{
      "hooks": [{"type":"command","command":"\"$CLAUDE_PROJECT_DIR/tools/cc_handoff.py\" sample-stop","async":true,"timeout":15}]
    }]
  }
}
```

[Claude Code hooks](https://code.claude.com/docs/en/hooks#sessionstart) support additionalContext on SessionStart with source compact, covering manual and automatic compaction. PostCompact cannot supply that context. The command emits a one-line reminder only for the matching coordinator session and working directory. If absent, use generate manually. The optional asynchronous Stop hook handles measurements only and supplies no model input.

## Compare the next boundary

The first generation pins the previous summary ID in a per-session marker. Run `tools/cc_handoff.py measure` to print the path of a new private usage report. The transcript already records request usage, so this also works retroactively without hooks. The experiment compares up to five completed user turns immediately before the next summary with up to five after it. A further boundary ends that window. A pending sample marker enables automatic Stop measurements for five post-summary turns or until a Stop observes a marker older than a day. Other stops do not scan history. Run measure once more if the last turn was still being flushed.

Each row has a timestamp, unique model call count, first-call cache read, summed cache reads, cache writes, fresh input and output in tokens. Tool results continue the turn, repeated request blocks count once, sidechains are excluded. Reports contain no prompts. Check call counts and cold cache writes before interpreting median reductions. Missing after rows mean pending evidence, never zero cost. The one-time anchor stays fixed for this experiment.
