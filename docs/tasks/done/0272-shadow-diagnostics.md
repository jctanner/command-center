# 0272 CC-204 failure diagnostics

Investigate the generic fast failure from 0271 using synthetic loopback only. Preserve final callback, step and CLI status separately, allowlisted stderr tail and observed GraphQL costs. Verify a nonempty agent before consuming a shadow slot. No retries or provider access.

**Findings.** The shadow inherited a different SSH agent from CC. Local checks found that agent empty and CC's loaded. The original line-count check counted the no-identities message as a key. The old build reproduced the same generic failure in 0.970 seconds with an empty synthetic agent. The CLI could exit before the first 250 ms poll and skip the final read on a nonzero exit. The missing callback prevents definitive attribution of the original SSH failure.

**Fix.** Check agent exit status before claiming. Drain the last JSONL record even after a failed exit. Distinguish step from CLI status, map bounded stderr tails to fixed diagnostic classes and keep only observed costs. The SSH fixture verifies lost identity during preflight, remote exit 23 versus CLI exit 1, redaction, incorrect host key and an empty agent before claim.

**Evidence.** cargo fmt --all --check, cargo clippy --offline --all-targets -- -D warnings, cargo build --offline --bins --examples and cargo test --offline --lib (157 passed). Python unittest discovery passed for test_pr_watch*.py (4), test_markov_shadow.py (1 isolated two-hop fixture), test_openapi.py (6). No live reads during diagnostics. A second comparison needs new approval and the correct operator-supplied agent socket.
