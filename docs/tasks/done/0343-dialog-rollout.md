# 0343 Complete the dialog UX pass

CC-dev, 2026-12-29. Consolidate remaining general-purpose tools and forms, address remaining review findings, and check populated and failure states, focus, draft retention, and scrolling on desktop and phone. Keep transaction logic and specialized workspace layouts intact. Validate with production build, isolated Playwright tests and fixture captures.

## Result

Shared headings, scrolling bodies and action bars now cover Needs You, capacity, wakes, host availability, notifications, keyboard help, clipboard, tmux management and close, reload, ACP close, workstreams, managed schedule jobs and Whiteboard tools. Added a Cancel action for ticket creation, pinned details and schedule history headers, consistent harness labels and discard checks for workstreams and paused job edits. Preserved the dedicated workspace views, mobile inline details, inline coordinator settings and guarded requests.

## Evidence

- `npm --prefix web run build -- --outDir ../target/ui-0343f` passed including type checking. Bundle-size warnings remain.
- Playwright with isolated servers and tmux fixtures using `CC_BINARY=../target/release/command-center` and staged builds in `CC_WEB_DIR` from web. Main suite 95/96, Command, agent and tmux selection 16/16, focused rerun 5/5, final selection 13/13. The dual-tab sound test counted one extra visual notice once under parallel load and passed both reruns. No notification delivery changes. Fixed the test navigation around desktop Details and held the isolated tmux fixture name stable while still testing rename and stale-name rejection.
- [Fixture captures and layout review](../../notes/2026-12-29-dialog-rollout.md). Local verification only. No service restart.
