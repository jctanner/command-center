# Task 0197 · Recover old ACP sessions in the frontend

Claimed 2026-12-02. Offer explicit recovery in Restart for older failed brokers. Verify the original session, guard the stop and check the old process exited before resuming. Never execute against the live coordinator in tests.

Restart now presents Recover saved session for eligible older brokers. It rechecks failed state and exact session, examines the complete durable receipt store under a SQLite writer reservation, signals only the verified broker, then checks the original broker and adapter exited and the pane is dead before exact ACP load. No pending input replay or fresh-session fallback.

Verified 22 agent-mode tests including the writer reservation and stale/queued/unresolved rejection, 84 ACP fixture tests, Rust check, web build and two Claude browser fixtures including legacy review/cancel. Stop/resume was not exercised on the live coordinator. Not deployed.
