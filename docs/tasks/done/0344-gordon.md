# 0344 Gordon workspace refinement

CC-dev, 2026-12-30. Simplify navigation, separate wake delivery from animation, make chat proportions adjustable and add read-only swarm previews. Keep guarded inputs in Agents. Validate with fixture screenshots and Playwright.

## Implementation and checks

Implemented the three presets with a persistent keyboard and pointer divider, a compact toolbar, paused-answer indicator and separate warning for delayed or uncertain delivery. Added a Gordon composer, assistant styling, ACP activity counts and read-only native and ACP previews. Native completed activity already groups adjacent entries. See the [review](../../notes/2026-12-30-gordon-layout.md) and [Command reference](../../reference/command.md).

TypeScript and the production build passed with `npm --prefix web run build -- --outDir ../target/ui-0344c`. In web, `CC_BINARY=../target/release/command-center CC_WEB_DIR=../target/ui-0344c npm test -- tests/command.spec.ts tests/workflows.spec.ts --workers=3 --output=../test-results/ui-0344c` passed 45/45 using temporary instances. Coverage includes keyboard and pointer sizing, draft and selection retention, stale worker identity, no preview writes, guarded approvals, wake warnings, large and split desktops, phone and landscape. Inspected local fixture images. No production changes.
