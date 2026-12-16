# 0275 Direct scoped transfer grants

2026-12-16 · CC-dev · CC-211. Human superseded browser approval. Restore direct, single-use prepare/start with private helper storage and read-only receipt recovery. Keep the transport and path safeguards. Deploy only the two pinned CC-210 artifacts. Gordon owns both copies. No push.

Removed the enrollment UI, signature dependency and pending decision cards. The coordinator helper stores one private grant per exact snapshot, compares the receipt before Start and saves an exclusive attempt marker before HTTP IO. No replay. The [contract](../../reference/transfers.md) documents the access boundary and cold-start policy setting.

Validation: cargo fmt --all --check, offline locked debug build, cargo clippy --offline --locked --all-targets -- -D warnings, cargo test --offline --locked --lib (159), unittest discovery for test_transfers.py (7), test_openapi.py (6) and test_restart_helper.py (10), isolated npm frontend build and Playwright command.spec.ts (23) passed. Transfer tests include two disposable SSH servers, private helper artifacts, duplicate Start refusal, cross-grant and plan tamper rejection. Re-ran transfer tests after closing test database handles.

Deployed via RESTART.sh with the approved private policy. Verified the live process, both exact pins, one active route, zero receipts at handoff, matching OpenAPI across all four access paths, unchanged local pane PIDs and the live HTTPS inbox without key controls. Gordon received the handoff. No live copies by CC-dev or push.
