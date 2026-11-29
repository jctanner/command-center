# Task 0178 · Restart with a vanished mode-switch target

Claimed 2026-11-29. Allow restart when a local checking receipt refers to a pane absent from successful tmux inventory. Preserve receipts and fail closed for live, remote or unverifiable targets.

Completed 2026-11-29. Nine isolated tests passed. Live read-only preflight confirmed the blocking local pane is absent and all remaining preflight checks pass. Receipt left intact and backend not restarted.
