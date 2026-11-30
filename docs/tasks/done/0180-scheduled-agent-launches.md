# Task 0180 · Scheduled agent launches

Claimed 2026-11-30. Implement CC-69 as a Schedules workspace with cron/timezone preview, one-time schedules, singleton overlap protection, and durable guarded launch receipts. Preserve the live ticket and existing agents.

Implemented in the independent Schedules workspace with one-time local dates or five-field cron, IANA timezone previews, paused-by-default creation and per-schedule singleton checks. The backend claims occurrences in SQLite before dispatch through the existing native launcher and keeps bounded run-history reads. The referenced [schedule guide](../../reference/schedules.md) explains skip/no-replay behavior and the OpenAPI surface.

Verified locally on 2026-11-30. All 108 Rust library tests passed, including timezone/DST, five-field cron and durable occurrence coverage. Formatting, strict Clippy and the web build passed. Both focused Playwright cases passed: compact preview/save/history with no terminal WebSocket, and timed dispatch through an isolated tmux socket into a fake Claude executable, with an exact initial prompt and a subsequent singleton skip. The fixture's existing pane PID was unchanged. No live tickets, agents or service were modified.
