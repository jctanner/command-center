# 0325 Folder trust before conversation creation

Codex claimed 2026-12-21. Inspect CC-247 association and trust handling. Remove misleading history selection during trust and verify handoff to linked history. No trust decision on behalf of a user.

Live check matched the current local Codex process to the ticket launch. It had already advanced past startup. Read-only queue and detail returned Working and process-linked history with Send enabled. The original menu was absent from recent scrollback. No trust receipt was found for this launch, so the exact layout and route taken past startup remain unconfirmed.

Fixed the chooser and stale-selection bug by ignoring remembered history during trust, clearing the browser selection, and using the normal verified association when the menu clears. A partially recognized Folder access screen is terminal-only and grants no trust capability. No new native trust actions or changes to saved provider trust.

Validation included cargo build, npm --prefix web run build -- --outDir /tmp/cc325web, 11 test_folder_trust.py tests and 42 test_agent_history.py tests through unittest discovery. Fixture coverage only for native decisions.

Both simulated browser suites passed together (21 tests, CC_BINARY=../target/debug/command-center CC_WEB_DIR=/tmp/cc325web npm --prefix web test -- tests/folder-trust.spec.ts tests/codex-first-message.spec.ts). Initial release preflight found bug 0077. The old local mode switch predated the kernel boot and its original process was gone. Added both checks, preserving all receipts and blocking same-boot, ambiguous and remote cases. python -m unittest discover -s tests -p test_restart_helper.py passed 11 on disposable backends.

./RESTART.sh completed with four healthy paths and unchanged tmux processes. Read-only post-release queue and detail verified the requested ticket with linked history, working activity, no current trust prompt and chat enabled. No real startup reproduction or new trust-menu authorization.
