# Agents workspace

Agents is a conversation workspace independent of the selected tmux window. Its list shows pinned/attention ordering and machine-qualified native agents. Status and message/approval capabilities remain backend-controlled; browsing or filtering never sends agent input.

## Checking permissions before launch

In **Start agent**, the footer for native Codex and Claude shows the current permission choices. **Permissions · Default** means the harness keeps its own policy and CC leaves folder pre-trust off. Select the footer shortcut to open the settings without changing anything. Automatic review is available only for Codex. After changing folder trust, use **Check project** and verify the exact directory before starting.

## Finding agents

Open **Filters** to combine Status, Machine and Project. The count includes matching agents before groups collapse. **Needs attention** is a Status choice. **Clear filters** leaves the toolbar search intact. Refresh, All outboxes and Workstreams are under Tools.

Search matches card names/notes, machines, harnesses, project paths and tmux names. Space-separated terms must all match and combine with the existing status/machine/project filters. Search is bounded and local to the already observed inventory, not a transcript/files scan. On desktop, `/` focuses search outside editable controls/dialogs. Arrow keys move from search to cards and between cards; Enter opens a card. Escape in search clears the query. Composer shortcuts remain owned by the composer. Compact clients search from the list; opening a chat preserves list/query and drafts. Filtering does not silently replace an explicitly opened conversation.

## Reading activity and usage

Consecutive completed tool calls and recorded thinking entries form expandable activity runs. Runs stop at chat messages, pending tools, errors or background work. Individual event details remain accessible inside a run. Expansion/focus and reading position are preserved across polling and older-history pages. Approval, question and folder-trust controls stay separate and explicit; a collapsed run never answers a request or implies completion of a still-pending action.

Card usage summaries show reported context use and capacity/percentage when known inside a single tinted bar. Cumulative tokens live in Settings → Token usage and conversation Token details. Missing capacities are omitted from the compact summary rather than guessed; fully missing usage is labeled Usage unreported. Exact counts, missing fields, provider cache semantics and source/as-of remain in Token details. The selected process-linked card and header use matching fresh counters; project-history, replaced-process or different-conversation counters never transfer to a live card. Disconnected counters remain Last observed. See [token metrics](agent-token-metrics.md).

## Outbox scope

**All outboxes** shows receipts across machines/processes and retains explicitly confirmed global bulk actions. **Agent outbox** freezes the selected machine/session/window/pane/process at opening and shows only matching receipts; previous processes and other agents remain in All outboxes. Global bulk controls are hidden and guarded in this scoped view. Individual receipt actions retain their original UUID, revision, delivery state and backend process/conversation/endpoint guards. Opening an outbox or changing selection never retargets or resends a receipt. Phone users can open the agent outbox through Details.

## Optional ACP agents

ACP brokers share the agent cards, filters, card metadata, notifications/read state and ticket context capture. Their badge identifies the protocol; selecting one opens broker-backed chat in the normal detail pane. Native launching/polling remains default. ACP launch preparation is internal to Start Claude (ACP). Prompts, permissions, cancellation and receipts use only the guarded broker path, never native terminal input. Explicit close is supported; busy-time queueing is capability-gated; Restart & update broker resumes the same verified Claude/Codex ACP conversation using current deployed broker code; unsupported resume paths fail closed. See [ACP broker](acp-broker.md).


## Fresh Claude and Codex sessions before their first message

Folder trust may precede thread creation. During the decision CC clears any remembered history selection and hides the project picker. Once the prompt clears, CC follows verified session evidence. An unsupported Codex folder menu requires terminal review. Recognizing the heading alone never grants permission to answer.

When the live process proves a session UUID before a transcript exists, conversation detail reports `association=process_pending`, `pending_native_session` and `pending_native_input_available`. The selector defaults to that new session even with a single historical candidate. Browsing an older log disables first-message sending. The original session UUID and reviewed screen are bound to the grant and outbox. A matching user record in the process-linked transcript confirms delivery. Codex detail still exposes the older Codex-specific fields.

Claude uses the native registry with process start, pane and directory validation. The first send requires verified Ready activity and an empty editor. For the dimmed Try suggestion, CC checks both terminal styling and cursor position. Drafts and unrecognized layouts require terminal review.

On Linux, manually started Codex can use a managed app server. CC checks the direct child PID and start time, the managed server command, the sole connected Unix socket peer via `ss`, both processes’ socket descriptors and a unique kernel writer lock. Shared connections, multiple writers or missing evidence leave this fallback unavailable. Explicit runtime registration retains priority.


Native Codex may own a thread before its rollout is persisted. CC identifies that thread only through verified process/start evidence and a uniquely owned kernel writer lock or validated native runtime registration. It shows **New session**, with API activity still Unknown (`codex_pending`), rather than claiming Ready. Older project history is not that session. The current-session selector stays empty until native history exists; once the same thread materializes, CC follows it automatically, including after an accidentally selected old history. Explicit older-history browsing remains labelled and cannot send the fresh session's first message.

The first explicit CC message can initialize the native history without terminal input. Its one-use grant includes the exact process/session UUID and native screen; durable outbox metadata retains that anchor before transport IO. A conservative empty startup editor must still match at dispatch and immediately before paste. The initial supported boundary is the native `› Ask Codex to do anything` editor and `? for shortcuts` footer. Unknown layouts, typed drafts, update/trust/approval menus and replacement sessions do not receive input. Changed screens hold the message for explicit review, not automatic retry. There is no synthesized user message, auto-prompt, startup update answer or fabricated provider Ready state.

Once a transcript is persisted, Submitted becomes Seen only from matching user text in the same original native thread. An older conversation with identical text cannot confirm delivery. Missing or ambiguous kernel ownership stays unassociated. Provider histories, normal working/ready messaging and pi's separate deferred-log handling retain their original guards.

Codex and Claude cards and the conversation **Details** panel offer **Switch connection mode…** for an explicitly reviewed, exact-conversation native/ACP handoff. If its adapter is missing, the dialog offers a separate pinned isolated install, followed by a fresh switch review. Claude requires Node.js >=22 for that install. Native remains default; pi conversion and old brokers without handoff capability are unsupported. See the [handoff and installer details](acp-broker.md#switching-codex-or-claude-connection-mode).

ACP cards and chat consume reported usage_update context occupancy/capacity through the same meter as native agents. Context snapshots are not cumulative tokens: unknown session totals remain unknown and are excluded from token accumulation. Updates are scoped to the live broker/session; stale status and older unreported brokers remain labeled.

Agent **Details** opens a centered, scrollable modal on desktop, preserving the conversation layout. Close it with Close, Escape or a backdrop click. Compact clients retain the inline expanding panel. Changing the selected agent, workspace or compact/desktop layout closes Details; unsent message drafts remain intact. Automatic conversation read acknowledgements pause while the desktop Details modal is open.

Chat file buttons open Markdown and static HTML in Files Preview on the originating machine. Whole file-like inline-code paths can also become buttons; ordinary code and URLs remain text. See [file preview behavior and isolation](file-previews.md).
