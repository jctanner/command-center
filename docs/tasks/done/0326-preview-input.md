# 0326 CC-247 queued input

Codex claimed 2026-12-21. Diagnose the Ready-but-blocked receipt, guard preview focus, remove false positives from response prose and verify the original receipt without replay.

The original durable message remained queued with no paste baseline. Read-only checks verified the same process, conversation, Ready event, and focus in a Codex file viewer. A broad extension-menu pattern also matched navigation prose in a completed reply. The file preview now independently blocks native input, including last-moment validation before paste. The outbox explains how to close it. Only the observed navigation phrase above a complete empty bordered Codex editor is exempted from the generic match. Other providers, picker instructions and unknown layouts retain the guard.

Validation: local read-only observation recognized the actual preview as blocked. Python unittest discovery passed test_busy_agent_input.py (9), test_agent_history.py (42), test_agent_mode.py (23), test_folder_trust.py (11). cargo fmt --check, cargo test outbox (12), cargo clippy --all-targets and git diff --check passed. No remote SSH check. No force-submit, retry or duplicate receipt.

./RESTART.sh passed all four health checks with unchanged tmux processes. The original receipt now reports the file preview blocker. Delivery verification is blocked pending the human closing the preview or specifically authorizing a single close key. Check the existing receipt after the editor regains focus. Do not resend.

The human subsequently requested a restart. Guarded CC restart completed once and read-only status and queue checks verified a different process, the exact original conversation, Ready and Send enabled with no preview. The previous receipt is correctly blocked, never pasted or migrated. No further delivery check applies to that old intent. Private restart metadata retained locally.
