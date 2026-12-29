# 0338 Claude survey dismissal

CC-dev, Dec 29. Disable coordinator startup surveys and expose only guarded dismissal of the native Claude feedback prompt. Validate with isolated fixtures, leaving the live pane untouched.

START.sh disables surveys only for its Claude process. A separate survey field reuses single-use approval grants and durable prompt claims without marking the agent as waiting for approval. Only the advertised dismiss shortcut is supported.

Read-only matching succeeded on the live coordinator (cursor at column 2 with a dim suggestion). No input or restart. Offline validation passed for 6 Rust queue tests, 42 agent history tests, 2 startup and 2 survey tests, cargo fmt, Clippy with warnings denied, JSON parsing, shell syntax and web build. Two Playwright tests passed against temporary tmux fixtures, including phone dismissal, rejection of ratings and duplicate actions, exact single byte and ordinary approvals. Deployment pending.
