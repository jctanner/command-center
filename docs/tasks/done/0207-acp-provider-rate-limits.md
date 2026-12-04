# Task 0207 · ACP provider rate limits (CC-164)

Claimed by CC-dev on 2026-12-04. Surface temporary provider limits separately from protocol failure. Fixture tests only, no live agent mutation or rate-limit reproduction.

The failure originated in the broker's session/prompt response callback. Prefer the installed Claude adapter's structured rate_limit errorKind/resetsAt and use an exact same-turn Claude notice as a legacy fallback. Preserve genuine protocol failures. Rate-limited receipts are terminal and not replayed. Queued follow-ups are held. No reset timer triggers a send. The card and ACP chat show the reset hint without treating the state as an approval.

Validated with 49 broker tests, 116 Rust library tests, strict Clippy, frontend build, ACP schema validation and 27 Playwright ACP tests against fake adapters and isolated tmux. No production agents were prompted, restarted, or otherwise mutated. Commit/deploy await human request. Already-running brokers need an explicit update to classify future limit events.
