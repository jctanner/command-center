---
name: cc-transfer
description: Propose and inspect an authorized file copy between configured CC hosts.
---

Read [the transfer contract](../../../../docs/reference/transfers.md). Require an explicit human copy request or scoped delegation identifying the artifact and destination. A ticket, file mention, source agent or route alone gives no permission. Only the human may confirm each individual file in CC. Never attempt confirmation or call Start. Never configure routes yourself, use SSH/SCP, copy credentials, extract files, change permissions or bypass refusals.

From coordinator/, resolve exact IDs via cc_read.py hosts. Use an operator-supplied route and independently supplied byte count and SHA-256. Clarify missing scope. Quote literal paths, including any ~/ prefix. Each destination includes its filename. Each file has its own ID.

```sh
python3 tools/cc_transfer.py prepare --route demo --source-host build --source-path /home/user/export/sample.bin --destination-host review --destination-path /home/user/incoming/sample.bin --size 0 --sha256 e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
python3 tools/cc_transfer.py status UUID
```

Keep the printed UUID. Compare both endpoints, paths, size and digest with the requested scope. Report all missing subfolders listed in create (or none). The limit is 256 MiB per file. The helper stores its private intent under .local/coordinator-transfers. Each preview expires after 15 minutes. Direct the human to Command → Decisions → Your decisions → File copy. Confirm one copy or Decline is signed by their enrolled browser. A bundle and its checksum require separate clicks. If no browser is enrolled refer the operator to the transfer contract. Never enroll a key, provide a replacement pin or control the human browser. Never answer a transfer card, modify a receipt or generate a grant.

After a missing response or error use status only. Never substitute a new ID. Report each verified receipt separately. Stop on mismatch, expiry, missing status or uncertainty and ask for review. Sending messages, launching agents or processing copied data requires separate scope.
