# 0287 Outbox dismissal

CC-dev · 2026-12-16. Reproduce older scoped receipts and local dismissals. Preserve revision checks and never resend or change live receipts.

The global poll replaces the last 100 settled rows, but per-agent history also supplies older rows. The pre-action global lookup could never validate those older receipts. Preserve the extra settled IDs from the most recent history snapshot, archive by the displayed UUID and revision using the existing conditional endpoint, and ignore late responses for locally archived IDs. Keep submit and cancellation checks intact. Preserve buttons across unchanged refreshes.

Browser-only receipts were rewritten on every poll from each tab's stale state. Only write on actual changes, observe storage events, and restore the local list if dismissal cannot persist. No resend or live receipt changes.

Both new Playwright cases failed against the previous frontend and passed on the updated bundle with isolated tmux and SQLite fixtures. The two-tab case verifies both the second tab and persisted storage. The scoped case also checks the archived database state and unchanged pane text.

Final checks passed with TypeScript/Vite and all 25 Playwright outbox tests (three workers). Frontend only.
