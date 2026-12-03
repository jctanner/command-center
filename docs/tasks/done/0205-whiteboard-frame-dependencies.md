# Task 0205 · Narrow Whiteboard frame dependencies

Claimed by CC-dev on 2026-12-03. Compare the saved intents read-only, reproduce the conflict on fixtures, narrow ordinary member edits, and make the helper report precise 409 details. No live board writes or deployment.

Read-only replay of the old dependency calculation against the retained revision 7 showed 31 required revisions and 24 missing. All 24 IDs added by the successful intent were frame members. The old container expansion was the same for arrows and text. Arrow bindings add separate endpoint guards. The original text-move payload is not available for exact comparison.

The backend and browser now separate ordinary element edits from container structural changes. Revisions for old and new members are checked on structural edits only. Binding guards, atomicity, draft protection and no-retry behavior remain. Dependency conflicts list missing, stale or absent IDs, and the helper reports the bounded server detail.

Verification: Rust formatting, 116 library tests, strict Clippy, frontend build, 39 Whiteboard HTTP tests, and nine shared Whiteboard browser tests using temporary assets and databases. No live edits, commit or deployment.
