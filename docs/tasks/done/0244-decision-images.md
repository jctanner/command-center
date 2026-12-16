# 0244 Decision image snapshots
Claimed by CC-dev 2026-12-15. Bounded local, remote and managed export previews retained with decision history.

Image sources are configured machine IDs and absolute regular-file paths or ready whiteboard export UUIDs. Guarded reads and raster conversion finish before the revision-checked SQLite transaction. The stored hash scopes both PNG sizes to one decision, so history survives edits, source deletion and export expiry. Carrying forward current source and metadata supports offline text revisions. No new upload or URL reader.

The coordinator skill, helper and OpenAPI describe image input, retention and validation. Chose PNG/JPEG/WebP and the existing Whiteboard limits. SVG and video are outside this slice. Verified cargo fmt --check, cargo clippy --lib -- -D warnings, cargo test --lib (138 passed), tests/test_openapi.py (6 passed), and npm --prefix web run build -- --outDir dist-next.

17 Playwright tests passed against the release binary, including Command, guarded downloads, SSH and local PNG capture, managed export fixtures, rejection of oversized/invalid inputs, source changes, offline retention, revision history and mobile zoom. ./RESTART.sh verified four paths and unchanged tmux processes. Confirmed the deployed lightbox bundle, OpenAPI image route and existing decision list without publishing a live card.
