# 0250 Capacity window coverage

CC-dev 2026-12-15. Check reported provider windows, retain independent observations across partial samples and verify stale meters.

Live diagnostic on the local host with Codex 0.177.4 showed only 10080 primary, no secondary, in both recent rollout tails and account/rateLimits/read. Claude get_usage returned numeric five-hour and weekly quotas. Added scoped weekly names when populated and kept partial reports independent across Codex tail events and both provider caches. No synthetic duration or new background probe.

cargo fmt --check, cargo test capacity (4), cargo test token_metrics (9), cargo clippy --all-targets, unittest discover test_token_metrics.py (15), and Playwright command.spec.ts -g '[Cc]apacity' (3) passed. Release build and ./RESTART.sh succeeded with four healthy paths and unchanged tmux processes. Live capacity API after warmup matched both Claude windows and weekly Codex. Pi quota remains unreported.
