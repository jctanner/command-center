# 0340 Schedule editor shortcuts

CC-dev, 2026-12-29. Follow up the dialog review with timing presets, timezone suggestions and a machine-scoped project picker in agent schedules. Keep manual paths, custom timing, previews and paused defaults. Verify desktop and phone with fixtures.

Implemented presets mapped to the existing cron field, browser IANA suggestions and pinned-first project selection. Discard stale responses by connection revision and request sequence. No changes to the scheduler, workflow definitions or enablement.

From web, npm run build -- --outDir ../target/ui-0340 passed including TypeScript. With CC_BINARY=../target/release/command-center and CC_WEB_DIR=../target/ui-0340, npm test -- tests/{dialog-system,schedules}.spec.ts --workers=2 --output=../test-results/ui-0340-all passed 23/23. Reviewed fixture captures at 390 and 1440 px. No live schedule changes.
