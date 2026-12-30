# 0341 Agents filter dialog

CC-dev, 2026-12-29. Simplify the filters and tools dialog, show live matching agent counts, preserve toolbar search and current chat, and check desktop and mobile layout, keyboard focus and tool access.

Consolidated status choices in the select, including Needs attention. Reused the shared panel and added a live count across the inventory before card grouping. Kept toolbar search independent and separated queue tools. Corrected five malformed queue media queries found by the CSS minifier.

Built with `npm run build --prefix web -- --outDir ../target/ui-0341`. Fixture captures under `.local/reviews/ux-0341/images` show heights of 466 px at 1440 wide and 561 px at 390 wide, previously 597 and 687 respectively. The first browser pass exposed a toolbar assertion predating Needs You and a measurement before the fixture card was visible. Updated the assertion and waited for visibility.

Final Playwright pass from web with CC_BINARY=../target/release/command-center and CC_WEB_DIR=../target/ui-0341, npm test -- tests/{agents-polish,dialog-system}.spec.ts --workers=2 passed 34/34. No production changes.
