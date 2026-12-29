# Coordinator-managed Markov jobs

CC runs named operations from reviewed source. A job supplies a label, machine ID, cron, timezone, singleton and typed parameters. The operation sets the executable, host policy, request paths, digest and exception handling. Never put credentials in job data. No operation currently takes a secret reference or accepts free-form commands, URLs or YAML.

## Operator setup

The Observatory catalog is disabled unless the CC process has CC_JOBS_POLICY pointing to an operator-owned, mode 0600 regular JSON file. Supply exactly host (configured SSH machine ID), endpoint (CC endpoint fingerprint), binary (absolute path), sha256 (binary pin) and lifecycle_verified (boolean). Use the same operator-verified Markov build and jump configuration as PR watch. Use a separate file. CC checks the current endpoint, build hash and clean Markov revision from workflows/pr-watch/shadow/MARKOV_REVISION. No credentials are copied. The initial environment setting requires normal deployment. File replacements and job mutations take effect without a restart.

The first operation is observatory-collect.v1. Keep lifecycle_verified false until the [upstream lifecycle contract](observatory-collector-contract.md) has been implemented and verified on that host. While false, preview is available but creation, editing and enablement are blocked. Missing policy disables dispatch. Changes to source, policy or endpoint require a fresh preview, update and approval. Pause remains available to the linked owner even if the policy file is removed.

## Coordinator procedure

Use the current live wake owner's process instance from GET /command/wakes, never its wake key. The instance must still match a linked coordinator in the live queue. Use tools/cc_jobs.py from coordinator/. The REST routes below use /api/v1 and require a matching Origin on POST. CC's existing trusted-client model applies. The binding prevents mismatched decisions and accidental replay. It does not authenticate the person behind a client that can write decisions as human.

1. Run `tools/cc_jobs.py list` (GET /jobs). Confirm the approved machine and registration state. Check existing jobs first. Operator PR watch and its fallback are outside this API.
2. Prepare a private JSON definition. Replace the machine placeholder with the exact listed ID.

```json
{
  "name": "Observatory collection",
  "operation": "observatory-collect.v1",
  "machine": "<machine ID>",
  "singleton": true,
  "timing": {"kind":"cron","expression":"47 * * * *","timezone":"America/New_York"},
  "parameters": {"poll_seconds":1800}
}
```

3. Run `tools/cc_jobs.py preview job.json` (POST /jobs/preview). Review the five upcoming Unix times in the named timezone, effects and job.sha256. Use one numeric minute per hour and an IANA zone. poll_seconds is a 20–1800 second budget for the check, trigger and status polls. Allow up to another 40 seconds for transport and process completion. The [Observatory profile](../../workflows/observatory-collect/README.md) uses 30 minutes because a real collection took over 16 minutes. Preview issues no SSH requests.
4. With human scope, use `tools/cc_jobs.py create job.json --instance INSTANCE --sha256 HASH` or `tools/cc_jobs.py update JOB job.json --revision REV --instance INSTANCE --sha256 HASH`. Both save paused. Update blocks during an active occurrence. Inspect after.id and after.revision. Get the latest snapshot and 50 audit entries with `tools/cc_jobs.py get JOB`.
5. Use `tools/cc_jobs.py request-enable JOB --revision REV --instance INSTANCE --sha256 HASH` to create a server-generated Command card. Only the exact human choice “Enable this schedule” qualifies. The card expires for authorization after 24 hours. A new request supersedes the previous card. Never answer it for the human. After that choice run `tools/cc_jobs.py enable JOB --revision REV --instance INSTANCE --sha256 HASH --decision CARD_UUID`. CC consumes the approval, marks the card applied, records the receipt and schedules the next future occurrence in one transaction. A custom answer, decline, superseded card, expired request, changed hash or stale revision cannot enable it.
6. `tools/cc_jobs.py pause JOB --revision REV --instance INSTANCE` prevents future claims and invalidates pending approval. It cannot interrupt an already claimed operation.
7. Inspect Schedules → Job details and Run history → Job receipt or `tools/cc_jobs.py runs JOB`. The latest 50 occurrences include workflow.job_digest with normalized outcome, reason, started, exception and a run ID when known. A missed slot or an early error may have only a phase and note. Each claim is durable before IO. Missed slots over 90 seconds late are skipped. An interrupted or uncertain trigger is never replayed. Repeated identical exceptions are coalesced until recovery. A busy skip and successful completion stay quiet.

Each mutation posts to /jobs. Keep the operation UUID printed before submission. On a lost response, use `tools/cc_jobs.py receipt OPERATION_UUID` (GET /jobs/operations/{op}) and inspect the current schedule. Never infer failure from a timeout or create a replacement operation automatically. Exact duplicate intents recover the same receipt. Conflicting UUID reuse is rejected.

## Inspect and edit in Schedules

**View workflow** shows the saved definition, steps and bundled sources whether the timer is paused or enabled. GET `/jobs/{id}` with `X-CC-Workflow-View: 1` adds the bundled template, collector source, Markov revision and catalog match flag. A mismatch means CC cannot verify those sources against the saved job. For an unbound paused PR watch, the viewer labels the current bundled source separately from stored execution settings.

For a paused Observatory job use **Edit**, adjust its name, cron, timezone or polling budget, then **Preview next runs** and **Save paused**. A field change requires previewing again. Machine, operation, singleton and code remain fixed. This trusted browser action sends the previewed definition and sha256, operation_id and revision to POST `/jobs/{id}`. CC records the action as human, rejects active or stale edits and invalidates earlier approval. Inspect an uncertain operation with GET `/jobs/operations/{op}`. The linked coordinator must still request fresh approval and consume the exact decision before enabling. The browser edit route cannot create jobs or accept approval.

## Managed pi Node schedules

The separate operator policy for `ensure-pi-node.v1` is the private `.pi-node.json` file next to the CC configuration (for example, config.pi-node.json). This operation does not depend on the Observatory policy or service. Review the [installer scope](../../workflows/pi-node/README.md), configured machine list, SSH routes and pinned Markov build first.

From the repository root, `python3 workflows/pi-node/schedule.py --binary .local/0270/markov` creates a new owner-only policy for all configured hosts. It refuses to overwrite an existing policy. Use `--config` for another config file. The file pins the absolute binary, SHA-256 and each CC machine ID and endpoint fingerprint, with initial cron slots staggered ten minutes apart from Sunday 03:00 America/New_York. Keep this local file out of git. Adding a new machine requires explicit inclusion in the policy.

At startup CC registers a missing **paused** job per matching endpoint. Duplicate startup leaves existing jobs, edits, approvals and enabled state alone. Timing in this file only sets the initial schedule. Later edits use the Schedules UI. The operation accepts an empty parameters object. Check GET /jobs for saved entries, then use the same linked coordinator request-enable, human decision, enable and pause procedure above. Approval covers periodic installation on that one machine. A machine change requires reviewing the new endpoint pin and a fresh preview and approval. Removing a pin prevents dispatch. Pause pending schedules before retiring the policy.

Local jobs use Markov shell_exec and script_exec. SSH jobs use ssh_shell_exec and ssh_script_exec with CC's configured OpenSSH lookup and jump. The fixed program checks that the managed wrapper is installed before writing, keeps Node 22.19.0 or newer, otherwise verifies the archive and atomically switches the runtime, then checks for pi 1.11.0 in a clean environment. A different pi release fails the version check even if the switch succeeded. The 300-second runner deadline applies to each machine. Success requires a completed root record for the assigned Markov UUID. An unverified result is uncertain and never replayed. Check the host before deciding what to do next. Future scheduled occurrences remain independent.

## Harness updates

[Harness update v1](../../workflows/harness-update/README.md) expands the paused pi-only schedules to Claude Code, Codex and pi when the operator sets `harness_update: true` in the private pi Node policy. This is a new operation and requires its own approval. The existing IDs and times are preserved during migration. Use empty parameters, the same Command activation process and the per-harness run receipts. Review unsupported installations and admin-owned npm prefixes separately.
