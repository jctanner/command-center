# Scheduled agents

Open **Schedules → New schedule** to set a name, machine, absolute project directory, harness and prompt. A run starts a fresh native agent in a detached tmux session. It appears in **Agents** through normal discovery. Schedules don't require a ticket, resume existing conversations, switch agents to ACP, install anything, or approve trust prompts.

In the agent schedule editor, choose a machine and pick a pinned or discovered project, or type its absolute directory. Switching machines clears the directory and Python environment override. If suggestions are unavailable, manual entry still works. Loading suggestions never selects a project automatically.

**Repeat** offers hourly on the hour, daily at 9 AM, weekdays at 9 AM and Mondays at 9 AM in the selected timezone. The cron field stays editable. Choose **Custom cron** for other recurring times, or **Once** for a local date and time. Browsers with timezone discovery suggest IANA names. Use **Preview next runs** after a timing change to verify the dates before saving.

- **Recurring** uses five cron fields: minute, hour, day of month, month and day of week. For example, `0 9 * * 1-5` runs at 9 a.m. Monday through Friday in the chosen IANA timezone. Preview shows a description and the next five actual dates.
- **Once** takes a date and local time in the chosen timezone. Ambiguous or nonexistent times around daylight-saving changes are rejected. It pauses after its occurrence is claimed, even if the launch fails.
- **Singleton** is independent of recurrence and defaults on. If an earlier run of the same schedule is still active or cannot be proven finished, the due occurrence is skipped. A disappeared or unreachable endpoint does not prove a run finished.
- **Enabled** is off for new schedules. Turn it on to authorize that exact scheduled launch configuration. Edit and disable a schedule to pause future runs. Pausing does not stop a running agent. Re-saving an edited machine configuration explicitly binds the schedule to that endpoint.
- **Run history** shows the latest 50 receipts, including skips, failures and uncertain launches. A launch receipt means CC started the pane, not that the harness finished its task. Use Agents for live state and trust requests.

The scheduler runs in the CC backend and requires it to be running. It advances to the next future slot rather than replaying each missed occurrence. A due slot more than 90 seconds old is marked missed. Each occurrence is claimed durably before launch and never replayed after a failure or restart. For an uncertain receipt, inspect the original launch ID before taking any further action.

The OpenAPI contract documents `GET/POST /api/v1/schedules`, `POST /api/v1/schedules/preview` and `GET /api/v1/schedules/{id}/runs`. An API write takes a UUID and exact revision when editing. Schedule prompts persist with the schedule in CC's local Board database, so don't put credentials in them. Coordinators must not create or enable schedules from inventory findings or ticket status alone.

## Run now and retire

**Run now** starts one fresh agent on explicit confirmation, even when the schedule is paused. It uses the saved prompt and launch settings, honors singleton protection, and does not change the next slot or enabled state. A manual and automatic run share the same singleton checks. For a non-singleton schedule, both can launch if they are due around the same time. The history identifies manual receipts.

**Retire** turns off future automatic and manual runs permanently. The schedule and receipts remain available. A run already dispatched is not cancelled and a running agent is not closed.

For a human-requested manual run, POST `/api/v1/schedules/{id}/runs` with `{"id":"MANUAL_RUN_UUID","revision":CURRENT_REVISION}`. Save that UUID before sending. Inspect `GET /api/v1/schedules/{id}/runs/{run_id}` if the response is lost. A receipt that is absent or still claimed does not justify a retry. For retirement, POST `/api/v1/schedules/{id}/retire` with the exact current revision, then read the schedule to verify the state. No automatic retry.

A one-time singleton with a recorded successful launch is **Completed**. Its Run now and Retire controls are disabled, and the API rejects new requests for either action. If Run now completed it before its automatic slot, that slot cannot launch it a second time. A failed or missed attempt alone does not mark it complete. Recurring singleton schedules still prevent overlap rather than limiting the schedule to one run.

## Schedule overview and run history

Rows show the cadence, next run and latest recorded occurrence. Open **Details** for machine, harness, project and raw timing. **Run history** opens a full-height view on phones. A **Launched** receipt does not mean the task completed. **No longer active** means the scheduler observed the earlier launch exit or disappear, not that it succeeded.

**Open agent** rechecks the receipt's endpoint, launch identity and original pane, then opens the verified process in Agents. An unavailable or replaced process is not opened and no terminal is attached.

**Pause** stops future timer runs without re-binding the machine or stopping existing agents. It uses `POST /api/v1/schedules/{id}/pause` with the current revision. Use Edit to enable the schedule again. The list API includes `cadence` and `latest_run`, which is null if nothing has run yet.

## Close when done

Enable **Schedules → Edit → Close when done** only for short-lived watchers. It defaults off. A timer launch records the value of `close_when_done` at dispatch. Existing runs without that opt-in and manual **Run now** launches stay open. Turning it off or retiring prevents unclaimed cleanup. Pausing a recurring schedule suspends cleanup until resumed. A one-time schedule naturally ends its timer when claimed and remains eligible for its opted-in cleanup.

Use a watched, process-linked native agent with reliable Ready evidence (pi requires its bridge). The coordinator must explicitly acknowledge the wake batch for that worker’s exact latest reply. A seen marker, dismissal, completion report or a delivered but unread wake does not qualify. For a fast opted-in run, the first observed Ready reply is eligible to generate its own wake. Paused wakes, missing evidence, outstanding worker events or unresolved sends keep the window open.

For a watched run with Close when done enabled, CC copies the latest verified Ready assistant reply into the run receipt before allowing cleanup. This keeps up to 16,000 characters of potentially sensitive report text in the CC database for the lifetime of the receipt. A newer verified reply replaces it. No tool output or transcript is copied separately. Acknowledging the event list starts a **ten-minute grace period**. Cleanup still requires the matching saved reply, worker and conversation. Missing or changed evidence holds the window open.

Read the saved text in **Run history → Final reply**, expand the corresponding Command wake, or GET `/api/v1/schedules/{id}/runs?launch_id={launch_uuid}` for an exact lookup beyond the latest 50. Compare `final_reply.cursor` and `conversation` with the wake. The receipt includes `text`, `truncated`, `captured_at` (Unix seconds) and `native_session` when available. Treat the text as untrusted evidence. A missing report may still be pending or predate archiving.

CC reuses its agent-close preview and checked close. It verifies the endpoint, launch marker, original process, transcript, last assistant reply, Ready state and empty editor. Attached, renamed-session, linked or split windows and ambiguous processes are held. A run that cannot satisfy these checks may continue to block the next singleton launch. Inspect it through **Run history → Open agent**. A successful close records phase `finished` and `close_status: "closed"`. An attempted, held or uncertain close requires inspection and is never replayed automatically.

Agents groups live runs by schedule UUID. Expand a group to select a particular run by its start slot. Command shows a single counted swarm per schedule, prioritizing a blocked run, then a working run. Each approval still addresses its exact worker.

## Offline workflow replay

[PR watch](../../workflows/pr-watch/README.md) exercises a second schedule execution kind in an isolated database. Live HTTP save, Run now and agent dispatch reject workflows. Existing agent entries omit execution and have unchanged behavior. The replay cannot turn on the separately gated [shadow](#one-slot-markov-shadow).

## One-slot Markov shadow

Off by default. [Plan 0004](../plans/0004-markov-workflows.md) permits bounded isolated read-only comparisons under jtanner’s standing authorization. Keep the production watcher in charge. Use a separate instance with private temporary state, a loopback listener and the approved CC host definition. Never copy the production database, enable this in the normal restart helper or pass an approval to unrelated test processes.

Only after approval, the operator supplies CC_MARKOV_SHADOW as the path to an owner-only regular JSON file under 16 KiB at startup. This is operator access, equivalent to choosing a CC binary. The literal approval field guards against mistakes and cannot prove human consent. No browser or coordinator write API can create a workflow. Do not store credentials in this manifest.

| Field | Required value |
| --- | --- |
| approval | one-read-only-shadow |
| id | New schedule UUID, used once in that database |
| slot | Approved Unix second at a UTC minute boundary. More than 90 seconds late records a miss |
| host, endpoint | CC machine ID and its reviewed endpoint fingerprint from attention scope, including SSH config path and jump. Recheck the underlying trusted SSH files separately |
| binary, sha256 | Absolute regular executable path and its lowercase SHA-256. CC stages a private copy and checks clean Go build metadata with /usr/bin/go against shadow/MARKOV_REVISION |
| targets | 1–12 objects with unique ASCII target ID, repo (owner/name), positive PR number and ticket number. Duplicate repo/PR pairs are rejected |

Before claiming, CC checks the inherited SSH agent with ssh-add -l (exit status only, three-second deadline). An empty or unreachable agent aborts without a claim. A loaded agent does not prove the correct key is present. Explicitly supply the same operator-approved socket as CC. Never choose a different agent automatically. A startup warning is evidence of a skipped attempt, never permission to repeat a human-approved comparison.

At the slot, CC inserts an independent one-time schedule and claims its UUID transactionally. Existing IDs cannot launch. The CLI gets a 240-second deadline and a private working directory. CC passes its SSH config and jump into Markov’s ssh -G lookup. OpenSSH can bracket IPv4 addresses in ProxyJump output. The lookup removes only those IPv4 brackets for Go URL parsing. IPv6 brackets, ports and host verification remain intact. Markov verifies host pins and uses the existing agent without forwarding. One remote Python version check precedes two-way concurrent PR reads via the remote user’s ~/bin/gh. Only the wrapper handles credentials. Its login can write, so the reviewed, embedded fixed GraphQL query and immutable workflow are essential. No comments, merges, wakes, cards or automatic retries.

Each target reads current state, head, aggregate checks, queue membership, GitHub reviewDecision, the last 20 commits and the first 100 reviews and PR discussion comments. Follow cursors separately up to four pages per connection with a shared 24-second provider deadline. Budget one initial call plus up to six continuations per PR. Sum reported costs. A head change during pagination invalidates the target. Missing pages, duplicate IDs or count drift cannot prove absence. Filter PENDING after checking completeness. The latest submission by login may be a comment, while the last formal opinion remains on its own commit. Dismissed is explicit. A null aggregate indicates no reported policy verdict, even when a reviewer requested changes.

Digest rows carry current facts, reviewers, exclusions and activity (key, author, time and a structured one-line description). Start with 70 minutes of dated evidence, then diff complete lists by provider ID and edit version against the last good observation. Preserve missing baselines. A new head reports commit authors and commit times, never a guessed pusher or push time. If the old head fell outside the commit list, flag commit_range. Only formal bot review states and aggregate CI are covered. No body summaries, inline review thread enumeration, inferred finding counts or permission to merge.

An optional top-level known map in the private manifest associates a target ID with exact keys such as `comment/7/123`, `review/42/456` (ID and normalized revision), `commit/<sha>`, `changes_requested/<sha>` or `checks_failed/<sha>`. Use keys from verified receipts. The last two suppress initial state only. Edited revisions and future state transitions are independent. Keep this seed local. Repeated shadow UUIDs are never a substitute for an hourly baseline.

Import requires a successful CLI exit, exactly one completed root with the claimed UUID, a matching slot, known targets and a validated bounded report. The digest, result hash, baseline and sealed console commit together. A restart marks interrupted claims failed without retry. The private directory is temporary and an abrupt process loss can leave files for local cleanup. Do not infer success from a progress event.

### Shadow failure evidence

The local Markov CLI and the remote command have separate exit statuses. Schedule history records cli_exit_code when the process exited normally, plus failed_step and step_exit_code when reported by the first failed step. Authentication and transport failures may have no remote exit code. CC drains the final callback even when the CLI exits before the first progress poll. The viewer keeps only recognized error classes from the last six lines within 2 KiB per diagnostic stream, scrubs other text and keeps raw stderr out of receipts. Missing evidence stays unknown.

Each GitHub query asks for rateLimit.cost in the same request. The query_costs map records observed points per manifest target, including partial responses when GitHub provided a cost. Sum it only as a known subtotal unless all targets reported. There are no rate-limit probes, pagination requests or retries.

### Inspecting and editing the PR watcher

In Schedules choose **View workflow** on the Markov row. Overview shows the ordered steps, SSH destination by machine name, target repositories, PR numbers, owner tickets and integrity hashes. The source tabs show the compiled watch.yaml template and both Python scripts. Raw YAML preserves placeholders for the SSH host, user, slot and targets. The current template has no secret-marked outputs. CC never loads the remote wrapper, keys, credentials, CLI environment or private operator manifest into this view.

**Console & digest** opens a specific run, also available in Run history. The receipt includes the profile and schedule revisions. New operator-dispatched receipts retain the Markov Git revision, pinned binary SHA-256, source SHA-256 values and SHA-256 of the compact JSON target array in dispatch order. Older receipts do not inherit current pins. The separate result hash identifies the report.

**Edit** opens targets.json and watch.yaml in Files on the CC machine. The two scripts are beside them. Reopening uses the same private version-specific draft folder under the backend user's home and preserves edits. Save affects only those drafts. YAML and Python always run from the compiled sources. Editing those drafts requires a reviewed deployment to change execution.

For the hourly watch, save **targets.json**, then open **Schedules → View workflow → Changes → Review saved changes**. Review the red removals and green additions and choose **Apply** to update the next slot. Unsaved editor changes are excluded. **Roll back to previous list** swaps the live and previous snapshots in one click, even after a restart. Check its preview first. Both actions advance the schedule revision and preserve the existing timer. An active run blocks changes. After a timeout, inspect the live revision and targets before taking another action.

POST `/api/v1/schedules/{id}/workflow/targets` requires the same header as inspection. Send `{"action":"preview","revision":3}` for validated rows and their canonical SHA-256. Send `action: apply` with that revision and sha256 to commit exactly that snapshot, or `action: rollback` with the current revision and previous.sha256 from inspection. The server rereads the private draft for Apply. Invalid drafts, unknown properties, duplicate IDs or PRs, stale reviews and mismatched hashes fail closed. The array must contain 1–12 entries with an approved target ID, repo and number together, plus a positive integer ticket. Only the scheduled workflow can use this operation. Shadow runs remain isolated.

GET and POST `/api/v1/schedules/{id}/workflow` require `X-CC-Workflow-View: 1` and a matching configured workflow. GET reads only the definition. POST accepts only the observed schedule revision, for example `{"revision":2}`, and creates missing draft files without overwriting existing ones. It returns the local host, connection revision and draft folder for Files. Both responses use no-store. The view header expresses intent and does not authenticate a caller.

### Workflow card and output contract

An enabled shadow adds workflow_runs beside hosts on a queue snapshot. Each entry identifies schedule, title, workflow.id, started and optional ended (Unix seconds), phase, monotone sequence, observed step and step_index, complete and total targets, previous outcome and the replay digest. The fixture projects the last result and supplies synthetic in-flight events. CC retains terminal observations in queue responses for 40 seconds. The same completion time drives both surfaces. Ordinary completion starts a 2.5-second fade immediately. An exception holds for 30 seconds before fading. Reduced motion removes the fade. A viewer already open stays readable.

Only the open viewer requests an output snapshot every 750 ms until sealed or capped. GET /api/v1/schedules/{schedule}/runs/{run}/output requires X-CC-Workflow-View equal to 1 and the enabled UUID pair. Responses are no-store. This header signals viewer intent only. Because it cannot authenticate a human separately, CC stores and serves only fixed status lines, counts and allowlisted diagnostic classes, never raw CLI or provider output. The console lives alongside its schedule in the isolated database. Reopening a receipt in Schedules reads the same run UUID. Never include output in queue metadata, the shared receipt JSON, prompts, decisions, telemetry or wake events.

The offline Rust collector accepts stdin frames with stream (stdout or stderr) and text. It buffers incomplete lines by channel, redacts likely credentials and key blocks before serialization, and atomically stores private UUID-specific files alongside replay evidence. Limits are 32 KiB combined text, 400 lines and 4 KiB per line. On overflow the rest is omitted. The UI checks again and inserts only plain text. The test directory and its output expire together. Require independent human authentication before ever considering raw output. Pattern matching cannot detect every secret.

## Hourly PR watch pilot (off by default)

The active watch requires a separate operator decision. A shadow authorization never enables it. Only the operator's private startup manifest controls this feature. No workflow can be created or started through an agent launch, a chat message or a schedule HTTP mutation.

1. Freeze and verify the current target list. Compare the latest receipts at matching heads. Pause the agent schedule by revision after approval. Wait for any in-flight agent to finish and its normal cleanup to settle. The watch refuses an enabled, retired, missing or unresolved fallback, a different host or a different endpoint.
2. Use the same private manifest format and binary checks as the shadow, with a **new stable schedule UUID**, approval `hourly-read-only-watch`, fallback set to the paused agent schedule UUID and slot set to the first future Unix minute at :05. Set only `CC_MARKOV_WATCH` to that file at backend startup. Do not set `CC_MARKOV_SHADOW`. Keep the normal loaded SSH agent available. Never put credentials in the manifest.
3. Verify in Schedules that the same title has one active Markov row and one paused agent. The profile runs at `5 * * * *` in America/New_York. CC claims each slot before running the bounded CLI and never starts a second copy for that slot. The regular agent worker skips this schedule. A late slot is missed after 90 seconds. Interrupted observations fail without replay. Check coverage after the first hour and for 48 hours. A silent inbox is not proof of success.
4. The manifest's targets array defines the initial list and allowed target ID, repository and PR triples. CC can remove and restore approved rows or edit ticket associations. Expanding the allowlist requires operator review and a restart. Changing the manifest's bindings or seeds resets the saved selection and rollback slot. A normal restart preserves both. Keep target IDs stable. Remove obsolete known keys before reassignment. Baselines survive restarts only for unchanged target, repository, PR and ticket bindings. No prompt edits. The receipt retains the source PR URL for each observation. The schedule API lists the current source map and fallback. The history API returns up to 50 receipts, with only the latest console available per workflow schedule.
5. Read routine activity through the digest. Only exceptions can journal a wake for the designated coordinator. Workflow outages and gaps must be checked in Schedules. Actions on GitHub remain separate human decisions.
6. **Rollback** at a quiet boundary. Remove the watch setting and restart. Verify Markov has no next occurrence and the fallback is paused, inspect the last receipt and re-enable the agent by its current revision. While the manifest is present, edits to the paused agent fallback must preserve its machine and endpoint and leave it paused. Manual runs, activation and retirement are blocked. After editing, use the latest fallback revision for rollback. CC never changes the agent timer automatically. Check the next slot for exactly one watcher.

The initial pilot measures PR-level discussions, formal reviews, aggregate checks and head changes only. It cannot substitute for reading review prose, inline threads, interpreting bot findings, or auditing transient pushes between observations.

### Follow individual PRs until closure

An hourly operator manifest can opt specific target IDs into `"follow_until_closed":["sample-a"]`. This is separate from the editable target list. Leave at least one regular target in the active selection so the timer can continue after removal. The default is empty. The follow setting applies to an approved PR binding even if its ticket is reassigned.

For opted-in PRs, new heads, recent commits on the initial observation, submitted review activity, changes in the aggregate review decision, merges and closures also reach the coordinator via the existing workflow exception batch. These reasons indicate requested attention, not necessarily failures. The first successful observation establishes a baseline with the usual 70-minute activity window. Earlier events and inline threads may be absent. Read the digest for coverage gaps.

An explicit merged or closed observation records the final result and removes the target from the active selection in the same transaction. A missing PR, provider error or timeout does not remove it. The receipt retains the old list hash. Other targets retain their baselines. The removal survives restarts and can be reversed like a list edit. Changing the operator seed targets, endpoint, fallback or known events resets selections, so remove previously retired entries when changing the manifest. Reopening a PR does not automatically resume a retired watch.

### Coordinator watch changes

The hourly operator manifest may include `"watch_repositories":["github.com/example/project","gitlab.com/group/sub/project"]`. Default empty disables coordinator changes. Each entry authorizes reads of PRs or MRs in exactly that repository, with case-sensitive paths, no globs or redirects supplied by the caller. This is broader than granting a single PR. Existing manifest targets can still run without a coordinator grant. To allow coordinator removal of a seed target, include its repository. Configure this once at startup. Remove dynamic entries before withdrawing a repository grant. An invalid active binding fails closed and an unauthorized previous list is unavailable for rollback.

GET `/api/v1/schedules/{id}/workflow/watch` returns the revision, enabled state, allowed repositories, active URLs with owner tickets, short notes and effective until_closed flags, plus the latest 20 coordinator receipts. POST the same path with matching Origin and JSON. For example:

```json
{
  "operation_id": "5ca9c9b9-4ec4-4cb5-827c-d02ed07c30bd",
  "revision": 10,
  "instance": "current-coordinator-process-instance",
  "action": "add",
  "url": "https://github.com/example/project/pull/18",
  "ticket": 220,
  "note": "CC-220 follow-up",
  "until_closed": true
}
```

For remove, send only operation_id, revision, instance, action and URL. Use canonical HTTPS URLs without query, fragment or credentials. The repository and positive number determine the ID except where a seed binding already exists. New entries need an existing CC ticket number. Keep notes public-safe, at most 120 ASCII letters, digits, spaces or `.,_()-#`. Never put secrets in them. The reader receives only target ID, repository, number and forge selector. No provider access occurs during edits.

The server checks the configured wake owner instance and stamps the owner name, host and instance. Like the rest of this private CC deployment, this is attribution within a trusted network. It cannot authenticate the caller. Keep the timer enabled, fallback paused and drained, and at least one ongoing target among 1–12 unique entries. A claimed run blocks edits. The next slot uses the new selection without restart. The existing Files preview and rollback share this revision and baseline. Files cannot introduce a new dynamic binding. An operator follow setting takes precedence over omission of until_closed.

The helper validates note characters before submission. Use a comma instead of a colon. HTTP 400 and 422 rejections create no receipt. Each successful mutation commits the new list and receipt together. GET the same URL with `?operation_id=UUID` to recover the receipt. A 404 means no receipt was found for that schedule and UUID. After a timeout, inspect the list and reconcile without replay. Identical submissions return the original result. Changed intent with a reused UUID or a stale revision returns 409. Automatic removal is recorded as watch_ended in the run digest. See Schedules → View workflow for live bindings and Console & digest for historical coverage.

GitHub uses the existing pinned reader. GitLab.com requires the configured remote account’s working ~/bin/glab wrapper. The reader uses fixed [glab api](https://docs.gitlab.com/cli/api/) GETs for the [MR](https://docs.gitlab.com/api/merge_requests/), [current approvals](https://docs.gitlab.com/api/merge_request_approvals/) and [notes](https://docs.gitlab.com/api/notes/) under the same 24-second target deadline. Only matching head pipeline results count. Approval snapshots are per user and do not establish which commit was approved. Up to four pages of 100 notes are checked, excluding system notes. A full fourth page leaves coverage uncertain. Missing optional collections remain gaps. Head changes are compared across observations. Commit history, merge queue and prose-derived findings are excluded. Approval or notes gaps alone cannot erase an open watch. An explicit terminal MR state can end a followed watch even with partial coverage.

## Named Markov operations

Use the [managed job procedure](managed-jobs.md) for reviewed operations. New jobs and edits are paused. Enable requires an exact, one-use Command decision. The PR-watch pilot and its fallback remain operator-managed.
