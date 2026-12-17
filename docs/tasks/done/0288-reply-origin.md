# 0288 Worker reply attribution

CC-dev · 2026-12-16. Annotate worker.reply from verified turn evidence, preserve wake policy and ask before changing suppression.

New worker.reply events expose details.reply_origin for the coordinator. Native matches the linked reply's input position, file identity and digest to Seen evidence or the original scheduled prompt. ACP uses the completed turn and recipient identity. New composer sends explicitly declare human origin. Direct terminal input, mixed consecutive native prompts and absent proof stay unknown. No prompt text in wake events, no extra polling, no changes to dispatch, approvals, reporting or acknowledgements.

Updated the API contract and cc-wakes guidance to avoid routine recaps of human-directed answers. Policy choice for Gordon to relay is whether to continue normal delivery or defer confirmed human turns. No suppression implemented.

Validation passed with cargo fmt, Clippy all targets with warnings denied, 167 Rust library tests, 64 Python fixtures, TypeScript/Vite build, and three focused Playwright checks for native browser sends, busy delivery and Claude ACP using disposable fixtures. Local only.
