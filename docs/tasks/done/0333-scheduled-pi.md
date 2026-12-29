# 0333 Scheduled managed pi Node

Codex claimed 2026-12-21. Add fleet scheduling support without live execution or enablement.

Shipped ensure-pi-node.v1 via [managed jobs](../../reference/managed-jobs.md#managed-pi-node-schedules). One operator-pinned paused schedule per CC endpoint, separate from Observatory lifecycle policy. The private config.pi-node.json was prepared by python3 workflows/pi-node/schedule.py --binary .local/0270/markov. Chose Sunday 03:00–04:00 America/New_York in ten-minute steps as an editable default. No enablement, approval responses or live maintenance. Enablement requires the linked coordinator and exact human Command decision per job. Adding machines requires policy review. Changed endpoints fail closed. Earlier one-shot tools remain available.

The first real Markov temporary-home fixture showed default run IDs are eight characters. Supply a fresh UUID via --run-id and check the exact completed root record before reporting verification. Scheduler recovery never replays an uncertain occurrence.

Validation 2026-12-21

- cargo fmt --check and cargo clippy --locked --all-targets passed. MARKOV_BIN="$PWD/.local/0270/markov" cargo test --locked --lib schedules:: passed 35 tests. Same MARKOV_BIN with python3 -Werror -m unittest discover -s workflows/pi-node -v passed 18.
- npm --prefix web run build -- --outDir /tmp/cc333web passed with existing CSS and bundle-size warnings. CC_BINARY=../target/release/command-center CC_WEB_DIR=/tmp/cc333web npm --prefix web test -- tests/schedules.spec.ts -g 'managed jobs' passed three browser checks outside sandbox using isolated tmux.
- ./RESTART.sh built and deployed. Four access paths healthy, tmux processes unchanged. Existing unresolved mode-switch receipt preserved. Live read-only GET /jobs, /schedules, /jobs/{id} with workflow view and /jobs/{id}/runs checked seven distinct configured machines, expected cron and transport, all matching sources, disabled, no next run and empty histories. Remote installation and real version verification remain untested by design.
