# 0339 Shared dialogs and form controls

CC-dev, 2026-12-29. Use the launcher as the reference, migrate editors, confirmations and tools, provide a theme showcase, and validate keyboard, focus, unsaved changes and action visibility across screen sizes.

## Scope and implementation

Codex and Claude independently reviewed fixture screenshots. The most visible recurring problems were long forms hiding their actions, uneven controls and accidental dismissal. See [ADR 0009](../../decisions/0009-shared-dialogs.md) and the [dialog reference](../../reference/dialogs.md).

Added shared controls, native dialog shells, theme gallery and an asynchronous replacement for browser confirmations, prompts and alerts. Memory and Schedules protect drafts and keep actions visible. Adjusted ticket navigation and attributes, agent tools, launch controls, decision actions and integration settings. Specialized workspaces retain their own lifecycle. Decoupled UUID generation from Whiteboard sync so common UI imports do not eagerly load the hidden workspace.

## Verification

- TypeScript passed with `cd web && node_modules/.bin/tsc --noEmit`. Production frontend built with `npm run build -- --outDir ../target/ui-0339d`. Existing queue media-query syntax and bundle warnings remain.
- Used Playwright against temporary CC instances with fixtures. Earlier focused runs included 48 passing agent, outbox, ACP, terminal, Command and launch checks. Verified form screenshots at 390 and 1280 against the checked-in baselines without updating them. Exercised portrait and landscape Chromium touch emulation, keyboard dismissal, dirty-form protection, focus restoration, action visibility and scrolling.
- Corrected a schedule preview collision found in phone captures and a run-history style regression. Tests now wait for the prompt fixture file, visible ticket dialog and discovery of the exact fixture pane before assertions.
- Before and after measurements at 1280×720, 1440×900, 1920×1080 and 390×844. Schedule Save and Cancel at 390 previously ended 352 px below the dialog. Memory actions ended 105 px below. Both now end 8 px inside it on phone and 13 px inside on desktop. Fixture comparison is local under `.local/reviews/ux-0339/after/index.html`.
- No physical phone, live agents or deployment used.
- Final browser pass with `CC_BINARY=../target/release/command-center CC_WEB_DIR=../target/ui-0339d npm test -- tests/{dialog-system,ticket-layout,memory,agent-launch-layout,schedules,whiteboard-shared,settings,workflows,restart}.spec.ts --workers=3` passed 86 of 87. The Claude SESSION.sh check timed out waiting for a refreshed queue. Increased its test polling budget to cover the four-second queue cache cycle and repeated all three wrappers with `--repeat-each=3 -g 'foreground .* behind SESSION'`. All nine passed. No runtime discovery changes. Type check and diff whitespace check passed.
