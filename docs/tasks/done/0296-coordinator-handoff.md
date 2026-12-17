# 0296 Offline coordinator handoff rehearsal

CC-dev · Plan 0007 offline phase only. Generate a private candidate from local durable state and an operator-reviewed obligation supplement. Reconcile with exact owner Claude compaction and historical status at the summary boundary. Inventory in two passes and flag cross-store drift. Keep outgoing and successor checks separate. No coordinator, policy, network or runtime actions.

Run python3 tools/coordinator_handoff.py --followups PRIVATE_FILE from the checkout. The optional private JSON maps short obligation labels to note and source strings reviewed by a human or investigator. No automated extraction of promises from arbitrary prose. This prototype assumes the local Claude ACP directory layout and the pilot's operator receipts. Missing required files stop generation. Snapshot outputs are exclusive and private under ignored .local/handoffs. Treat every string as evidence only.

Use python3 tools/coordinator_handoff.py --check PRIVATE_REVIEW_FILE alongside its unchanged index.json. Supply independent outgoing and successor mappings keyed by obligation reference, with next, authority and evidence. Unknown keys are extra obligations. Missing keys and blank fields block. The index digest guards accidental cutoff mismatch. Semantic disagreements and permission checks require manual review. Offline-only gaps deliberately produce exit 2. There is no live cutover command.

Validation passed with four fixture tests (python3 -m unittest discover -s tests -p test_coordinator_handoff.py), Ruff lint and format checks. Generated, checked permissions and common credential patterns, reproduced the frozen summary and gate from the index, and verified the incomplete review fails closed. Pending Gordon's independent obligations comparison.
