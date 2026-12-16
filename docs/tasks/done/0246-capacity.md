# 0246 Capacity and wake chat attribution

CC-dev 2026-12-15. Identify automated turns by durable IDs. Read-only provider windows, account grouping and warnings. No automated conservation.

Implemented Command → Capacity and Settings → Providers. [Source limits and label policy](../../reference/command-capacity.md). Confirmed the local Claude get_usage control request on CLI 2.1.347 returns five-hour and weekly percentages with no model prompt. Pi gateway sessions report usage but no verified headroom. No automatic routing or conservation.

[Chat provenance](../../reference/command-wakes.md) joins wake delivery UUIDs, verifies target and summarizes events by decision topic and worker name. Declared senders are distinct from human input. Never infer causal links to created cards.

Validation on 2026-12-15
- cargo fmt --check, cargo clippy --lib --tests, cargo test --lib (139 passed). Fixed fresh schema index ordering after initial run.
- Python token metrics (14), OpenAPI (6 against release, added required Origin to contract), restart helper (9) passed. Increased graceful wait to 45 seconds after the 0245 timeout. No force kill.
- Frontend typecheck and build passed. Playwright Command (15), paste-display (4), recall (2) passed. Updated outdated desktop details and global outbox locators. Includes phone and desktop, lookalike human text, sender and batch, stale readings, cross-machine labels.

Guarded deployment passed all four health paths with unchanged tmux processes. Live checks confirmed attributed wakes and sender receipts, provider windows and unknown quota handling.
