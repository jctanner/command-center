# 0005 • Markov SSH executors — implementation brief

Final handoff • 2026-12-15 • vokramd/markov • [CC plan 0004](0004-markov-workflows.md)

## Handoff and scope

**Decided by jtanner.** Add two new step types, `ssh_shell_exec` and `ssh_script_exec`. Leave `shell_exec` and `script_exec` local and unchanged. Use the same SSH identity, agent and known_hosts as CC. No dedicated restricted key, remote Markov installation or resident helper. Only ssh_script_exec uses a bundled bootstrap with existing Python 3. ssh_shell_exec runs a remote command directly.

**Specification settled.** Gordon launches a separate implementation agent on p15. That agent implements both steps and opens a reviewable PR in vokramd/markov. CC-dev owns this brief and later CC integration. Only disposable local test connections are in scope. Leave live destination testing, provider reads, provisioning, merge and deployment for separate approval.

**For the implementation agent.** Check the current base SHA, upstream AGENTS.md, contribution and ledger rules. Use a clean worktree and topic branch. Preserve unrelated edits. Ship both executors, schema, validation, docs, examples and offline fixtures together. No CC-specific code, scheduler, secret store, provider logic, automatic installation, retry policy or persistent connection pool. Report the PR URL, base, implemented kwargs, tests and any skips to Gordon.

## Final step schemas

Put host directly under each step's params alongside command or interpreter. No destination object, inventory, profile lookup or connection switch. The examples use synthetic hosts. Ordinary engine fields including timeout, register, when and keyed fan-out retain their existing meanings.

```yaml
- name: inspect
  type: ssh_shell_exec
  timeout: 60
  params:
    host: build.example.invalid
    user: reader
    port: 22
    command: printf
    args: ["%s", "two words"]
    chdir: /srv/reports
    connect_timeout_seconds: 8
    command_timeout_seconds: 40
    live_output: false
  register: summary

- name: summarize
  type: ssh_script_exec
  timeout: 60
  params:
    host: build.example.invalid
    user: reader
    port: 22
    interpreter: python3
    path: summarize.py
    args: [summary]
    env: {LANG: C}
    stdin: {format: short}
  register: details
```

### Allowed kwargs

Reject unknown keys. Validate before dispatch and again after template resolution. No arbitrary kwargs passed through to the SSH client.

| params key | Contract |
|---|---|
| host | Required string. A single literal hostname, configured alias or IP address. Reject empty values, options, embedded user or port, URLs, whitespace, control characters and shell syntax. No implicit localhost. |
| user, port | Optional literal SSH username and integer 1–65535. Omission uses normal trusted SSH config, then client defaults. Reject option-like or compound values. |
| identity_file, known_hosts | Optional absolute paths only if already permitted by trusted caller policy. Default to the operator’s normal identity and known_hosts. Never allow an untrusted workflow to replace trust roots or select arbitrary files. Reject unsafe overrides by default. No key material in YAML. |
| chdir | Optional absolute destination directory. Treat as literal and fail before command execution if unavailable. No password or pwd parameter. |
| connect_timeout_seconds, command_timeout_seconds | Positive integers, defaults 8 and 40, maxima 30 and 300. The earliest deadline or parent cancellation wins. |
| args, stdin, env, live_output | Optional scalar argument list, string or structured input per stdinText, explicitly allowed string env map, and boolean streaming flag (default false). Reject NULs, invalid keys, reserved runtime overrides and ambiguous coercions. |
| command | Required nonempty string for ssh_shell_exec only. Args are separate literal values. |
| interpreter, content, path | Only ssh_script_exec. Require one interpreter executable and exactly one of inline content or a local path under the workflow scripts directory. |

Use the normal trusted SSH configuration for jumps. Disallow raw client options, proxy commands, jump overrides, agent socket selection, forwarding flags, host-key policy overrides, password fields and profile selectors in workflow params. Reject dynamic destination selectors sourced from untrusted item data. Never pass secrets through argv or save them in workflow state.

## Existing code to check

Local source inspected at 5187231. Reconcile against current upstream before editing.

- pkg/parser/types.go:84 already has Step.Params, Timeout and keyed iteration. Add new built-ins beside pkg/schema/schema.go:96–97, register both executors with the CLI and engine, and check all built-in validation, capability restrictions and generated reference lists. Apply repository execution restrictions to SSH too.
- pkg/executor/shell_exec.go:17 uses local bash -c. Preserve that behavior. Share internal helpers where useful without routing old step types to SSH.
- pkg/executor/script_exec.go:23 handles content XOR path, scalar args, env and stdinText. Extend trusted scripts-directory injection near pkg/engine/engine.go:1047 to ssh_script_exec. Reuse resolveScriptPath (script_exec.go:115 onward) including symlink containment. Read source locally. Do not forward os.Environ.
- Preserve pkg/executor/executor.go Result semantics and pkg/executor/limits.go:22 combined stdout and stderr budget (outputlimit.Limit(ctx)). Keep live progress bounded.

## Transport and safety

Use the same operator SSH login path as CC, including inherited SSH_AUTH_SOCK, matching identity, known_hosts and jump routing. Require BatchMode=yes, StrictHostKeyChecking=yes and ForwardAgent=no. Use noninteractive authentication and strict host checking for both hops, no host-key enrollment, PTY, agent forwarding, X11 or extra tunnels. A jump only relays the target connection. Agent signing happens on p15. Verify resolved endpoint settings cannot be redirected by workflow data. Never log raw credentials, script bodies, stdin or sensitive environment values.

**Authority.** This key can run anything the remote account can. Literal host validation is not authorization. Restrict SSH-capable workflows to trusted, reviewed sources. Treat provider data as untrusted input, never executable configuration. CC must pin the reviewed bundle, select approved targets and fixed reads, and isolate provider credentials separately. Sharing the SSH key grants no authority to use a broad GitHub token, comment, merge or post. Any live pilot needs separate approval. No forced-command query mode or new keys in this PR.

### ssh_shell_exec — direct SSH command

No bootstrap, Python, script upload or framed protocol. Use the SSH exec channel with the destination's POSIX shell. A trusted command string alone may use shell syntax. With args, require an executable name or path and quote each literal argument independently because SSH transmits a command string. Never interpolate untrusted values into shell syntax. If needed prefix a safely quoted directory change that fails closed. Send payload bytes on stdin, including EOF. Use only supported SSH environment requests for explicitly allowed keys and fail if delivery cannot be established. Never use inline secret assignments on argv. Keep secrets out of command text and arguments.

Capture native stdout, stderr and remote exit status. Preserve confirmed remote nonzero exits. An SSH client status 255 alone cannot prove remote exit 255. Return transport uncertainty unless the channel independently confirms the remote status. Client deadlines bound the local wait. Disconnect does not prove a remote child exited.

### ssh_script_exec — bundled Python 3 bootstrap only

Use a fixed, reviewed bootstrap via the destination's existing Python 3 with no persistent installation. Keep bootstrap bytes independent of workflow input. Deliver a bounded, versioned envelope over encrypted stdin with separate metadata, source and stdin lengths. Preserve string, JSON and EOF semantics. Proposed maxima are 64 KiB metadata and 1 MiB each for script and stdin. Reject invalid lengths, unsupported versions, truncation and extra frames. Missing Python or requested interpreter fails clearly without installation or local fallback.

The bootstrap executes the requested interpreter with a private exclusive temporary script, literal arguments, minimal env plus explicitly validated entries and separate stdin. Enforce a remote child timeout, clean up the process group and temporary files on observed termination and document disconnect limits. Frame stdout, stderr and final exit status separately. Enforce caps before buffering. A confirmed child exit 255 is distinct from a dropped SSH channel.

### Shared failures and fan-out

Count both streams together including live output. Bound framing overhead and transport diagnostics separately. Fail clearly on authentication, host mismatch, timeout, cap breach or loss. Never synthesize success from partial output or dereference missing process state. After uncertain submission fail the step with outcome unknown. Never silently retry, replay on reconnect or run locally. Disable sensitive streaming. A command can intentionally print its input, so use non-secret fixtures and do not promise output redaction for arbitrary code.

Start with independent connections at concurrency two. Measure handshake overhead across twelve items on one target. Defer multiplexing until evidence warrants it. Any later reuse must be per run and isolated by destination, route, identity and trust policy.

## Acceptance matrix and fixtures

Use an ephemeral loopback SSH server, generated disposable keys, temporary agent, pins and HOME. No real user key, SSH configuration, production hosts or provider calls. Record server-side starts. Include reproducible prerequisites and invocation. Report missing coverage explicitly.

| Fixture | Required evidence |
|---|---|
| Schema and compatibility | CLI validates both new types. Exercise register and keyed fan-out. Existing local examples and schema stay unchanged and never dial SSH. Reject nested destination, profile and connection keys, invalid args and missing fields before connecting. |
| Flat destination kwargs | Test host alone with defaults, optional user and port, configured alias and pinned jump. Reject missing host, port 0 or 65536, option injection, unapproved key or known_hosts paths, raw ssh options and password fields. |
| Same-key and jump | Verify both executors authenticate via the same ephemeral agent and pins, including a separately pinned loopback jump. Test missing key, changed pins on either hop, no prompt and no forwarded agent. Failures start zero commands. |
| Direct command without Python | A shell-only fixture records the exec request. No bootstrap or uploaded file. Assert literal spaces, quotes, shell metacharacters, option args, cwd failure, stdin and EOF. Test env acceptance and rejection. |
| Script source and structured input | Inline and file modes, JSON and string stdin, literal args, explicit env, script path traversal and symlink escape, missing Python and interpreter, temp permissions and cleanup. Reject malformed or truncated envelopes. |
| Streams and exit codes | Interleave outputs up to and one byte over the combined cap. Check live progress, success, exit 7, confirmed 255 and ambiguous transport 255. No partial success. |
| Faults | Simulate disconnect before and after start. Assert zero or one recorded starts, no fallback or retries. Exercise connect deadline, command timeout, earlier parent cancellation and script child cleanup where observable. |
| Exposure | Non-echoing canaries verify no inherited local env, no sensitive values in argv, logs, events or state. Confirm no real credential fixtures. |
| Fan-out | Twelve synthetic IDs, concurrency two, skewed completion and one dropped connection. Verify keyed attribution, no duplicate starts or mixed output. |

**Done when** the flat step schemas, both implementations, operator setup, minimal runnable examples, security limits and failure table are documented and tested. Run upstream formatting, vet and test targets (at the inspected base, make fmt, make vet and make test), focused executor race tests and the loopback suite. Include evidence in the PR. Leave approval, merge, deployment and CC shadow comparison separate.
