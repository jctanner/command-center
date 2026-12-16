# 0242 Decision-priority wakes
Claimed by CC-dev 2026-12-15. Separate human decision batches from capped worker wakes and show eligibility.

Decision-only batches bypass worker limits and take priority after 30 seconds of quiet (90 seconds maximum batching). Worker attempts default to 12 per rolling hour, configurable 1–60 without changing the watch policy. Worker events batch for 90 seconds. Existing readiness, pause, uncertainty and acknowledgment checks still apply. Command shows local eligibility in the tooltip and panel.

Verified cargo fmt --check, cargo clippy --lib -- -D warnings, cargo test --lib (134 passed), web build, Command Playwright (13 passed), tests/test_openapi.py (6 passed on release and rebuilt debug after a stale embedded contract). ./RESTART.sh verified four access paths and unchanged tmux processes. Live policy inherited 12 and correctly counted five earlier worker attempts.
Live audit showed all six blocked answers submitted together after deploy, awaiting independent acknowledgment. Two worker replies remained separate and the worker attempt count stayed at five.
