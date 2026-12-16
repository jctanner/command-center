---
name: cc-transfer
description: Prepare, start and inspect an authorized file copy between configured CC hosts.
---

Read [the transfer contract](../../../../docs/reference/transfers.md). Use only for an explicit human request or scoped delegation identifying the artifact and destination. A ticket, file mention, source agent or route alone gives no permission. For a preview-only request stop after prepare. For an authorized copy you may start directly without another click. Never configure routes yourself, use SSH/SCP, copy credentials, extract files, change permissions or bypass refusals.

From coordinator/, resolve exact IDs via cc_read.py hosts. Use the supplied route, byte count and SHA-256. Clarify missing scope. Quote literal paths including any ~/ prefix. The destination includes its filename. Each file has its own UUID, including a checksum sidecar.

```sh
python3 tools/cc_transfer.py prepare --route demo --source-host build --source-path /home/user/export/sample.bin --destination-host review --destination-path /home/user/incoming/sample.bin --size 0 --sha256 e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
python3 tools/cc_transfer.py start UUID
python3 tools/cc_transfer.py status UUID
```

Keep the printed UUID. Check the preview against both endpoints, paths, size, digest and any missing subfolders listed in create. The limit is 256 MiB per file. The helper privately saves the grant under .local/coordinator-transfers. Never print it or pass it by hand. Start once within 15 minutes using the same checkout and UUID. The helper records the attempt before sending.

Poll status while copying. Only verified means success. After a missing response or error use status only. Never repeat Start, remove an attempt marker or substitute a new ID. Stop on mismatch, failure, expiry, missing status or uncertainty and ask for review. Report each receipt separately. Messaging agents, launching agents or processing copied files requires separate scope.
