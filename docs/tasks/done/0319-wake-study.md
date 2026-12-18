# 0319 CC-241 Coordinator wake study

CC-dev, 2026-12-18. Measure 48 hours of wake classes and whole-batch savings before proposing routing. No delivery changes. Reviewer experiment follows separately, subject to data boundary checks.

Phase A analysis complete in [plan 0010](../../plans/0010-routine-wakes.md). Verified 406 submitted batch IDs and event counts against coordinator inputs using read-only state and restart backups. Five already-applied batches and one direct-chat candidate, three protected mixed batches. No behavior, owner, credentials or provider changes. Await routing review. Confirm data permissions before real phase B scenarios.

2026-12-18. Approved for self-contained packets and observation only. No suppression, auto-ack or delegation changes. Stage B after deployment, real work only and synthetic personal replacements. Show mix before any provider test.

Phase A implemented. Review packet and owner fingerprint allow a single helper invocation on routine batches. The existing POST and explicit ack remain mandatory. Attempt-level comparison stores no excerpts. Approval and stall events, missing or uncertain evidence, ordinary free-form replies and unverified origin remain protected. Retained signals are observational only.

Validation on p15: cargo fmt --check, cargo clippy --offline --all-targets -- -D warnings, cargo test --offline --locked --lib (188 passed), unittest test_cc_wakes and test_wake_preview (5 + 2 passed), OpenAPI JSON parse, four Command Playwright cases for native and ACP chat provenance, wake controls, paused answer inbox and delay warnings. Guarded preflight found zero pending wakes, Ready owner and paused fallback.

Phase A 81c3297 live. Final pre-stop guard deferred the first attempt when Gordon started working. Warm restart once Ready and clear verified four health and asset paths, unchanged tmux processes, pilot targets and next slot, paused agent fallback, jobs state and one transfer route. Read-only observations returned rule version 1 in observe_only mode, initially empty. No synthetic live wake.

Phase B local candidate index prepared after deployment, owner-only outside git. See plan 0010 for mix. No provider calls. Pending content review and mix feedback.

Phase B mix approved. Screen each case before inference, enforce synthetic substitutions for personal and mixed data, keep sealed outcomes local and judge disputes only. No live CC actions.

Phase B complete. [Replay report](../../notes/2026-12-18-wake-replay.md) and shuffled labels record the screened 55 work, 45 synthetic routine and 20 synthetic challenge cases. Both judges assessed only the 69 disputes. No model or owner change, no automatic suppression, no deployment. Verified offline scorer against the four runs and both judge outputs, three unit tests passed. Retain the current coordinator. Further operational changes require a new decision.
