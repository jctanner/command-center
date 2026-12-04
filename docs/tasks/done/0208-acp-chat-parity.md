# Task 0208 · ACP chat parity

Claimed 2026-12-04 by CC-dev. Add reliable timestamps, composer recall, and preserved outgoing whitespace to ACP chat.

ACP now renders user messages as literal text, recalls up to 50 current-conversation prompts at the composer line boundaries, and shows broker-observed timestamps. Older outbound receipts provide a fallback and historical replay without evidence remains undated. The fixture echoes a literal multiline ACP prompt and the browser verifies payload, displayed whitespace, timestamps and draft restoration.

Verified 51 broker tests, 116 Rust library tests, strict Clippy, frontend build and two Claude ACP browser cases in isolated tmux. Not committed or deployed. Existing brokers need an explicit update for future assistant timestamps.
