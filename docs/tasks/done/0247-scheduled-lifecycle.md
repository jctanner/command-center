# 0247 Scheduled run lifecycle

CC-dev 2026-12-15. Group live runs by schedule. Optional cleanup only after acknowledged final reply. Guard original identity, state and exclusive window, no retry after uncertain IO.

Implemented an opt-in timer-only close policy. The original launch UUID from foreground process metadata identifies a scheduled run even when the launch receipt arrived before process identity. This also groups existing verified runs by schedule. A fast initial reply on an opted-in job generates a watch event. Explicit coordinator acknowledgement marks that event only, and dismissal never qualifies. The final remote helper checks state, editor, transcript cursor, identity and exclusive detached window again before using the native close command. Durable attempt before close IO prevents replay. See [Schedules](../../reference/schedules.md).

Validation
- 140 Rust library tests, Clippy with tests, formatting and diff checks passed. Includes explicit review vs dismissal, replacement, queued sends and one-use claim.
- Python schedule-close guards (5), agent activity (5), release OpenAPI (6) passed. Frontend build/typecheck passed.
- Isolated fixture caught a numbered SQLite parameter error and correctly refused a mock editor drawn at the top of an otherwise empty pane. Corrected the parameter and placed the fixture editor at the terminal bottom. A real disposable tmux server with simulated pi and injected submitted wake receipt verified timer launch, fast reply, explicit REST acknowledgement and isolated closure. No real provider prompts.
- Final release Playwright suite passed all 22 Command and Schedules tests. Guarded deploy healthy across four paths with unchanged tmux processes. Verified live SSH discovery on a remote host grouped three scheduled windows correctly. No live schedule changed.
