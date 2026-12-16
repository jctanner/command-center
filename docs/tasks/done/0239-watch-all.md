# 0239 Watch all workers
Claimed 2026-12-15 by CC-dev. Reconcile all verified live workers and display coverage without retargeting the owner.

Automatic coverage uses the same process-linked targets as the queue. Exact new identities start from the observed tail, dropping absent identities. Manual mode supports 256 workers. See docs/reference/command-wakes.md for scan and first-observation limitations. The owner remains explicitly bound.

Validated cargo fmt, Clippy, 132 Rust library tests, 12 remote ACP fixture tests, 6 OpenAPI tests, web build and 12 Command browser tests including 70-worker backend reconciliation and desktop/mobile markers. RESTART.sh verified four access paths with unchanged tmux processes. Checked the existing owner, revision, empty inbox and 17 live bindings, then enabled the requested watch_all policy with the same owner. Live read-back confirmed revision 4, enabled_all audit, 17 marked workers and the checked Settings control. The owner was excluded. No synthetic wake or replacement agent launched.
