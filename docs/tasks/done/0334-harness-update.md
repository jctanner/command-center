# 0334 Scheduled harness updates

Codex claimed 2026-12-21. Replace the seven paused pi schedules with reviewed harness maintenance. No live execution.

[Workflow and boundaries](../../../workflows/harness-update/README.md). The new harness-update.v1 operation reuses CC’s reviewed Markov binary and endpoint pins, local and jump routing, singleton claims, Command authorization and exception handling. Explicit operator policy opts in. Existing paused pi jobs migrate at startup, keeping IDs, timing and history, replacing the source hash and invalidating old approvals. Enabled jobs cannot be widened. No auto-enablement.

The updater recognizes the managed pi launcher, native Claude and exact npm package entrypoints. Standard Node support is bundled from CC-253. npm version queries select only a newer stable release and use the existing writable prefix. Per-tool versions and constrained statuses are recorded instead of command output. The local Codex --help update warning identifies a possible background-server restart, so standalone Codex self-update is excluded. p15 has root-owned /usr/local npm Codex. Report an outstanding protected update for admin attention without sudo or installing a shadow executable. Keep nvm read-only.

Validation on 2026-12-21

- With MARKOV_BIN="$PWD/.local/0270/markov", cargo test --locked --lib schedules:: passed 39 tests including real local Markov fixture execution with fake tools, migration, approval invalidation, enabled-schedule protection and constrained receipts. python3 -m unittest discover -s workflows/harness-update -v passed 7 tests including SSH workflow validation. python3 -m unittest discover -s workflows/pi-node passed 18. cargo fmt --check and cargo clippy --locked --all-targets passed.
- npm --prefix web run build -- --outDir /tmp/cc334web passed. CC_BINARY=../target/release/command-center CC_WEB_DIR=/tmp/cc334web npm --prefix web test -- tests/schedules.spec.ts -g 'managed jobs' passed 4 cases including partial results.
- Verified all seven paused schedules with no runs via live GET before migration. Saved the previous definitions privately and set harness_update in the existing private policy without changing endpoint or runner pins.
- ./RESTART.sh rebuilt CC, four access paths healthy and tmux processes unchanged. Existing CSS/chunk warnings and an unrelated unresolved mode-switch receipt remain. Post-deployment GET /jobs, /schedules, /jobs/{id} with workflow view and /jobs/{id}/runs verified seven revision-2 harness schedules, unchanged job IDs, machines and times, matching bundled source and transport, no remaining pi-only job, all disabled with no next run and no execution. No real package updates or remote version probes performed.
