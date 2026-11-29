# Task 0179 · ACP tmux socket isolation

Claimed 2026-11-29. ACP inventory and switch status must ignore inherited terminal context and honor the configured socket.

Completed 2026-11-29. ACP removes inherited TMUX and TMUX_PANE from tmux child commands while preserving explicit sockets. Twelve Python tests passed. A read-only check with synthetic stale context found the existing coordinator pane. No deployment or agent restart.
