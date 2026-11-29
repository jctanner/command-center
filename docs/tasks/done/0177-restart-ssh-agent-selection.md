# Task 0177 · Preserve SSH agent on restart

Claimed 2026-11-29 by CC-dev. Only adopt a caller agent that reports loaded identities. Verify a warm restart preserves the inherited agent when the caller agent is empty.

Completed 2026-11-29. A bounded, quiet ssh-add identity check gates caller socket selection. Warm restart falls back to a usable inherited agent. Both unusable abort before restart. Metadata-only modes skip the check. Seven isolated restart tests passed, including loaded caller, empty caller and invalid-agent refusal. No live restart.
