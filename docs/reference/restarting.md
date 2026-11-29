# Restarting Command Center

From this checkout, run:

```sh
./RESTART.sh
```

The Linux helper builds the locked Rust release and frontend before stopping a running backend. After reboot it starts the service using the saved arguments in ignored, owner-only `.local/restart.json`. It runs detached from your terminal and logs to `.local/backend.log`. It does not pull Git changes, update packages, launch agents, or recreate tmux sessions lost in a reboot.

## Initial setup and SSH

While CC is running, capture its exact launch arguments once:

```sh
./RESTART.sh --remember
```

This does not build or restart anything. Normal restarts also save the current arguments. Listener flags, config path, frontend directory and public origin are preserved rather than guessed. Runtime settings stay private and are not committed.

A running backend's environment is retained in memory for its replacement, except a caller `SSH_AUTH_SOCK` takes precedence only if `ssh-add -l` reports loaded identities. An empty or unreachable caller agent cannot replace a working backend agent. After reboot, the environment comes from the calling shell: activate/unlock your usual SSH agent first (`ssh-add -l` checks available identities). The helper does not start an agent, collect a passphrase, persist environment secrets or forward an agent remotely. If either environment specifies a socket but neither agent has loaded identities, the helper stops before changing the running backend. With no configured socket, key-file-based startup still works. `--remember` and `--dry-run` do not need a working agent. Custom environment variables needed by your deployment must also be set in the shell after reboot.

For a fresh install without saved arguments, pass explicit backend arguments:

```sh
./RESTART.sh -- --config config.toml --listen 127.0.0.1:8080
```

Keep your existing LAN/tailnet/public-origin flags when specifying a fresh configuration. The backend continues to validate listeners and origins normally. The helper requires the configured file to exist; it does not overwrite configuration or broaden network access.

## Options and behavior

- `--dry-run`: describe the selected access paths without building, saving arguments or stopping CC.
- `--remember`: save the running backend's arguments only.
- `--no-build`: restart/start using the existing release binary and frontend. Use this after a reboot when the checkout is already built.
- `--help`: show usage. Call the script from any directory using its absolute path if needed.

The helper serializes its own operations with a lock, identifies only this checkout's owned release backend using `/proc`, snapshots local default-server tmux pane/PID identities, and checks for submitting outbox entries, copying attachments, active native question/trust decisions, unresolved checking-mode switches/restarts and rendering whiteboards. An unresolved local mode switch does not block restart if successful tmux inventory confirms its pane ID is gone from every session. The receipt is preserved. Remote receipts, surviving panes and failed inventory checks still block. These are a preflight check, not a global maintenance lock: avoid starting new mutations while restarting. Stop rather than retry when an uncertain operation needs inspection.

It backs up the previous binary, config/JSON metadata, frontend and ticket SQLite database under `.local/backups/restart-*`. It sends SIGTERM through a process identity-checked pidfd, waits for graceful exit, copies staged assets additively and replaces the index atomically. No SIGKILL, tmux input or agent restart is used. An external supervisor restarting CC during the handoff causes refusal; do not use this helper alongside a service manager that owns the same backend.

After startup it checks every configured access path (loopback plus optional LAN, tailnet and public HTTPS origin), health, index and referenced entry assets, and compares local tmux pane/PIDs. Remote panes and alternate tmux sockets are not independently inventoried. Verification is recorded privately in `.local/restart-result.json`. A temporarily unavailable interface or proxy can fail verification even if the backend started successfully.

## Recovery

A failed build leaves the old backend running. Failure after shutdown/startup is reported with no automatic retry or rollback; inspect `.local/backend.log` and the saved backup before trying again. The new backend may already be running after a health/access-path failure. Run `--dry-run` to see whether the helper observes it.

For binary rollback, restore the backup's `command-center` to `target/release/command-center` only after inspecting the running state, restore the matching frontend if needed, then use `--no-build`. Never restore an old database blindly: later ticket/message state may contain newer work or uncertain delivery receipts. Retain backups according to your storage policy; the helper does not delete them automatically.
