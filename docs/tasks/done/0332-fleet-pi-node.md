# 0332 CC-253 Fleet pi Node

Claimed 2026-12-21 by Codex. Extend the reviewed workflow across configured machines. Offline only.

Supersedes the single-host scope of task 0331. [Runbook](../../../workflows/pi-node/README.md) covers explicit --all and --machine selection, inventory and source rechecks, one attempt per private bundle and independent receipts. The local machine uses Markov local steps. Remote SSH lookup carries CC config and jump via the existing shadow.rs pattern. Missing managed pi fails before writes. Exact 1.11.0 verification applies across machines.

MARKOV_BIN="$PWD/.local/0270/markov" python3 -Werror -m unittest discover -s workflows/pi-node -v passed 17 tests, including a real local Markov run with a temporary fixture home, ssh -G with synthetic addresses and /dev/null configuration, scope and bundle drift, isolated failures and replay protection. prepare.py and fleet.py --all validation against CC settings passed all seven workflows (one local, five direct, one jump). No live target execution, SSH connection or download. Availability, managed pi versions, real routing and runtime compatibility remain unverified pending separate approval.
