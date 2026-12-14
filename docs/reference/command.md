# Command

Open `#/command` to chat with a coordinator and review shared decisions. Command previews the first connected card named CC-coordinator (including suffixes like .claude or .pi) on first use. Choose another from the selector. The browser remembers the exact process. If it disappears or restarts, explicitly choose again. Your Agents selection is independent. Without a coordinator the decision inbox remains available.

The chat uses the same native and ACP transports, drafts, history and guarded controls as Agents. Live prompts opens Needs You. On a phone, tap Decisions to browse the list. Select a brief in the sidebar or expand the strip above the composer. Discuss prepares an editable draft with the question, source and revision. It preserves existing chat drafts. Only explicit chat submission sends it. Record answer saves a decision independently of chat. These shared cards appear above the composer and are never inserted into provider transcripts.

Ask your coordinator to review a bounded set of chats and publish decisions. Ask it to reconcile again after answering. Direct replies require another coordinator review.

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
    "recommendation": "Keep the walkthrough so viewers can reproduce the demo."
  }
}
```

Topic is a unique lowercase ASCII slug (letters, digits, dot, underscore, hyphen). All updates include id, actor, current revision and action. For pending records use revise with the full brief, snooze with until (Unix seconds within 366 days), reopen for a snoozed item, or answer with answer. Answers remain In progress until apply with evidence. Supersede with evidence retires a pending or answered item. Applied and superseded are terminal. Human choices and deferrals are reserved for the UI by coordinator policy. The helper permits create, revise, apply and supersede only. No authenticated role separation exists within this trusted API.
