# 0258 Pulse readability and token coverage

CC-dev. Check actual counter availability, isolate active flow, label snapshot scale, clarify collection start.

Verified native pi and Claude supplied totals. Some native Claude counters were incomplete and ACP provided context only. The UI treated zero as missing. Added compatible per-family working coverage counts so idle sessions cannot mask gaps. Added Show Done with rescaling, explicit right-axis snapshot label and collection date. Kept snapshots isolated as requested in the history decision. Updated OpenAPI and endpoint reference.

cargo fmt, cargo test telemetry (4), cargo clippy --all-targets, release and web builds, tests.test_openapi (6), focused Pulse and timeline Playwright (2) and git diff --check passed. Ready for next commit/deployment.
