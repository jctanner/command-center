# Guarded file copies

CC relays one regular file from one configured host to another. A copy leaves the source intact. There is no extraction, overwrite, remote-to-remote login or agent input. The coordinator uses [cc-transfer](../../coordinator/.claude/skills/cc-transfer/SKILL.md) only for an explicit human request or scoped delegation. Each file requires a separate human confirmation and receipt. Review each copy under Command → Decisions. A bundle and its checksum are independent copies.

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

## Enroll a trusted browser

1. After the new code is deployed, open CC on its trusted HTTPS address or localhost. Use the browser profile and origin where you will approve copies. The origin includes the port. Do not enroll a shared browser or automation profile.
2. Open **Command → Decisions → File copy key → Create browser key**. The browser stores a non-exportable Ed25519 private key in IndexedDB. Copy the displayed public key directly from that browser. The coordinator must never select or supply it.
3. On the CC host, the operator sets `CC_TRANSFER_BROWSER_KEYS` to the space-separated raw public keys in standard Base64. Set `CC_TRANSFER_POLICY` to the absolute path to the private policy. No API can add a key. `GET /api/v1/transfers/browser-keys` lists public pins only. Example after an approved deployment, from the checkout:

```bash
export CC_TRANSFER_POLICY=/absolute/private/path/transfers.toml
export CC_TRANSFER_BROWSER_KEYS='PASTE_PUBLIC_KEY_HERE'
target/release/command-center --check-transfer-policy --config config.toml
# Only during an approved restart
./RESTART.sh --no-build
```

The offline check parses both settings and verifies the host pins without opening connections or touching receipts. The restart helper runs the same check before stopping a live service when these settings are present. On warm restart both settings are preserved unless explicitly overridden. Pass an empty string for a setting to remove it. Supply both again on cold start. For another browser supply the complete approved list. To revoke a lost key remove it and restart. Clearing site data loses that browser's private key.

4. Reopen **File copy key** and look for **Trusted browser**. Prepare the request after the restart. Under **Your decisions**, inspect the File copy entry including machine IDs, paths, bytes, SHA-256 and the exact private folders to create or None. **Confirm one copy** and **Decline** sign different actions. Closing the dialog does neither. A copy never goes through an ordinary decision answer, wake or agent chat.

Browser signing trusts the security of the enrolled origin, host and browser profile. It prevents an API-only coordinator from signing. It cannot prove presence against code execution inside that browser, same-origin script injection, privileged browser automation or control of the backend. Never give agents access to the enrolled browser. Use a passkey instead if per-operation hardware verification becomes necessary.

## Contract and recovery

See [OpenAPI](../openapi.json). Supply the matching Origin on POST. Times are Unix seconds.

1. Read current connection revisions from `GET /api/v1/hosts`. Keep a new UUID before calling `POST /api/v1/transfers/prepare`. Send `id`, `route`, `size`, lowercase `sha256`, and `source` and `destination` each containing `host`, `connection_revision` and the full file `path`. Use absolute paths or literal `~/` consistently with the root. No shell expansion. The service checks availability, identities, expected hash, existing ancestor and destination absence without writing a destination. The returned receipt lists missing directory components in `create`, in order below the nearest existing ancestor. Command lists the oldest 64 unexpired previews via `GET /api/v1/transfers/pending`. A preview expires after 15 minutes. Duplicate prepares conflict.
2. Only the human browser sends `POST /api/v1/transfers/{id}/start` with `action` (confirm or decline), `public_key` and `signature`. The backend verifies the pinned Ed25519 key against the exact preview. It commits a single claim or decline before payload IO. Losing the client cannot repeat the claim. A valid duplicate returns the receipt if already claimed.
3. Inspect `GET /api/v1/transfers/{id}` after confirmation or any lost response. Receipts contain request, state, created, expires and updated. They persist in the Board SQLite database with source identity and signer fingerprint (SHA-256 of the Base64 public key), without file bytes. Protect that state and the helper's private intent directory. A missing receipt is no permission to retry.

| State | Meaning |
|---|---|
| prepared / declined / expired | No copy started. Restart expires pending previews. |
| copying | Claimed. Wait and inspect by UUID. |
| verified | Published and acknowledged with matching size and SHA-256. |
| not_published | Failed before CC released the publication permit. |
| uncertain | Publication may have happened. Inspect destination independently, never replay. |

At most two operations run concurrently. Each locks both endpoint write guards in ID order (5 s acquisition). Preflight has a 90 s budget and copy has 300 s. The ceiling is 256 MiB per file. Both paths reject traversal, hidden components including .ssh and .secrets, symlinks and credential-like names. Source must be owned and single-linked. The destination root must exist. The nearest existing destination parent must be owned and not group/world writable. Only after confirmation may the service create up to 32 previewed private subfolders (0700). An unexpected intervening folder fails closed. A failed copy may leave newly created private directories in place. All directories are opened component by component without following links.

The source rechecks identity and hash while streaming. CC hashes 64 KiB chunks and requires clean source exit before authorizing publication. The destination rereads a private exclusive staging file, verifies SHA-256, then atomically links its open descriptor to the unused final name (0600). Failures after release are uncertain. Ordinary failures clean staging. Hard termination may leave a hidden private .cc-copy-* file for operator inspection. If SQLite finalization fails, copying remains unresolved. Restart recovery marks interrupted claims uncertain. Never restart over active copies.


### Signature format

Sign the UTF-8 bytes of the compact JSON array below, in order with no ASCII escaping of non-ASCII characters. The signature is standard Base64. Fields come from the preview receipt, with `r` its request, `a` the source and `b` the destination. The challenge is the SHA-256 of the server's persisted plan including a fresh nonce, version and directory identities. Neither a preview nor an ordinary decision answer supplies signing authority.

```text
["cc-file-copy-v1",action,challenge,expires,r.id,r.route,
 source_name,a.host,a.connection_revision,a.path,
 destination_name,b.host,b.connection_revision,b.path,
 r.size,r.sha256,create]
```
