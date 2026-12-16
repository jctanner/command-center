# 0274 Guarded host transfers

2026-12-16. CC-dev. API and coordinator tooling for bounded write-once copies over existing transports, endpoint checks, checksums, durable UUID recovery. No live transfer or activation. Security choices via Gordon.

## CC-211 offline checkpoint

Decisions via Gordon on Dec 16: explicit directional pairs, initially only the designated bundle route. Human confirmation for every file. 256 MiB, private subfolders under existing roots. This supersedes the initial helper Start design. No deployment or live transfer.

- [x] Config and endpoint pins, optional exact filename/size/hash pins, bounded relay, private staging, no-replace publication, receipt recovery and restart guard. [Contract](../../reference/transfers.md).
- [x] Coordinator prepare/status only. No approval issued. Simulated approvals in disposable databases only.
- [x] Private metadata preview for two files (7,256,671 bytes total), inactive private policy, no machine contact. Sent Command vs Files and mobile mockups to Gordon. Show folders to create, including explicit “none”.
- [ ] Await UI placement and human verification decisions. Implement human confirmation, decline, approval expiry and browser tests. Keep one click per file. Activation and first live confirmations remain separate.

Verification: cargo fmt --all --check, cargo build --offline --bin command-center, cargo clippy --offline --all-targets -- -D warnings, cargo test --offline --lib (159 passed). Python unittest discover -s tests -p with test_transfers.py (6), test_openapi.py (6), test_restart_helper.py (10) passed. Synthetic SSH to two disposable loopback servers (7,256,567 bytes), local 256 MiB boundary, refusal cases, changes after preview, interrupted relay, invalid hash, concurrent destination, policy, permissions, grant absence, duplicate and restart tests. No real jump route or production access tested.
