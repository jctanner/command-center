# 0291 Inspect Markov workflow definitions

CC-dev · 2026-12-16. Read-only reviewed source, pins, steps and targets in Schedules. Distinguish the run console. Verify on desktop and phone and warm-deploy.

The list had targets and a digest but no source inspector. Added the bound definition route, five-step overview, raw template and scripts, and Console & digest on both latest and historical runs. New receipts retain the pins. Older runs disclose missing hashes.

Edit creates or reopens a private draft per source and target fingerprint in Files. The operator configuration and compiled runner never consult that folder. Proposed follow-up for Gordon to take to jtanner is a validated target-only diff and explicit Apply with rollback. Changes to executable logic still need code review.

Validation on p15 included cargo fmt --check, Clippy with warnings denied, cargo test --offline --lib (169 passed), release and TypeScript/Vite builds. Ten schedules.spec.ts checks passed. The original workflow test timed out targeting the new duplicate console label behind the modal. Scoped its locator to the run history dialog and reran workflows.spec.ts and workflow-definition.spec.ts (7 passed). Disposable desktop and phone drafts survived save and reopen with the active definition unchanged.

The first RESTART.sh build was interrupted before stopping the service. The second completed after the watcher drained. All four paths served the tested bundle, tmux processes stayed unchanged, the loaded SSH agent and one transfer route survived, and the pilot next slot and paused pi revision 21 matched before and after. GET-only Chromium checks on p15 at 1920 and 390 px verified five steps, nine targets, raw YAML and console access without horizontal overflow. Screenshots in .local/0291/Workflow-{1920,390}.png and Template.png. Files-draft-{1440,390}.png use disposable fixtures.
