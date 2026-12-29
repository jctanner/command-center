# 0327 Resumed Codex placeholder

Codex claimed 2026-12-21. Reopen 0078 for the dimmed placeholder after resume. Verify the original queued intent with no new send.

The live agent had resumed with a dimmed placeholder and an editor cursor at column two. The previous exception only covered a bare empty prompt. Added a bounded style and cursor check for a possible false dialog, retaining the preview guard, explicit picker controls, fresh validation and single delivery. The read-only local observer confirmed that the same process-linked conversation was Ready with the corrected input check.

Python unittest discovery passed test_busy_agent_input.py (10), test_agent_history.py (42), test_agent_mode.py (23) and test_folder_trust.py (11). Coverage includes a literal draft identical to the hint, editor focus changes and real dialog controls. No SSH changes or remote validation.

cargo test outbox passed 12. ./RESTART.sh verified four paths and unchanged tmux processes. The original new receipt progressed from queued to submitted to Seen. Verified exact native user input at the stored post-baseline offset in the same transcript and observed Working. No new intent, force-submit or agent restart.
