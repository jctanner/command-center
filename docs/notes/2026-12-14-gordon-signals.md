# Gordon communication signals · 0232

The prototype's simulated send/reply targets never became live worker links. [ADR 0007](../decisions/0007-command-signals.md) records the bounded journal and correlation choice. [Command](../reference/command.md#gordon-communication-signals) and the cc-message skill cover behavior and attribution.

Passed cargo fmt, cargo build, cargo build --release --locked, cargo clippy --lib -- -D warnings and cargo test --lib (126). Passed Python fixture suites test_agent_history (38), test_agent_outbox (7), test_openapi (6), test_acp_remote and test_acp_broker. npm --prefix web run build -- --outDir dist-next succeeded with existing bundle warnings. CC_WEB_DIR=dist-next npm --prefix web test -- tests/command.spec.ts tests/gordon.spec.ts tests/keyboard-shortcuts.spec.ts passed 14 checks. Loopback suites needed execution outside the sandbox. Inspected the outbound particle in Chromium. The browser test uses a disposable backend and fixture journal rows, including wrong sender, replaced process, receipt, return, failure and refresh. No live agent messages.

Next check on an authorized coordinator exchange with fresh sender metadata. Old clients omitting sender cannot be attributed. No wakeups.
