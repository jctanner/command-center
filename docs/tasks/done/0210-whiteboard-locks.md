# Task 0210 · Whiteboard locks (CC-177)

Claimed 2026-12-07 by CC-dev. Add persisted board locking, enforce element and container locks, and preserve conflicting drafts. Test with disposable boards only.

Server-side 423 enforcement protects element and inherited frame/group locks, including bound arrow anchors. Board locking uses metadata revisions, is attributed in revision history, and blocks drawings, uploads and board deletion while retaining read/export/region access. The canvas shows lock indicators, allows read-only navigation and preserves conflicting drafts. The coordinator docs and helper use an explicit lock intent.

Verified 117 Rust library tests, strict Clippy, 42 Whiteboard HTTP tests, a frontend build, and 37 Whiteboard browser cases across the full run and the focused rerun with a corrected SVG click target. No live board changes, commit or deploy.
