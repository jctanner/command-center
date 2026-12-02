# Task 0198 · Failed prompt receipts during ACP recovery

Claimed and verified 2026-12-02. A terminal failed prompt means the adapter returned an explicit error. Permit this record during Failed-state exact ACP restart only, for both legacy and current brokers. Keep the original receipt; replay nothing. Claimed, submitted, queued, blocked and uncertain input continue to block, as do failed harness commands. Live coordinator untouched.

Validation: 22 agent-mode tests, 84 ACP fixture tests, cargo check and git diff --check passed. Not deployed.
