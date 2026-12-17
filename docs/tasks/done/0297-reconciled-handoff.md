# 0297 Reconciled offline handoff

CC-dev completed the second offline candidate for plan 0007. Replay the first frozen index with a private reviewed supplement. Separate timer status from last run, human stop conditions from ordinary tasks, standing rules from obligations and offers from requests. No live trial or session change.

Run `python3 tools/coordinator_handoff.py --replay PREVIOUS/index.json --followups PRIVATE_FILE`. Each item has a note, source and optional kind (task by default, gate, rule or context). A gate also requires owner and stop. Retain previous labels even for reclassified offers. Review the newly generated files together. See [validation and remaining checks](../../notes/2026-12-17-handoff-reconciliation.md).
