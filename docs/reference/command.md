# Command

Open `#/command` to chat with a coordinator and review shared decisions. Command previews the first connected card named CC-coordinator (including suffixes like .claude or .pi) on first use. Choose another from the selector. The browser remembers the exact process. If that process disappears or restarts, Command automatically previews the sole live coordinator as soon as it is discovered. If several are available and the saved choice is gone, choose one explicitly. Drafts stay with their original process. Your Agents selection is independent. Without a coordinator the decision inbox remains available.

Gordon fills the space above recent messages. The eye responds to the selected coordinator. Its blue and orange ribbons take 32 seconds per turn at idle and 6 seconds while thinking. Each other identified agent has one named swarm of blue and orange butterflies. Select any butterfly to open its process in Agents. Agents needing input gather around a pulsing golden center. Disconnected agents stay dimmed and motionless. A complete inventory removes agents confirmed gone. The orbit follows the current browser session and machine connection.

Wider screens give the butterflies room to spread out. Each swarm orbits in its own slowly banking 3D plane. Near swarms grow brighter and larger as they pass in front of Gordon or another swarm. Distant swarms dim and shrink. For close approaches at similar depth, independent swarms ease their speed up or down along their paths. Depth changes the apparent size of each butterfly. Context usage controls the count. The path stays stable across queue polls and activity changes. Longer runtimes widen it over the first day. Reloading the page assigns fresh paths. An idle swarm starts with one butterfly and gains one at each reported context threshold of 20%, 40%, 60% and 80%. Missing or unverified context starts at one. Working agents gain two additional butterflies, spread out and flutter faster. The count above the conversation counts agents, regardless of swarm size. Pause stops motion and the browser's reduced motion preference is respected. History switches to the full conversation. Live prompts opens Needs You. The chat shares native and ACP transports, drafts and guarded controls with Agents.

When two or more connected agents have the same unique CC ticket, they share one path and speed with even spacing. Hover a swarm for the shared ticket number. Each swarm remains independently clickable. A lone agent keeps its individual path. Matching names, folders, hosts, upstream issues and parent relationships do not group agents.

The optional `ticket_number` on a queue item is a display hint. CC matches a live provider conversation on its machine endpoint to the ticket context or a verified run conversation, including a resumed historical run. For a run without a verified conversation, CC can match its original unreleased process on the recorded session, window and pane. Conflicting matches leave the number unset. Ticket association grants no permissions and does not affect launch limits.

Decisions opens the shared inbox. A newly observed open decision can come forward while Command is idle after the initial load. Existing decisions remain available through the count. Typing a draft, reading full history, or using a dialog keeps new cards in the inbox. Discuss prepares an editable draft with the question, source and revision. It preserves existing drafts. Only explicit chat submission sends it. Choose an option or write an answer, then use Record answer to save it separately from chat. After a confirmed answer, the panel moves to the next open card in inbox order, wrapping to earlier unanswered cards if needed. It closes after the last one. No tool approvals or worker messages follow automatically.

Ask your coordinator to review a bounded set of chats and publish decisions. With [coordinator wakes](command-wakes.md) enabled, an answer schedules a review turn. Otherwise ask it to reconcile after answering. Direct replies require another coordinator review.

For a first trial, ask “Use cc-decisions to publish the single most important unanswered choice from the last two conversations on this project. Cite the source, give a recommendation and leave agents untouched.” No choice is a valid result.

## API

Use the existing trusted CC boundary and exact Origin on writes. Actor is a supplied label, never proof of identity. Do not store secrets. Command stores briefs and revisions in the Board SQLite database. Draft answers stay in this tab until the page reloads.

- GET /api/v1/decisions lists current records. Snoozes expire on read, without a background mutation. Command refreshes while visible.
- GET /api/v1/decisions/{id}/history returns up to 100 saved revisions, newest first.
- POST /api/v1/decisions takes a stable UUID, revision (zero to create), actor and action. Check the returned record. HTTP 409 means reconcile using list and history. Do not retry uncertain writes.

Example coordinator intent for `python3 tools/cc_decisions.py save --input PATH` from coordinator/. Generate your own UUID, use a private file and replace all sample content with sourced facts.

```json
{
  "action": "create",
  "id": "c17ae7d1-b87b-4a39-9c4a-283292eb0576",
  "actor": "CC-coordinator.pi",
  "revision": 0,
  "topic": "example.demo-cut",
  "brief": {
    "kind": "review",
    "question": "Which cut should we use?",
    "context": "The short version skips the final command.",
    "source": "Example only · demo agent · review message 12:00 UTC",
    "options": ["Short cut", "Full walkthrough"],
    "request": "Show the whole workflow in a narrated demo.",
    "comparison": [{"label": "Final command", "values": ["Omitted", "Included"]}],
    "recommended_index": 1,
    "recommendation": "Keep the walkthrough so viewers can reproduce the demo."
  }
}
```

Optional brief fields use plain text. `request` summarizes the original ask (600 UTF-8 bytes max). `comparison` has up to four rows with a label (60 bytes) and exactly one value (160 bytes each) per option in order. `recommended_index` is zero-based and must point to an existing option. Highlighting a recommendation never selects it.

Topic is a unique lowercase ASCII slug (letters, digits, dot, underscore, hyphen). All updates include id, actor, current revision and action. For pending records use revise with the full brief, snooze with until (Unix seconds within 366 days), reopen for a snoozed item, or answer with answer. Answers remain In progress until apply with evidence. Supersede with evidence retires a pending or answered item. Applied and superseded are terminal. Human choices and deferrals are reserved for the UI by coordinator policy. The helper permits create, revise, apply and supersede only. No authenticated role separation exists within this trusted API.

## Gordon communication signals

While Command and its animation are visible, Gordon looks toward the target of a newly attributed coordinator prompt. A blue pulse travels out. A separate blue glow marks native Seen or ACP submission to the adapter. A failed, blocked or cancelled attempt fades. Uncertain delivery never lights the destination. The orange return and iris flash indicate an observed worker response or a directly addressed worker report. A reply can be intermediate. None of these effects establishes completion or that a coordinator read the result.

The backend records up to 4,096 metadata events in the Board database. GET `/api/v1/command/events` streams JSON batches over SSE starting at the current tail on **each** connection. No catch-up on refresh, pause, hidden tabs or reconnect. The UI filters by the selected coordinator and exact host/process pairs, with up to 32 simultaneous effects. No prompt text, tokens or transcript content are streamed. This feature never marks messages read, triggers a model turn or grants input authority.

Native evidence comes from existing outbox checks and bounded process-linked history reads. The first assistant entry following the exact Seen input in the same log can signal a response. Newer user input supersedes an unanswered position. ACP uses existing broker observations and requires a completed prompt receipt with an assistant message on that turn. Observations can lag by a queue refresh. Missing evidence, an unobserved process, a lost ACP submission response or a turn outside the bounded history can leave a signal absent. A Ready transition alone has no effect.
