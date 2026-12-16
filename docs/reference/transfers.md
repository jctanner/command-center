# Guarded file copies

CC relays one regular file from one configured host to another. A copy leaves the source intact. There is no extraction, overwrite, remote-to-remote login or agent input. The coordinator uses [cc-transfer](../../coordinator/.claude/skills/cc-transfer/SKILL.md) only for an explicit human request or scoped delegation. Each file requires a separate human confirmation and receipt. At this offline checkpoint only Prepare and Status are usable. Confirmation is not yet implemented. Every ordinary Start is denied. A bundle and its checksum are independent copies.

## Operator policy

Disabled by default. Persistent state is required. Set `CC_TRANSFER_POLICY` to an absolute path to a private, operator-owned TOML file (0600, at most 64 KiB, no symlink) at startup. Use trusted directories outside transfer roots. The restart helper preserves the running setting, accepts an explicit override, and clears it on an explicitly empty override. Supply it again for a cold start. Invalid configuration fails startup. No HTTP operation can enable a route.

Example with dummy endpoint hashes and an empty fixture file:

```toml
[routes.demo.source]
host = "build"
root = "/home/user/export"
endpoint = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

[routes.demo.destination]
host = "review"
root = "/home/user/incoming"
endpoint = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

[routes.demo.files."sample.bin"]
size = 0
sha256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
```

A nonempty files map restricts the route to the exact basenames directly under both roots and pins their byte counts and SHA-256. An absent or empty map allows eligible paths and renames within the pair. Prefer exact pins. Never include credentials, service state, executable search paths, startup or configuration directories. File names alone cannot detect disguised secrets or archive contents. Treat the machine accounts, SSH configuration and policy as trusted. Like other CC actions, the existing CC access boundary applies. The coordinator may request a preview and check status only. A prepared receipt confers no ability to execute.

For each endpoint use the host ID and the lowercase SHA-256 of the compact UTF-8 JSON array used by `attention::scope`. To compute it offline from the corresponding configured host table `h` in Python:

```python
import hashlib, json
fields = [h["id"], h.get("ssh"), h.get("socket"), h.get("ssh_config")]
if h.get("ssh_jump") is not None:
    fields.append(h["ssh_jump"])
print(hashlib.sha256(json.dumps(fields, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest())
```

This binds CC's endpoint settings, including the SSH config path. It cannot pin changes inside external SSH configuration. Keep host-key verification in force. Use Linux with Python 3, /proc and a destination filesystem supporting hard links and directory fsync.

## Contract and recovery

See [OpenAPI](../openapi.json). Supply the matching Origin on POST. Times are Unix seconds.

1. Read current connection revisions from `GET /api/v1/hosts`. Keep a new UUID before calling `POST /api/v1/transfers/prepare`. Send `id`, `route`, `size`, lowercase `sha256`, and `source` and `destination` each containing `host`, `connection_revision` and the full file `path`. Use absolute paths or literal `~/` consistently with the root. No shell expansion. The service checks availability, identities, expected hash, existing ancestor and destination absence without writing a destination. The returned receipt lists missing directory components in `create`, in order below the nearest existing ancestor. A preview expires after 15 minutes. Duplicate prepares conflict.
2. Only a human may confirm in CC. The reserved `POST /api/v1/transfers/{id}/start` path requires separate authority. Production grants cannot be obtained at this checkpoint. Isolated tests supply synthetic approval to exercise the subsequent claim and publication. A single claim is committed before payload IO and continues after client disconnect. A matching duplicate cannot dispatch again.
3. Inspect `GET /api/v1/transfers/{id}` after confirmation or any lost response. Receipts contain request, state, created, expires and updated. They persist in the Board SQLite database with source identity and grant digest, without file bytes. Protect that state and the helper's private intent directory. A missing receipt is no permission to retry.

| State | Meaning |
|---|---|
| prepared / expired | No copy started. Restart invalidates unspent grants. |
| copying | Claimed. Wait and inspect by UUID. |
| verified | Published and acknowledged with matching size and SHA-256. |
| not_published | Failed before CC released the publication permit. |
| uncertain | Publication may have happened. Inspect destination independently, never replay. |

At most two operations run concurrently. Each locks both endpoint write guards in ID order (5 s acquisition). Preflight has a 90 s budget and copy has 300 s. The ceiling is 256 MiB per file. Both paths reject traversal, hidden components including .ssh and .secrets, symlinks and credential-like names. Source must be owned and single-linked. The destination root must exist. The nearest existing destination parent must be owned and not group/world writable. Only after confirmation may the service create up to 32 previewed private subfolders (0700). An unexpected intervening folder fails closed. A failed copy may leave newly created private directories in place. All directories are opened component by component without following links.

The source rechecks identity and hash while streaming. CC hashes 64 KiB chunks and requires clean source exit before authorizing publication. The destination rereads a private exclusive staging file, verifies SHA-256, then atomically links its open descriptor to the unused final name (0600). Failures after release are uncertain. Ordinary failures clean staging. Hard termination may leave a hidden private .cc-copy-* file for operator inspection. If SQLite finalization fails, copying remains unresolved. Restart recovery marks interrupted claims uncertain. Never restart over active copies.
