# 0342 Visible launch permissions

CC-dev, 2026-12-29. Show the current native launch permission choices at the point of action, with keyboard and touch access to the settings, and preserve the existing explicit launch flow. Check desktop, narrow phone, landscape and protocol changes with fixtures.

Added a native Codex and Claude footer shortcut that opens and focuses Permissions. Explicit changes are highlighted and the Codex policy selector is hidden for Claude. The launcher still invalidates preparation on trust changes. No transport or backend changes.

Production build passed with npm run build --prefix web -- --outDir ../target/ui-0342. In web, CC_BINARY=../target/release/command-center CC_WEB_DIR=../target/ui-0342 npm test -- tests/{agent-launch-layout,launch}.spec.ts --workers=2 -g 'launcher|footer opens|mode changes|keyboard options|approval policy' passed 16/16. Tested keyboard, touch, policy resets, grant invalidation, hidden controls and no writes from the shortcut with temporary fixtures. Reviewed phone captures at 390×844 under .local/reviews/ux-0342/images. No live launches.
