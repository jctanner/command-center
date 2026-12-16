# 0274 Guarded host transfers

2026-12-16. CC-dev. API and coordinator tooling for bounded write-once copies over existing transports, endpoint checks, checksums, durable UUID recovery. No live transfer or activation. Security choices via Gordon.

## CC-211 offline checkpoint

Decisions via Gordon on Dec 16: explicit directional pairs, initially only the designated bundle route. Human confirmation for every file. 256 MiB, private subfolders under existing roots. This supersedes the initial helper Start design. No deployment or live transfer.

- [x] Config and endpoint pins, optional exact filename/size/hash pins, bounded relay, private staging, no-replace publication, receipt recovery and restart guard. [Contract](../../reference/transfers.md).
- [x] Coordinator prepare/status only. No approval issued. Simulated approvals in disposable databases only.
- [x] Private metadata preview for two files (7,256,671 bytes total), inactive private policy, no machine contact. Sent Command vs Files and mobile mockups to Gordon. Show folders to create, including explicit “none”.
- [x] Command Decisions plus signed trusted-browser confirmation. Deployment and live copies remain pending separate human approval.

Verification: cargo fmt --all --check, cargo build --offline --bin command-center, cargo clippy --offline --all-targets -- -D warnings, cargo test --offline --lib (159 passed). Python unittest discover -s tests -p with test_transfers.py (6), test_openapi.py (6), test_restart_helper.py (10) passed. Synthetic SSH to two disposable loopback servers (7,256,567 bytes), local 256 MiB boundary, refusal cases, changes after preview, interrupted relay, invalid hash, concurrent destination, policy, permissions, grant absence, duplicate and restart tests. No real jump route or production access tested.

## Signed browser review

The human chose Command Decisions and a browser key. Replaced synthetic DB approvals with Ed25519 verification. The operator pins public keys outside the API. Every confirmation or decline covers a unique server snapshot and all visible copy details. Expired, changed, untrusted and already claimed operations cannot start another copy. See [enrollment and recovery](../../reference/transfers.md).

Final offline verification on Dec 16:

- cargo fmt --all --check, cargo build --offline --bin command-center and cargo clippy --offline --all-targets -- -D warnings passed. cargo test --offline --lib passed 159 tests. The offline --check-transfer-policy command validated the private CC-210 route with zero keys.
- Python unittest discovery for test_transfers.py (7), test_openapi.py (6) and test_restart_helper.py (10) passed. Includes real signatures, tampering, decline, replay, local and SSH fixtures.
- Isolated npm --prefix web run build and Playwright tests/command.spec.ts and tests/transfer.spec.ts passed (24) after separating the ordinary brief selector. Chromium enrolled a disposable non-exportable key, confirmed one synthetic copy at 1920px, then declined a separate request at 390px. An untrusted scripted click sent nothing. Test screenshots are private in .local/0274.
- No production deploy, pin, activation, transfer or push. A later authorized rollout must deploy the disabled UI first, then pin the human's browser public key during an approved restart. Prepare both files afresh and require two human clicks.
