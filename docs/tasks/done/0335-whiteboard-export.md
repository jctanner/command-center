# 0335 CC-256 Whiteboard export
Claimed by Codex 2026-12-22. Reproduce the renderer failure, fit browser PNG, improve errors, test and export the requested board.

[Bug 0082](../../bugs/fixed/0082-whiteboard-export-bounds.md). Revision 21 of the requested 221-element board reproduced the failure in the old isolated release worker in ~0.07 seconds. The shared drawingBounds function includes overhanging text, stickies and padding. Half-size dimensions round to 3857 × 2189, or 8,442,973 pixels. Server limits unchanged. Managed export at 0.486 light succeeded, decoded 3749 × 2128 and 643734 bytes with hash verified. Browser fit automatically uses 0.688, verified 5308 × 3013 via a GET-only live Chromium session. No board edits or attachment sends.

Validation on 2026-12-22

- cargo fmt --check, cargo clippy --locked --all-targets, cargo build --release --locked and cargo test --locked --lib whiteboard passed, 28 Rust tests. New release worker replay reported numeric limits and scale 0.486 for both oversized requests and rendered that scale.
- npm --prefix web run build -- --outDir /tmp/cc335web and node web/tests/whiteboard-render-core.test.mjs passed. CC_BINARY=../target/release/command-center CC_WEB_DIR=/tmp/cc335web npm --prefix web test -- tests/whiteboard-export.spec.ts tests/whiteboard-palette.spec.ts passed 13 cases after fixing a missing test import. All 3 export cases passed again after Linux worker fix.
- python3 -m unittest discover -s tests -p test_whiteboard_exports.py passed 19 cases including CLI diagnostics and replacement of a temporary executable while the service was running. Existing SQLite fixture ResourceWarnings.
- Published only the new browser bundle and both whiteboard HTML entries. No backend restart. The release build removed the running service's worker lookup path. Restored its exact executable bytes privately at the Linux deleted-path alias and confirmed a second managed PNG matched the first checksum. New Linux source uses /proc/self/exe. Diagnostics and that permanent fix are staged for the next approved restart. See [handoff](../../notes/2026-12-22-whiteboard-export.md).
