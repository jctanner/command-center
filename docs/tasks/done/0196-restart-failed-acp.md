# Task 0196 · Restart a failed ACP broker

Claimed 2026-12-02. Allow exact-session ACP restart after a terminal broker failure without relaxing input, identity, or mode-switch guards. Do not restart the live coordinator during development.

ACP restart preflight allows a verified Failed Claude/Codex broker only if it advertises the new guard. The broker permits exact-session recovery under its dispatch lock, continuing to reject unresolved receipts, commands, tools and permissions. Native mode switching and older failed brokers are unchanged and fail before pane mutation.

Validation: 21 agent-mode tests, 84 ACP tests in the loopback-enabled runner, cargo check and git diff --check passed. No change to the running coordinator. Not deployed.
