# Task 0190 · Manual runs and retirement

Claimed 2026-12-01. Add revision-checked Run now without changing automatic timing, serialize it with singleton dispatch, and retire schedules while preserving receipts.

Added explicit Run now and Retire controls and documented revision/UUID REST workflows for the coordinator. Manual and automatic dispatch share the singleton guard. Manual requests leave timing unchanged. Retirement blocks new dispatch while retaining history and existing agents. Same-UUID recovery is read-only and never launches again.

Verified 109 Rust library tests, strict Clippy, the web build, and all three schedule Playwright cases. The new case exercises consent cancellation, actual fake-harness dispatch in isolated tmux, singleton skip, duplicate UUID, unchanged timer, and receipt retention after retirement. No live schedule changes. Not deployed.
