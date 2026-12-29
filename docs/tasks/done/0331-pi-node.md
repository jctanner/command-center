# 0331 CC-253 Managed pi Node

Codex claimed 2026-12-21. Build a reviewed one-shot Markov workflow for rhtailvm, offline fixtures, verification and run instructions. No live target access or registration. Remote write requires explicit jtanner approval.

Completed offline. [Workflow and runbook](../../../workflows/pi-node/README.md) cover explicit approval, local preparation from CC settings, review, private run receipts and recovery. The pinned Markov SSH bootstrap strips HOME and temporarily writes the transported script and stdin in system temp. The installer uses the login record as fallback and confines all staging to pi-node under an existing ~/.local/share. Only the verified Node executable is needed. Step budgets total 295 seconds. Keep this a one-shot pending broader CC-252 requirements.

Validation on 2026-12-21

- `MARKOV_BIN="$PWD/.local/0270/markov" python3 -m unittest discover -s workflows/pi-node -v` passed all 11 offline tests including checksum failure, unsafe archives, lower bound and newer major, interruption recovery, deadline, clean pi verification and synthetic bundle validation.
- `.local/0270/markov validate workflows/pi-node/watch.yaml` passed. Local prepare.py with CC settings produced three host substitutions, byte-identical script and valid YAML per the same CLI.
- Piped a synthetic MKV1 request through the pinned local ssh_bootstrap.py with a stub login record, temporary fake Node and disabled urlopen. Observed unchanged v22.19.0 and exit frame 0 without HOME.

No Markov run, live SSH, release download, remote write or job registration. Real SSH, Node compatibility and managed pi output remain unverified until jtanner approves the separate live operation.
