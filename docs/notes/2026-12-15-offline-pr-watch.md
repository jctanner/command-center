# Offline PR watcher evidence

- cargo fmt --all --check and cargo clippy --offline --all-targets -- -D warnings passed.
- cargo test --offline --lib passed 152 tests including six workflow cases. Two unrelated loopback tests required local socket permission. Rechecked after treating a bot verdict only on an old head as incomplete coverage.
- [Replay commands](../../workflows/pr-watch/README.md) passed with the locally installed Markov CLI. Six isolated hours, two targets per hour. Baseline, no change, edited review and merge, new head with an old bot verdict, expired login, recovery. No agent launch or real wake. Rust tests additionally cover missing data, stale or conflicting import, missed occurrence, failed transaction, opt-in and restart between import and acknowledgement.
- Reviewed 02 and 05 rendered at 1660 × 1040, under 300 KB each. The displayed step progress is proposed. No upstream edits or live deployment.
