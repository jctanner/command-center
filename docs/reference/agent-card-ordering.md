# Pinned agent card ordering

Pinned cards use shared **manual order by default**. Activity, approvals and unread replies update their indicators without moving those cards. Unpinned cards retain activity sorting below them. Existing pins start in saved card creation order; newly pinned cards append. Explicit restart/connection-mode metadata transfer retains the pin position.

Drag a pinned card on desktop or use its visible grip on touch screens. Ordinary card scrolling/selection remains available outside the grip. Focus a card and use **Alt+Up/Down**, or use its right-click/Shift+F10 menu’s **Move pinned card up/down**. These moves act on visible pinned neighbors; filters never remove hidden cards from the saved order. Sorting is saved centrally across browsers and backend restarts, independently of agent input or state.

**Settings → Agents → Pinned agent card order** offers **Manual** and **Automatic — sort by activity**. Save explicitly. Automatic mode hides/disables reorder controls, retains the saved manual order and affects pinned cards only. Returning to Manual restores positions.

GET/PUT `/api/v1/settings/agents` exposes revision, pinned_sort (manual/activity), and an opaque order-key array. PUT requires the exact revision; omitted fields stay unchanged. An order change must preserve every existing order member exactly once, including hidden/historical cards. New pins discovered between reads reject incomplete writes.409 conflicts require refresh and a fresh user action; the UI never retries the move automatically. Card order_key is presentation metadata, not an agent-control capability. Queue snapshots hydrate current layout metadata independently of cached host inventory; null layout means storage unavailable.

The SQLite board sidecar stores only ordering/preferences and existing card metadata. No transcript copies or remote commands are used. Browser/device refresh preserves order; closing or replacing agents does not retarget messages. Absent historical keys may remain in metadata within the existing4096-card bound.

## Workstreams

In Agents, right-click a card and choose **Workstream…**, or use **Filters → Workstreams**. Choose a group or create one. Name it, optionally enter a CC ticket number, and write a short handoff, such as “Reviewer waiting on the author's patch.” Select members across hosts. On desktop, drag a card onto the group heading to move it there. On touch screens and keyboards use the member checkboxes. Uncheck a card to remove it. Removing a group leaves its agents, pins, conversations and tickets unchanged.

A group sits at its first visible member's position. Its members keep the current queue sort. A collapsed group shows the saved handoff, each available member's machine and latest activity state, unread indicator and evidence time when known. Missing members stay linked and count as unavailable. Filters temporarily expand matches. Empty groups remain drop targets. Recurring scheduled runs retain their schedule grouping. A card belongs to at most one workstream, independently of its ticket. CC never rewrites the ticket or infers dependencies from agent messages.

Open Command decisions are linked by exact topic prefix, for example `cc-21.review` belongs to ticket 21, while `cc-210.review` does not. A title or mention alone does not create a link. Answer in Command. The coordinator can maintain the status as responsibilities change.

### API

GET `/api/v1/agents/workstreams` returns revision, groups and the derived decisions. GET `/api/v1/queue` supplies each member's opaque `card.order_key`. Use observed keys only. Keys are scoped to agent instances. Verified restart transfers and unambiguous card handoffs carry membership. A reused pane or card name alone never does.

PUT the same workstreams URL with matching Origin, JSON content type and the full revised list. For example, to create an empty first group at revision 0 with an existing ticket:

```json
{"revision":0,"groups":[{"id":"d59c5026-98b1-477c-97d8-8424473dbd45","name":"Patch review","ticket":21,"status":"Waiting on author","members":[]}]}
```

Use a fresh UUID only for creation. Preserve every unrelated group and member. Edit members or status in place, or omit the named group to dissolve it. Do not echo decisions. A save returns the committed revision and groups. On 409 or uncertain response, GET and reconcile without replaying a stale replacement. The shared list allows 64 groups with 64 card keys each. Names are unique, up to 80 characters. Status is one line up to 240 characters. Ticket may be null. Only display metadata changes.
