# 0008 Coordinator-managed Markov schedules

Approved scope, 2026-12-17. The existing PR watch, its pi fallback, operator selection and December 18 pilot checkpoint remain independent. No migration of those two schedules is part of this change.

## What Gordon can change

Use the existing Schedules list, Markov marker, run history and durable occurrence clock. Gordon chooses a reviewed operation, a permitted CC machine and parameters, an IANA timezone and five-field cron. The default is singleton. Operations that can change state always require singleton. Creation and material edits always leave a job paused. Preview renders five future times, exact effects and allowed destinations, the current and proposed definition hashes, concurrency, cost bounds and credential reference names. The human can inspect the same preview in Schedules.

Proposed first catalog entry is Observatory v1. The operator supplies the Markov revision and binary pin, SSH endpoint fingerprint and reviewed local service route. A workflow can reference those entries by ID. The coordinator cannot supply YAML, script text, executable paths, arbitrary arguments, headers, secrets, callbacks or endpoints. The compiler expands a validated operation into Markov YAML. Adding another schedule from reviewed steps needs no restart. New kinds of operation need operator review.

## Guarded control plane

- GET /api/v1/jobs lists catalog operations, approved machines and jobs. GET /jobs/{id} returns the current definition and revision. GET /jobs/{id}/runs reuses the run store. GET /jobs/operations/{uuid} recovers an attempted mutation.
- POST /jobs/preview validates a proposed definition and returns the normalized plan, five slots, warnings and hash without network IO. POST /jobs commits create, update, pause or enable with operation UUID, job UUID, base revision, current coordinator instance and preview hash. Require matching Origin. Store actor, before and after hashes, normalized versions, time and receipt together. Exact duplicate returns its receipt. Stale identity, changed policy, running edit or UUID collision fails closed.
- For enable require explicit human approval for that exact job and hash. Require a one-use reference to an answered Command decision with a server-recorded job UUID, revision, preview hash, chosen enable option and expiry. Consume approval atomically with the enable transition and its receipt. A typed approval claim in the body is insufficient. This prevents stale or accidental enables within CC's trusted network, which still lacks independent human authentication. Pause blocks future claims immediately. Never cancel an in-flight trigger by pausing.
- From coordinator/ expose tools/cc_jobs.py list, preview, create, update, pause, enable, runs and receipt. Require observed revisions and print a durable operation ID before submission. Never retry uncertain mutations. Teach cc-schedules to reconcile receipts and inspect actual coverage.
- Keep operator schedules outside the mutation surface. Existing agent APIs reject workflow jobs. The claim loop uses a separate bounded worker so a long collection cannot delay agent schedules or PR checks. Store the unique occurrence before IO, enforce singleton across restart, skip missed slots and verify the current endpoint and policy hash at dispatch. A lost POST response is uncertain. Do not replay it.

## Catalog and limits

HTTP GET and POST use exact named machine-local methods and path templates with typed parameter slots, no redirects, proxy inheritance, host substitution, caller-controlled URL or arbitrary body. The first POST is empty and limited to /api/collector/run on rhlaptop loopback. Remote shell steps reference an operator-supplied argv template with enum or bounded numeric arguments. No general shell strings or coordinator-supplied Python. Run through the existing pinned jump and SSH agent without forwarding. A secret reference selects a specific approved local-to-target credential, read at execution only. Never put values in arguments, artifacts, logs, UI or wake payloads. Refuse unknown fields and unsupported secret names. Enforce read and elapsed limits, bounded polling and a minimum interval by profile.

Digest and notify take enumerated outcomes and counters only. Persist a summary and reason code per attempt. Call the existing workflow.exception source once per exceptional occurrence, suppress duplicate ongoing failure notifications by incident signature until recovery, and keep ordinary progress, completion and overlap skips quiet. Do not accept arbitrary model prompts, commands or provider response text.

## Observatory and decisions

Use 47 * * * * in America/New_York, separated from :05. The rhlaptop app registers the collector router without an API-key dependency. The operation returns HTTP 202 after spawning a background task. The internal cycle lock skips an overlap, but the current status list exposes only per-pipeline watermarks and failures. It cannot prove the current run started or ended. Polling alone cannot distinguish a concurrent scheduler run. For exact skip and finish evidence prefer a read-only active flag plus a correlation ID from an atomic start-or-skip response and a terminal result. Until available keep the job paused.

## Decision status

1. **Decided.** Named, reviewed operations with parameters only.
2. **Decided 2026-12-17 by jtanner.** One-use approval bound to a Command decision. Each subsequent enable requires a fresh approval.
3. **Decided.** Require reliable lifecycle evidence and atomic reservation before acceptance. Keep Observatory unregistered until the [service contract](../reference/observatory-collector-contract.md) is verified.

## Acceptance before activation

Replay bad endpoints, arguments, secrets, stale identity, duplicate receipt, concurrent change, expired enable approval, backend crash, DST, overlapping runs, timeout after POST and duplicate exceptions against disposable stores. Exercise the actual CLI and mobile and desktop Schedules, including read-only receipt recovery. Verify unchanged pilot bindings, no new agent launches, no provider reads and zero production collector calls in test. Enable separately after review.

## Example preview request

```json
{
    "name": "Observatory collection",
    "timing": {"kind":"cron","expression":"47 * * * *","timezone":"America/New_York"},
    "singleton": true,
    "operation": "observatory-collect.v1",
    "machine": "<approved CC machine ID>",
    "parameters": {"poll_seconds":90}
}
```

The server derives the actor from the verified coordinator binding and resolves the operation against the local catalog. A caller cannot set enabled in the definition. Preview remains available with an unverified lifecycle, but registration and activation are blocked. See [the coordinator procedure](../reference/managed-jobs.md). The human decision covers the operation version, resolved target, parameters, schedule, singleton and policy hashes. A changed definition invalidates approval. Pausing a job needs no new enable approval. Keep the last approved definition and run receipts available after edits.

## Rollout

First ship list, preview, paused creation, receipts and read-only Schedules inspection against a disposable database. Then test enablement and failure handling with a simulated collector. Register the Observatory draft only after adding its own schedule profile. Enable separately after service verification and a human decision. Keep the existing PR-watch timer on its own policy through the December 18 17:27 EST review.
