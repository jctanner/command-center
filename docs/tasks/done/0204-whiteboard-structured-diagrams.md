# Task 0204 · Whiteboard diagramming batch 2

Claimed 2026-12-03 by CC-dev. Add four diagram shapes, orthogonal arrows with explicit ports, canvas locks and persistent layering, and a layered graph API with named containers. Keep Batch 1 and legacy scenes compatible. Use disposable fixtures, not the live example board.

Implemented four semantic shapes, bounded orthogonal routing with optional bound ports, canvas locks, persistent z-order, and a layered graph placement mode with labelled edges and flat regions. The graph API retains its prior linear default and operation UUID behavior. Server/browser share the drawing engine. Cropped image exports use the original route without exporting other element metadata, while scoped native JSON remains a semantic excerpt.

Verification: Rust library suite (116 passed), strict Clippy and formatting, frontend typecheck/build, shared rendering tests, Whiteboard schema and route coverage, 36 HTTP tests and 35 Whiteboard browser tests. The final route-reuse adjustment was rechecked in an isolated asset directory with the export and prototype suites.

No backend restart and no mutations to CC-146. The pre-task served asset entrypoints were restored from the tracked baseline after a test build used the default output directory.
