# 0283 CC-204 hourly workflow gate

CC-dev, 2026-12-16. Separate operator opt-in from one-shot shadows, guard fallback, keep stable hourly baselines, test against fixtures only. No live activation.

Implemented a separate disabled-by-default CC_MARKOV_WATCH operator manifest. One worker, existing slot claims, versioned schedule receipts, private output and opt-in exception journal. The fallback must match the configured endpoint, be paused and have drained. Startup without the manifest disables the workflow and releases the agent for manual rollback. Only exact unchanged bindings retain baselines. Reference and coordinator skills updated.

Validation: cargo fmt --all --check, cargo clippy --offline --all-targets -- -D warnings, cargo test --offline --lib (163), six Python reader/replay tests, one extended SSH loopback test including registration, fallback lock and rollback across restarts. TypeScript/Vite build and 11 Playwright tests passed. Screenshots in .local/0280/list-{1440,390}.png and digest-{1440,390}.png. Mock data only. Hourly transitions and notifications exercised in SQLite fixtures. No live hourly activation, deployment or push. See [0280](0280-pr-review-coverage.md) for isolated comparisons, including the final digest-link verification.

Proposed 48-hour pilot under separate human approval. Keep the agent until then. Reconfirm list, pause and drain, start the new schedule at the next :05, inspect first receipt, monitor missing/partial slots and reverse using the documented rollback. No claim of free-form comment interpretation, pusher identity or automated bot finding counts.
