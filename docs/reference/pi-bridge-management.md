# Manage the native pi bridge

In **Settings → Machines**, select a saved machine and click **Check pi bridge**. CC checks the machine account's default pi home, `~/.pi/agent`. It shows the exact destination and whether the installed bytes are missing, match the bundled extension, or differ. A different file might be a custom copy. Review before replacing it.

**Install bridge** or **Update bridge** writes only CC's bundled passive extension into the displayed default home via the existing machine transport. Custom `PI_CODING_AGENT_DIR` homes still need manual setup. No process is started, stopped or reloaded. New native pi processes pick up the extension normally. For an existing pane, manually enter `/reload` while idle, then verify its `pi_bridge` evidence and process-linked history in Agents. A current file on disk does not prove a running process loaded it.

All routes are under `/api/v1`:

- `GET /hosts/{host}/pi-bridge` returns `state` (missing, outdated or current), `pi_home`, `destination`, `installed_hash` (null if missing), `bundle_hash`, and `connection_revision`.
- `POST /hosts/{host}/pi-bridge` accepts a new `id` UUID, the reviewed connection revision, exact destination, `expected_hash` (the installed hash or null), and bundle hash. Clients cannot supply source bytes or an alternate location.
- `GET /hosts/{host}/pi-bridge/installs/{id}` reads the original receipt. An `attempted` or `uncertain` phase is not proof of no write. Inspect that receipt and the disk status. Never automatically retry. `verified` means the on-host checksum matched.

CC persists the receipt before transport IO. The helper rejects unsafe or symlinked path components, creates missing directories owner-only, checks the reviewed old SHA-256, and publishes a private file atomically. It checks the resulting digest. The coordinator uses `cc-pi-bridge`; ordinary launch/inventory operations do not authorize installation.
