# 0264 Inline artifact locations

CC-dev 2026-12-15. Verify both remote reports, scope filenames to their stated directory and leave suffixes unlinked. Test and deploy without changing remote permissions.

[Bug 0072](../../bugs/fixed/0072-inline-artifact-locations.md). Updated chat-markdown.ts and the file downloads reference. npm run build --prefix web -- --outDir dist-next and git diff --check passed. Release Playwright chat-file-links.spec.ts passed all 36 cases including native desktop and ACP phone downloads for both report formats. After atomic frontend deployment, verified all four access paths and entry assets, unchanged local tmux PIDs and the exact browser menu URLs by HEAD. Both MP4s in both reports and the notes returned 200. No links on suffix, directories or bare script mentions. No remote changes.
