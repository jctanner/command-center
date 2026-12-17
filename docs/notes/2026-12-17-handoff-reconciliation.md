# Offline rehearsal round two

Replayed the original cutoff with the outgoing coordinator's corrections. Timer status comes from schedule configuration and the last run is labeled separately. Reviewed constraints appear inline. Ticket titles remain in the inventory to leave space for rules. The index records the previous snapshot digest. Neither review carries forward.

Seven tests passed with `python3 -m unittest discover -s tests -p test_coordinator_handoff.py`. Ruff lint and format checks passed for both Python files. The candidate reproduced byte for byte from its index, stayed below the 8,000-byte budget, and had matching urgent references and owner-only directory and files.

`python3 tools/coordinator_handoff.py --check NEW/review.json` returned 2 as expected. Outgoing and successor reviews remain incomplete, historical receipt evidence requires reconciliation and live state is unverified. Identical inventories cannot establish that all human commitments have been understood. Return to the outgoing coordinator for another independent review. Any live trial requires a separate human decision.
