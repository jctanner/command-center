# 0292 Watch-list revisions

CC-dev. Validate and preview targets, explicitly apply and roll back, pin receipts and highlight sources. Use isolated tests only for mutations.

Added a saved-target preview in Schedules → View workflow → Changes. Approval binds to the current schedule revision and SHA-256 of the validated list. A single SQLite transaction around the schedule update, previous snapshot and unchanged-binding baseline retention prevents partial activation. The next hourly claim uses the effective selection for both execution and receipt pins. Each operator-approved target keeps its ID and repo/PR binding. Changing operator bindings invalidates overrides. Draft scripts never run.

Reused CodeMirror grammars and Lezer tokens across Files and the raw viewer. The diff distinguishes additions from removals using signs and colors. Updated the schedule reference and OpenAPI.

Validation included cargo fmt --check, cargo clippy --offline --all-targets -- -D warnings, cargo test --offline --lib (170 passed with loopback allowed), release build and npm frontend build. Schedules, workflows and workflow-definition browser suites passed all 17 tests after correcting test navigation between disposable servers. Rust coverage includes invalid rows, stale Apply, restart persistence, claimed-run refusal, pins and rollback. Desktop and phone applied and rolled back an isolated change only. Screenshots under .local/0292 include fixture Diff and Files-draft captures.

RESTART.sh completed with all four listeners serving the tested bundle. The live nine-target hash and next slot matched before and after. The pi fallback stayed paused, tmux processes were unchanged, and the SSH agent and transfer policy remained loaded. GET-only Playwright verified the Changes tab, syntax highlighting for all three formats, and console on p15 at 1920 and 390 px.
