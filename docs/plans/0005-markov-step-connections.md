# 0005 • Proposed Markov step connections

Design for vokramd/markov, 2026-12-15. Related [CC plan](0004-markov-workflows.md). Nothing provisioned or implemented upstream. A workflow author chooses where one step runs. The Markov CLI, workflow state, scheduling and fan-out stay local. No remote Markov installation.

## Fit with existing code

Source inspected locally at 5187231. In pkg/parser/types.go:84 Step already has Params, Timeout and keyed iteration. Declare connection parameters in pkg/schema/schema.go:96–97 for the two executors only. Validate static choices during parsing and validate again on resolved values before any I/O. Keep one source of truth under params. No new step types or workflow-wide default.

- pkg/executor/shell_exec.go:17 currently launches bash -c. Preserve local behavior when connection is omitted or local.
- pkg/executor/script_exec.go:23 accepts an interpreter, content XOR path, scalar args, env and stdin. Keep the engine's trusted scripts directory injection (pkg/engine/engine.go:1047) and resolveScriptPath checks (script_exec.go:115 onward). Resolve and read the bounded script locally. A remote path must never replace these checks.
- Introduce a shared validated execution request and local/SSH runners below these executors. Keep pkg/executor/executor.go's Result and the limits from pkg/executor/limits.go:22 runCappedLive. Split explicit env validation from the local inherited environment. Never copy os.Environ across SSH.

## Proposed syntax

General remote execution is powerful. This example needs a trusted general execution account, **never the watcher key**.

```yaml
- name: inspect
  type: script_exec
  timeout: 60
  params:
    connection: ssh
    ssh:
      host: build.example.invalid
      user: reader
      port: 22
      identity_file: /etc/markov/keys/build
      known_hosts: /etc/markov/pins/build
      connect_timeout_seconds: 8
      command_timeout_seconds: 40
    chdir: /srv/reports
    interpreter: python3
    path: inspect.py
    args: [summary]
    env: {LANG: C}
    stdin: {format: short}
```

Watcher variant, using an operator-owned destination profile. The command is an operation name with a typed request in this mode. It cannot contain a shell program.

```yaml
- name: read_pr
  type: shell_exec
  params:
    connection: ssh
    ssh: {profile: pr-reader, mode: query}
    command: github.pr_snapshot.v1
    stdin: {target: "{{ pr.target }}"}
```

- Accept only local or ssh. Reject SSH settings with local. Require a pinned profile or explicit destination fields, never both. An operator can require profiles only. CC fixes profile and mode outside the manifest. No templated hosts, keys, transport options or jump commands from provider data. Validate resolved host/user literals, reject flags and control characters, port 1–65535 (default 22), absolute operator-approved key and pin paths. Use chdir for an absolute working directory, never interpret pwd as a password. No password login. Support chdir by setting the child directory, without shell expansion.
- Use a noninteractive client, no PTY, no agent/X11/port forwarding, no fallback identities, no inherited SSH config or proxy commands. Strict host key checking with the designated known_hosts as the sole trust source. Fail on missing or changed pins before sending any payload. For a jump route use an operator-managed, separately pinned jump identity and target pin, with the hop confined to the target SSH port. The restricted **destination** key never forwards anything.
- Apply bounded positive connect and command deadlines (proposed defaults 8 and 40 seconds, maxima 30 and 300). The engine context and step timeout always win. Enforce the child deadline on the destination too. Signal cancellation and close the channel on expiry. If the remote exit is unconfirmed, report uncertainty.

## Wire and failure contract

Use a constant versioned remote entry point. For general mode ship a reviewed tiny bootstrap with the client or require a compatible remote helper, with no automatic installation. A length-prefixed request on encrypted stdin separates control metadata, script or shell text, explicit env and payload bytes. Bound lengths before allocation (proposed 64 KiB metadata, 1 MiB script and 1 MiB stdin). Reject invalid keys, NULs, unsupported versions, trailing bytes and size overruns. Never splice values into the SSH command. No secret values in argv, YAML, traces, state or callback data. Resolve sensitive references after rendering via an operator-controlled source and pass via private stdin or destination-local env. Never enable live output for sensitive steps. A generic command can print secrets, so never grant it the watcher credentials.

General mode runs the requested shell text via bash reading a private script file, or executes the requested interpreter with a private temporary script and literal argument vector. Preserve script stdin separately using the current stdinText conversion, including structured JSON and EOF. Create a private directory and exclusive owner-only file, enforce cleanup on success, failure and timeout, and bound orphan retention after disconnect. Start with a minimal remote environment plus explicitly validated entries. No secrets in command text, interpreter flags or script arguments.

Frame stdout, stderr and the final exit status separately. Apply existing output caps at source and sink while streaming, including live_output progress. Limit protocol overhead and SSH diagnostics separately. Reject truncation, missing final frame, trailing frames or bad sequence. On a completed command return stdout, stderr, exit_code and the normal nonzero failure behavior. A framed command exit 255 differs from an SSH transport failure. Never invent an exit code from a missing ProcessState. Distinguish host-key, authentication, connect timeout, command timeout, output limit and connection lost. Loss after submission means outcome unknown. Fail the step, do not retry, reconnect and replay, substitute local execution or infer success from partial stdout. A typed provider error in a complete query response is a coverage gap, separate from transport failure.

## Restriction for CC

An unrestricted SSH key could execute anything the destination user can. Use a separate dedicated key with an authorized_keys constraint such as `restrict,command="/usr/local/libexec/markov-pr-reader"`. Prefer an isolated unprivileged account. The forced wrapper and its target mapping must be outside the account's write access. Accept only the fixed query protocol sentinel in SSH_ORIGINAL_COMMAND. Never evaluate it. Parse just the operation and approved target ID. Reject script bodies, arbitrary commands, paths, flags, env, host overrides, new targets and extra fields. Enforce this on the destination even when a client bypasses every Markov check.

Map each ID to an approved repository and PR. Use an absolute gh executable, fixed read operations, explicit read method, bounded pagination, no plugins, prompts or fallback credentials. Return only typed facts. Future glab operations require separate review. The current classic token includes admin:org and delete:packages and is unsuitable. jtanner must supply a new fine-grained read-only token limited to required repositories and reads on rhlaptop. Never return it to p15. A future CC-73 gateway may hold that token and broker the restricted SSH path instead. Neither option permits posting, commenting or merging.

## Reuse and acceptance

Twelve PRs here share one destination. Start with bounded concurrency of two and measure handshakes versus provider latency. If the jump dominates, reuse one authenticated connection with independent channels for that run only. For OpenSSH multiplexing use a private per-run directory, socket scoped to host, port, user, identity, pins, route and policy, no persistent master after exit. Never reuse across trust changes. Separate destinations rarely benefit. Master loss fails affected steps without replay.

Upstream tests should compare omitted and explicit local mode, both executors over a disposable loopback SSH server, script path escapes, JSON stdin and args, pinned host mismatch, unauthorized operation, forced-command rejection of general mode, environment and log leakage with sentinel values, output caps, nonzero and 255 exits, interruption before and after submission, remote timeout cleanup and fan-out isolation. CC shadow comparison requires separate human approval even after these tests pass.
