# 0345 Quiet chat scrollbars

CC-dev, 2026-12-30. Show scrollbars during scrolling in native and ACP chat, including Gordon. Remove the left rule on Gordon replies. Preserve scroll positions, message formatting, forced colors and nested scroll areas.

Shared scroll listener reveals the thumb until 750 ms after the last scroll. Keeping the scrollbar width stable avoids reflow. Forced colors use browser defaults. Gordon replies lose the decorative border and extra padding. Markdown quotes are unchanged.

Production build passed with `npm --prefix web run build -- --outDir ../target/ui-0345a`. In web, `CC_BINARY=../target/release/command-center CC_WEB_DIR=../target/ui-0345a npm test -- tests/agents-polish.spec.ts tests/command.spec.ts -g 'chat scrollbar|Command hosts|Gordon keeps the split|folding newly completed|search toolbar|mobile Command tabs'` passed 10/10 in Chromium with isolated fixtures. No live changes.
