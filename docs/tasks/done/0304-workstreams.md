# 0304 Cross-machine agent workstreams

Persist named card groups separately from tickets and card controls. Use verified restart transfers. Display activity, explicit dependencies and linked decisions. Support coordinator and human edits by revision.

Implemented a shared revisioned list linked by opaque process card keys. Grouping and pinning remain independent. Open decisions use the linked ticket topic convention. No suffix assignment or automatic membership inference. Included the API contract and coordinator instructions.

Verified cargo fmt --check, cargo test --offline --lib (178 passed), Clippy with warnings denied, six OpenAPI tests, frontend build and eight focused browser tests (pinned-order and workflow-definition) against debug fixtures. The restart fixture now initializes group storage. Fixed an obsolete card seed and a global footer rule hiding mobile dialog controls. Cross-machine drag, status, decision display, restart and group removal on phone passed. No live groups created or deployment.
Deployed in the quiet window with 0303 and 0305. Verified no pending wakes twice, pre-restart notice completed, four healthy paths, one transfer route, unchanged tmux processes, group list available and all-clear sent.
