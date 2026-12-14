# 0218 Command decision inbox
Claimed by CC-dev 2026-12-14. Build durable revisioned decisions, coordinator extraction skill and desktop/phone trial. No automatic agent actions.

Implemented SQLite current state and revision history with stable UUIDs and unique topic slugs. Added Command first in navigation while preserving startup routes. Coordinator discovery opens the existing process-bound chat. Live prompts reuse Needs You. Added cc-decisions, helper, contract and reference. Fixed [contract validation](../../bugs/fixed/0071-openapi-shared-parameters.md).

Verified cargo fmt --check, cargo build, cargo clippy --lib -- -D warnings and cargo test --lib (122 passed). npm --prefix web run build -- --outDir dist-next passed. CC_WEB_DIR=dist-next npm --prefix web test -- tests/command.spec.ts tests/navigation.spec.ts tests/needs-you.spec.ts tests/memory.spec.ts passed 15 tests. python3 tests/test_openapi.py passed 6. Loopback tests ran outside the network-restricted sandbox. Desktop and phone screenshots checked. Removed duplicate single-card mobile heading and fixed header overflow at 1440px.

Synthetic trial used helper, Rust and Chromium to publish, defer, reopen, answer, hand off between two coordinator labels and verify an outcome. Stale answer rejected with draft retained. No live worker contact. No automatic transcript scans, reconciliation or execution. Human evaluation of extraction quality awaits a scoped coordinator pass after deployment.
