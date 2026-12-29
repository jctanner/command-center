# 0330 Wake recovery after coordinator replacement

Codex claimed 2026-12-21. Explain stale wake ownership where Resume appears and guide explicit pending review and coordinator selection. Preserve exact backend checks and all live settings.

Read-only inspection confirmed a supported replacement ACP coordinator with a different key, process and conversation, and one pending decision. The backend correctly rejects Resume for this target. The shared panel now checks target eligibility, surfaces the inbox or selection step first, and refreshes the panel on a resume conflict. No automatic target selection, dismissal or wake delivery.

npm --prefix web run build -- --outDir /tmp/cc330web passed. CC_BINARY=../target/release/command-center CC_WEB_DIR=/tmp/cc330web npm --prefix web test -- tests/command.spec.ts -g 'wake|watch all|worker mute' passed 6 checks, including both stale target paths. ./RESTART.sh verified four healthy paths and unchanged tmux processes. Fresh GETs confirmed unchanged paused policy revision and pending count.
