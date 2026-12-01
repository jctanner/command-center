# Needs You

Open **Needs You** from either Agents or Tickets. It shows a snapshot of verified folder trust, ACP permissions, native pi input state, and explicitly recorded ticket next actions. Opening it is read-only. Open an item to inspect the original prompt or ticket. Only the normal guarded controls can submit a decision or change a ticket.

- **Waiting on you** includes verified prompts and tickets whose explicit next action is assigned to You.
- **Waiting elsewhere** contains actions explicitly assigned to an agent or an external dependency. It does not imply an agent is currently working.
- **CC can’t verify** separates unavailable machines, limited inventory, unknown live status, and inferred terminal prompts from actual blockers. Unknown state alone never means an agent needs input.

In a ticket, choose **Waiting on**, enter a concrete **Next action**, and save. Choose **No next action** and save to clear it. Done tickets don’t appear. Nobody is assigned based on prose, ticket status, or agent silence. The inbox does not send messages or mark tickets done.

The revision-checked ticket API accepts optional `next_action: {"owner":"human","text":"Review the test results and approve"}`. Other owners are `agent` and `external`. Omission preserves the existing value. An object with both strings empty clears it. The text is limited to 500 UTF-8 bytes.
