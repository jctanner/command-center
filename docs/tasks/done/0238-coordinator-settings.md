# 0238 Coordinator settings
Claimed by CC-dev 2026-12-15. Surface shared wake controls in Settings and make current state explicit in Command.

Shared the Command wake controls with an inline Coordinator settings tab. Show pending count and last wake when off, paused or enabled. Web build and all 11 Command Playwright tests passed. Guarded restart verified four access paths and unchanged tmux processes. Read-only live browser verification found one coordinator requiring broker update, 17 workers, zero pending and no previous wake. No policy writes performed on live service.
