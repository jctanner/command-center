# 0324 First messages for native Codex and Claude

Codex claimed 2026-12-21. Verify live identity before history, preserve guarded delivery and follow the exact first transcript. Test both providers.

The local Claude coordinator had a verified idle registry UUID without JSONL. The manual Codex TUI had a direct managed app-server child with the writer lock. Added peer and ownership checks, a shared pre-history grant and receipt path with legacy Codex deserialization, and provider-neutral conversation selection. No automatic first prompt.

Validation on 2026-12-21
- Read-only local observation matched the daemon writer to the runtime thread independently of registration and verified the coordinator as process_pending with first input available.
- python -m unittest discover -s tests -p 'test_agent_history.py' passed 42 including shared-peer rejection, ambiguous writers, stale Claude identity and literal hint drafts.
- cargo fmt --check, cargo build, cargo test outbox (12), cargo clippy --all-targets and git diff --check passed.
- npm --prefix web run build -- --outDir /tmp/cc324web passed. CC_WEB_DIR=/tmp/cc324web npm --prefix web test -- tests/codex-first-message.spec.ts passed 8 after trimming blank rows below the Claude editor. Isolated local tmux/Chromium desktop and compact fixtures confirmed Seen, draft blocking, old-history isolation and terminal-first handoff for both providers.
- No live agent input, remote SSH test or new provider launch. Actual manual Codex pre-prompt UI was unavailable after registration. Unrecognized editor layouts fail closed.

./RESTART.sh completed a warm local release. All four paths healthy, tmux processes unchanged, previously orphaned mode-switch receipt preserved. Read-only loopback queue and conversation GETs confirmed Claude process_pending Ready and Codex process Working, both send-enabled.
