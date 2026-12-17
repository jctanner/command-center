# 0286 Native outbox capacity

CC-dev · 2026-12-16 New York. Restore admission after lifetime receipt count reaches 4096. Preserve UUIDs, evidence, uncertain input and drafts. Exercise limits, bounded polling and browser recovery with isolated fixtures.

The live ledger reached 4,096 rows with just one submitted message, 485 Seen and 3,610 archived. Archiving never reduced the lifetime row count. Charge the 256 slots and 4 MiB UTF-8 budget only to unresolved deliveries inside the insertion transaction. Keep historical UUIDs, log positions, attachment cleanup and attribution intact. Use partial indexes for the worker and the latest 100 settled receipts. Retained history still occupies disk.

A definite refusal leaves the draft editable without persisting a fake receipt. Existing browser-only rejections remain recoverable from All outboxes. Ambiguous responses still reconcile without retry.

Verified cargo fmt, Clippy all targets with warnings denied, 165 library tests, release build and TypeScript/Vite build. Isolated Playwright outbox suite passed 22 cases, then both focused checks passed including the added restart case admitting UUID 4,097 exactly once. One concurrent fixture startup timed out during compilation before the successful rerun. No live test messages.
