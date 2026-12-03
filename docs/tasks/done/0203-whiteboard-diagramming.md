# Task 0203 · Whiteboard diagramming batch 1

Claimed 2026-12-03. Drawing/export parity, canvas frames/groups, and revision diffs. Leave CC-146 untouched. Batch 2 (extra shapes, elbow routing, locking/layers, structured layout) is deferred.

Implemented optional line, arrow and text styling using shared browser/export geometry. Add, edit and move titled flat frame/group containers in Sketch settings. Export scopes can resolve a canvas container or a legacy named region. The changes endpoint reads retained snapshots, distinguishes operation actor from element author, and refuses incomplete history. Updated OpenAPI, coordinator helpers and the Whiteboard skill.

Validation on isolated local fixtures: 116 Rust library tests, strict Clippy and formatting, frontend typecheck/build and shared geometry checks, 32 HTTP Whiteboard tests, 34 Whiteboard Playwright tests followed by a focused five-test rerun after final canvas adjustments. Whiteboard OpenAPI schemas and route coverage pass. The broader OpenAPI suite still fails its Origin parameter assertion on six unchanged memory, schedule and pi-bridge operations, also missing from the contract at HEAD.

No live board changes, commit or deployment. CC-146 can be redrawn after deployment. Flat membership is intentional for this slice.
