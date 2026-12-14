# Focused decisions

After a confirmed answer, advance only if the same card is still focused. Keep the dialog open, focus the next question, and wrap to earlier open cards. Existing drafts remain separate. Snooze and Discuss retain their own flows.

Passed npm --prefix web run build -- --outDir dist-next, git diff --check and CC_WEB_DIR=dist-next npm --prefix web test -- tests/command.spec.ts (6 tests). The new test used an isolated backend with three decisions, started in the middle, simulated a rejected save, verified focus and draft restoration across desktop and phone sizes, and checked that the dialog closed only at the end.
