# Command wakes · 0233

[Design](../decisions/0008-coordinator-wakes.md) and [use](../reference/command-wakes.md). Event records project to an independent inbox in the journal transaction. Automatic input is opt-in and limited to the review notice. Previous brokers require a separately requested update. No real wake or live agent restart was requested for validation.

Passed cargo fmt --check, cargo clippy --lib -- -D warnings, cargo build --locked --release and cargo test --lib --quiet (129). Python suites test_openapi (6), test_busy_agent_input (8), test_acp_broker (52), test_acp_remote (12) and coordinator/tests (14) passed. The first native fixture exposed a deferred pre-paste boundary on a busy transition. Verified explicit rejection on both readiness checks. Tests requiring localhost or Unix sockets ran outside the restricted sandbox.

npm --prefix web run build -- --outDir dist-next and CC_BINARY=../target/release/command-center CC_WEB_DIR=dist-next npm --prefix web test -- tests/command.spec.ts tests/gordon.spec.ts tests/keyboard-shortcuts.spec.ts passed (16). Checked a 360px phone screenshot, explicit designation, pause, inert report markup, real decision persistence on a paused isolated backend, stale target refusal and exact dismissal. Rust fixtures cover watched cursor baselines, batching, acknowledgement, cap, duplicate reports and restart recovery. Existing frontend CSS and bundle warnings remain.

Next check is a human-enabled batch on a freshly designated live coordinator. Native status and empty-editor recognition depend on supported CLI layouts. The API trusts the existing CC deployment boundary.
