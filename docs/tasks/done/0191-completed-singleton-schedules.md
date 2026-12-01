# Task 0191 · Completed singleton schedules

Claimed 2026-12-01. Show completed one-time singletons separately from paused jobs and prevent Run now/Retire on completed schedules.

Completion is derived from successful launch receipts for one-time singleton schedules. Completed schedules keep history, show a distinct state, and disable both controls. The API rejects new attempts and timer dispatch skips a previously launched one-time singleton. Failed/missed runs remain recoverable, and recurring singleton semantics are unchanged.

The web build, all four schedule Playwright cases, Rust library tests, and strict Clippy passed. No production schedule was changed.
