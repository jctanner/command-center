# 0253 Scheduled final reports

CC-dev 2026-12-15. Recover watcher report read-only, archive bounded verified replies before cleanup and wait ten minutes after wake acknowledgement.

Matched the original @75 worker conversation SHA-256 to a single native pi session path via CC Files. Read-only recovery and scoped handoff of the final assistant text through the designated ACP broker completed. The old receipt is unchanged. No report contents in this ledger.

Store the verified assistant text (up to 16,000 characters), truncation flag, session and cursor in the opted-in run. Exact matching saved evidence and a 600-second post-ack delay are mandatory at claim. Added launch-specific reads and lazy Command wake details. Updated coordinator instructions and reference docs.

An initial nullable SQL guard test caught a positional parameter error. Fixed it and reran with loopback available for the HTTP fixtures. cargo test --lib passed 141, cargo fmt --check and cargo clippy --all-targets passed. Python schedule-close and release OpenAPI tests passed 6 each. Web build and 25 Command/Schedules Playwright tests passed including an isolated tmux fake pi, immediate ack, aged fixture clock and post-close receipt. ./RESTART.sh confirmed four healthy paths and unchanged tmux processes. Live lookup returned only the requested old receipt and the served schema includes final_reply. No real scheduled worker was closed for testing. Reload frontend once.
