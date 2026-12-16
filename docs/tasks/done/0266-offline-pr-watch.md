# 0266 Offline Markov PR watcher

CC-dev, 2026-12-15. Complete for offline scope. Implement isolated schedule claims and receipts, deterministic comparisons, digest, opt-in exception journaling and fixture replay. Updated [plan 0004](../../plans/0004-markov-workflows.md) for local execution and workflow cards. [Step connections](../../plans/0005-markov-step-connections.md) and UI are proposals only.

[Verification](../../notes/2026-12-15-offline-pr-watch.md) covers six Rust cases and six synthetic CLI slots. No live provider calls, schedule changes, credentials, remote installations or workflow messages. Leave live dispatch disabled. Next step requires separately reviewed restricted access and explicit approval of a shadow run.
