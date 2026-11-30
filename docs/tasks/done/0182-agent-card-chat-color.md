# Task 0182 · Agent card color in chat

Claimed 2026-11-30 by CC-dev. Apply a custom card color to the user's chat bubbles in native and ACP chats. Persist a default-on per-card opt-out and preserve existing theme behavior when off.

Implemented in the shared chat container and the revision-checked card API. Existing rows default on, omitted updates preserve the preference, and verified restart/mode handoffs carry it over. Theme colors still apply when unset or disabled. The tint affects only user messages, including pending native messages, and excludes ACP commands.

Validation on 2026-11-30: 108 Rust tests (including migration and restart preference transfer), strict Clippy, production web build, and four focused Playwright tests (native Codex and ACP Claude fixtures at desktop and phone widths). Tests used isolated tmux, not live agents. Not deployed.
