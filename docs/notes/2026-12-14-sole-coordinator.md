# Sole coordinator selection

A saved process key could outlive its coordinator. Command now replaces a stale preference on discovery of exactly one eligible process. Ambiguous replacements still require selection. A same-pane process replacement resets native detail and read state and blurs the composer. Drafts remain process-specific.

Local checks passed with npm --prefix web run build -- --outDir dist-next, git diff --check and CC_WEB_DIR=dist-next npm --prefix web test -- tests/command.spec.ts tests/keyboard-shortcuts.spec.ts (7 passed). Covered ambiguous replacement, delayed discovery, restart, ACP fallback, remembered selection and no additional send. No live changes.
