# Command

Open `#/command` to chat with a coordinator and review shared decisions. Command previews the first connected card named CC-coordinator (including suffixes like .claude or .pi) on first use. Choose another from the selector. The browser remembers the exact process. If that process disappears or restarts, Command automatically previews the sole live coordinator as soon as it is discovered. If several are available and the saved choice is gone, choose one explicitly. Drafts stay with their original process. Your Agents selection is independent. Without a coordinator the decision inbox remains available.

## Layout and controls

On desktop, choose **Ambient** for the large orbit, **Conversation** for more chat space or **Focus** for a short orbit band. Drag the grip beside the presets for a custom split. With the grip focused, use ↑ and ↓ to adjust, Home and End for the extremes, or double-click the grip to restore Ambient. Each browser remembers its split. The composer and capacity meters stay docked. Phone layouts keep their bottom tabs and short orbit.

The desktop **•••** menu contains Refresh, Pause animation and Full chat history. Select Show Gordon there to restore the orbit. **Decisions → Live prompts** opens Needs You. **Wakes paused** means delivery to the coordinator is paused. Its count includes pending events such as decisions you already answered. Open Wakes to inspect them. Unexpected delays and uncertain deliveries still show a separate warning.

## Gordon and worker previews

Gordon fills the space above recent messages. The eye responds to the selected coordinator. Its blue and orange ribbons take 32 seconds per turn at idle and 6 seconds while thinking. Each other identified agent has one named swarm of blue and orange butterflies. Hover or focus a butterfly for machine, harness, state and process age when reported. Select it for a read-only snapshot of up to four recent messages, each limited to 900 characters. Preview requires a process-linked native conversation or the matching ACP broker instance and session. Opening the snapshot makes no read acknowledgement. Select **Open agent** to continue in Agents. Agents needing input gather around a pulsing golden center. Disconnected agents stay dimmed and motionless. A complete inventory removes agents confirmed gone. The orbit follows the current browser session and machine connection.

Wider screens give the butterflies room to spread out. Each swarm orbits in its own slowly banking 3D plane. Near swarms grow brighter and larger as they pass in front of Gordon or another swarm. Distant swarms dim and shrink. For close approaches at similar depth, independent swarms ease their speed up or down along their paths. Depth changes the apparent size of each butterfly. Context usage controls the count. The path stays stable across queue polls and activity changes. Longer runtimes widen it over the first day. Reloading the page assigns fresh paths. An idle swarm starts with one butterfly and gains one at each reported context threshold of 20%, 40%, 60% and 80%. Missing or unverified context starts at one. Working agents gain two additional butterflies, spread out and flutter faster. The count above the conversation counts agents, regardless of swarm size. Pause animation stops motion. Gordon also respects the browser’s reduced motion preference. The chat shares native and ACP transports, drafts and guarded controls with Agents.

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

### Write for a reader new to the project

Command presents the purpose first, followed by current status, the decision and what happens if it waits. The original ask and sources expand on demand. Consequences appear alongside the choices before selection. Recording a choice saves the label or custom answer. The consequences explain the choice and grant no authority.

Create and revise both require a full brief. Older records, history and answers stay readable without migration. For each existing open or snoozed card, fetch the latest record, preserve the UUID, and use `{"action":"revise","id":"…","actor":"…","revision":1,"brief":{…}}` with its actual revision. Omit topic on revise. Preserve the question's scope and check for intervening replies first.

| Field | What the reader needs | UTF-8 limit |
|---|---|---|
| `about` | Name the project or repository. Describe the feature, who uses it and why it matters in one or two sentences. At least four words, different from context and question. | 600 bytes |
| `context` | Explain what happened, what remains blocked and any uncertainty. Define unfamiliar terms here. | 1,200 bytes |
| `question` | Ask for the specific choice in ordinary language. | 200 bytes |
| `if_deferred` | What stays unchanged, who waits and any verified deadline. | 400 bytes |
| `options` and `consequences` | Up to five unique, short labels. Match each with an outcome in the same order, including risk and whether it can be undone. Use two empty arrays for a free answer. | 200 bytes per label, 400 per outcome |
| `recommendation` | Explain which alternative you favor and why. | 500 bytes |
| `source` | Cite the titled work item, worker and evidence location. | 512 bytes |
| `references` (optional) | Up to five verified links with descriptive titles. Only absolute HTTP(S) URLs without credentials. | 200 bytes per title, 1,024 per URL |

Use `kind` of `decision` or `review`. The helper checks required explanations and warns about numbered work without links and common Git jargon. Warnings prompt a manual clarity check. Neither the API nor the helper can verify factual accuracy. For example, explain a Git lease as a check that stops replacement if the remote branch differs from the expected version. It does not check whether the proposed changes are correct.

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
    "about": "The Command Center demo teaches new users to start an agent. They need to see the final command to repeat the setup.",
    "question": "Which version should we show new users?",
    "if_deferred": "The current demo stays online and the replacement waits.",
    "consequences": ["Viewers save time but must find the missing command in the manual.", "Viewers see the whole setup. We can still trim it before publication."],
    "references": [{"title":"Demo project · First agent walkthrough", "url":"https://example.org/demo"}],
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

## Decision previews

Use optional `brief.images` on create or revise. Specify up to four existing images. Each needs a short title (160 UTF-8 bytes maximum), descriptive alt text (500 bytes maximum), and exactly one source. Use a configured machine ID from GET /api/v1/hosts and its absolute path, or a ready whiteboard export UUID. A board UUID is different from its export UUID.

```json
{
  "images": [
    {"title":"First cut","host":"local","path":"/home/user/review/cut.png","alt":"The diagram shows the review step before publication."},
    {"title":"Proposed flow","export_id":"00000000-0000-4000-8000-000000000001","alt":"The proposed flow adds an editor check before publication."}
  ]
}
```

CC reads regular files via the guarded Files download transport and verifies the configured connection and file stability. It accepts PNG, JPEG or WebP bytes (first frame for animations), up to 4 MiB each before and after PNG conversion, 8 million pixels and 8192 pixels per side. No external URLs, uploads, SVG or video. Choose a smaller export scale or crop a contact sheet if necessary. Image capture has a shared 24-second deadline per save. A failed capture or a conflicting revision commits no partial draft.

CC retains normalized PNGs and thumbnails with the decision history in Board SQLite. Make sure everyone with CC access may see the file, its path and its contents. Removing the source or revising the card does not erase previous snapshots. The response adds `snapshot` with `sha256` (stored PNG), `source_sha256` (original bytes), `width` and `height`. To retain an image when revising text, include its current source and unchanged snapshot object. To capture a replacement omit its snapshot. Omitted images disappear from the new revision only. An answer, snooze or other status change never rereads a source.

GET /api/v1/decisions/{id}/images/{sha256} returns the stored PNG. Add `?thumbnail=true` for a preview up to 480 px on its longest side. Select a thumbnail in Command, including in the revision history, then choose **Actual size** to pan across a large diagram. Close or Escape returns to the decision.
