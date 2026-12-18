# 0318 CC-239 Paused workflow inspection and edits

Expose reviewed workflow definitions and paused configuration edits. Preserve owner-only enables, revision and pilot protection.

The schedule list excluded managed jobs from the PR-specific viewer and agent editor. A separate reservation blocked all pi fallback edits. Added read-only source inspection with saved settings and a catalog-match warning, plus stored execution information for paused PR watches without a manifest. The human update endpoint shares the job transaction, preview hash, revision, receipt and approval invalidation. It only saves paused definitions. A reserved agent fallback can be edited while paused on the original endpoint. Its run, retire and enable guards remain.

Validation passed with 185 Rust library tests, strict all-target Clippy, TypeScript/Vite build, 19 Schedules and workflow Playwright tests and three pinned Markov loopback tests. Covered stale or enabled edits, old decision invalidation, duplicate recovery, enabled-field injection, paused fallback editing and blocked activation.

Quiet warm deploy verified on all four paths with identical tested assets, unchanged tmux processes, preserved managed jobs, PR-watch targets and next slot, and paused fallback. GET-only live Playwright checks at 390 and 1440 px verified both workflow viewers, the paused Observatory editor and the disabled pi fallback enable checkbox. No live schedule edits.
