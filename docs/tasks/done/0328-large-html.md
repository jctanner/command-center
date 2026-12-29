# 0328 Large HTML chat links

Codex claimed 2026-12-21. Verify the presentation link, add bounded read-only HTML preview beyond the editor limit, preserve sandbox and downloads.

The existing relative chat path was correct. Its self-contained HTML exceeded the editor cap. Added read-only static snapshots through the existing attachment stream for UTF-8 HTML up to 8 MiB. Preserve the 1 MiB editor and draft limit, CSP, inert iframe, revision checks and original attachment. No edits to the linked project. Interactive features and inline SVG remain outside the static preview.

npm --prefix web run build -- --outDir /tmp/cc328web passed. CC_BINARY=../target/release/command-center CC_WEB_DIR=/tmp/cc328web npm --prefix web test -- tests/chat-file-links.spec.ts tests/files.spec.ts -g 'HTML|agent file links|stale agent endpoint|binary downloads' passed nine checks. Two additional disposable browser checks clicked the original relative Markdown link using the actual local file on an isolated backend. Both viewport sizes rendered 25 articles and decoded 25 visible images. Downloads were byte-identical. No page scripts executed. ./RESTART.sh verified all four access paths and unchanged tmux processes.
