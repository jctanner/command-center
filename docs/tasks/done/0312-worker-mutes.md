# 0312 CC-223 Coordinator notifications by agent

Persist exclusions for exact linked workers. Preserve human approval access, pending events and global watch selection. Validate both selection modes, stale targets, resumption and the card menu.

Deployed Dec 17. Revision-guarded set_muted uses the existing verified worker binding. User alerts and open approvals remain visible. Resume baselines the current reply. See docs/reference/command-wakes.md and cc-wakes for lifecycle and pending events.

Validated with cargo fmt, cargo test --offline --lib (184 passed), cargo clippy --offline --all-targets -- -D warnings, release and staged web builds and Playwright tests/command.spec.ts (33 passed, including mobile and muted ACP approval). Quiet checks deferred restart twice. Warm restart passed all four paths, tmux PIDs unchanged, PR watch 12 targets retained, pi fallback paused. Verified served menu and 10 live worker controls read-only, no live mutes.
