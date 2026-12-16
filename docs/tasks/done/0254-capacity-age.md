# 0254 Capacity freshness and source duplicates

CC-dev 2026-12-15. Deduplicate per machine, preserve independent windows and verify short and weekly freshness with live screenshot.

The API appended each linked agent's windows. The UI already selected the newest per duration but dropped the value at 30 minutes. Deduplicate exact pool, duration and reset per machine at collection. Show observation age and apply max(1 hour, 10% of duration) until reset.

cargo fmt --check, cargo test capacity (5), cargo clippy --all-targets, release and frontend builds, five capacity/weekly Playwright tests and git diff --check passed. ./RESTART.sh confirmed all four access paths healthy with tmux processes unchanged. Live checks confirmed duplicate readings collapsed to one weekly value alongside both Claude windows. No reported short Codex window. Reload existing clients.
