# 0004 • Let Markov check pull requests and Gordon review exceptions

**Offline phase approved · five original choices settled.** 2026-12-15. [Task 0265](../tasks/done/0265-markov-workflows.md). No schedule changes, new access or execution authorized by this note.

**The goal is complete, repeatable coverage with fewer interruptions.** Every hour, account for each watched pull request. Show what changed, what stayed the same and what could not be checked. A quiet hour should leave a receipt without interrupting anyone.

jtanner chose **one short Markov run per hour on CC’s timer** (option A) and **interruptions only for judgment calls**. Routine changes go into a digest. Run Markov locally on p15, with individual provider reads over CC’s existing SSH route on rhlaptop. Start with offline tests. A GitHub shadow comparison needs separate human approval. One-time workflows check and propose only. Only an agent may perform a mutation after jtanner decides. Command Center (CC) owns the timer, last good observations and notification policy. Markov runs a reviewed sequence of checks and exits. Gordon, the designated coordinator, reads only changes that need interpretation. You decide whether anyone should take action.

A pull request (PR) or merge request (MR) proposes a code change. “Did a review arrive?” is a database question. “Does that review object to our intended merge?” is a judgment call. The watcher can answer the first consistently and bring the second to Gordon.

![Four ways to run checks, comparing periodic Markov, a resident watcher, a direct reader and provider events](0004-markov-workflows/01-execution-options.png)

## 1. What exists today

- **CC.** [Schedules](../reference/schedules.md) already has cron and one-time timing, preview, timezone, revision checks, manual run IDs, pause, retirement, endpoint binding and a durable slot claim. [claim and dispatch](../../src/schedules.rs#L321) mark occurrences over 90 seconds late as missed and advance without a replay storm. The [worker](../../src/schedules.rs#L703) holds a global dispatch lock during launch. Never hold it for an entire workflow. Current singleton recovery uses an agent launch ID. [Cleanup](../../src/schedules/lifecycle.rs#L139) requires a saved final reply, exact wake review, a grace period and a verified safe agent window. A workflow needs its own receipt and cleanup rules.
- **Gordon.** [Watch all](../reference/command-wakes.md) follows process-linked workers. [Worker completion](../../src/wakes.rs#L761) verifies a live binding. A script has no conversation and cannot legitimately claim one. [Event insertion](../../src/wakes.rs#L264) already deduplicates a source and writes a journal entry plus an independent inbox row. [Batching](../../src/wakes.rs#L831) gives human answers priority. Reuse those mechanisms downstream of a new trusted source.
- **Markov.** Checked the [public CLI](https://github.com/vokramd/markov/blob/718f611/cmd/markov/main.go#L133-L175) against local source at 5187231 and [upstream changes through 718f611](https://github.com/vokramd/markov/compare/5187231...718f611). It runs YAML files or directories, supports validate, status and resume, and has no schedule command. [Keyed fan-out](https://github.com/vokramd/markov/blob/718f611/docs/reference/for-each.md), [script steps with structured stdin](https://github.com/vokramd/markov/blob/718f611/docs/reference/step-types.md#script_exec) and a final write are enough. A [repeat loop](https://github.com/vokramd/markov/blob/718f611/docs/reference/repeat.md) has a maximum. It still needs supervision and deliberate pacing.
- **markovd precedent.** Local checkout b535fe2, [scheduler source](https://github.com/jctanner/markovd/blob/b535fe2/internal/api/schedules.go#L242-L316). Its one-second tick reconciles stale dispatches, claims occurrences before starting the runner, checks the returned ID and flags uncertainty. Borrow that separation of dispatch from outcome. Running a second scheduler here would introduce two clocks, two histories and competing retry decisions.

## 2. Where execution lives

**Decided · One bounded CLI process per hourly slot.** CC launches Markov directly on p15, owns the deadline and imports the local receipt. No supervisor or remote Markov installation. Individual SSH steps reach rhlaptop using the same SSH identity, agent, known_hosts and trusted jump settings as CC. See the [final upstream brief](0005-markov-step-connections.md). The bundled Python 3 bootstrap is only for ssh_script_exec. ssh_shell_exec runs directly.

![CC and Markov on p15, SSH to rhlaptop and GitHub](0004-markov-workflows/02-round-trip.png)

### Restricted access before shadow

**Decision, 2026-12-16 (jtanner).** Keep the same SSH route and existing `~/bin/gh` wrapper on rhlaptop. The wrapper alone handles the existing broad classic token. Neither CC nor the workflow reads the token file, receives the token, or prints it. No new fine-grained token or CC-73 dependency. Read-only here is an application restriction. The SSH account and login are capable of writes. Pin the executable, reviewed steps, endpoint and approved targets. Permit only the fixed GitHub metadata query with variables, no arbitrary commands, forwarding, mutations or fallback credentials. A live comparison still requires its own human approval.

### Proposed launch contract

1. **Prepare.** Schedules offers a disabled Workflow kind. Preview the reviewed profile version, target list, endpoint identities, next slots, timeout and recipients. Require a singleton. Preflight the pinned local binary, bundle, restricted path and read capabilities before enablement.
2. **Claim.** Persist the occurrence, UUID, configuration revision and profile identity before spawn. Skip missed slots. Run the pinned CLI as a bounded asynchronous child in a private local directory with a minimal environment. Keep a private local Markov database, progress journal and result per run. Enforce a deadline and output budget. No agent launch or tmux session.
3. **Observe.** Use keyed fan-out over fixed SSH reads. Project only safe step IDs and counts from local events. A failed connection leaves a gap. A normalized per-target failure can coexist with healthy results. If the engine aborts, never publish incomplete output as a successful run.
4. **Finish.** Require matching run identity, completed root state and a validated final artifact. [A paused gate can exit successfully](https://github.com/vokramd/markov/blob/718f611/cmd/markov/main.go#L370-L382). Seal the local result with a checksum, import once and retain the receipt. A checksum detects corruption only.
5. **Recover.** On restart reconcile the same local UUID, process start identity, Markov state, expected bundle and artifact before another start. Reimport identical evidence idempotently. Hold missing or contradictory evidence as uncertain for human reconciliation. Never replay an uncertain dispatch. Pause prevents future starts. A future stop would signal only the verified local process group, enforce a kill deadline and wait for proof. A lost SSH channel cannot prove remote termination. Bound local storage, preserve unresolved evidence and purge temporary files after verified import.

## 3. From results to Command

![Four outcomes showing quiet receipts, routine updates, judgment calls and coverage incidents](0004-markov-workflows/03-routing.png)

**Read results locally.** Markov [callbacks](https://github.com/vokramd/markov/blob/718f611/docs/reference/callbacks.md) support local JSONL, terminal output, HTTP and gRPC. They describe runtime events like step progress and run completion. Callback failure can leave the run successful. A successful step does not establish that a PR merged. Avoid exporting raw callback payloads, which may contain output. There is no need for a general inbound CC endpoint or a CC token on the work machine.

A live profile result carries version, run UUID, profile digest, observation time and one row per authorized target. Example of **normalized evidence**, with identifiers shortened for illustration:

```json
{"target":"watch-7","coverage":{"reviews":"complete","checks":"unavailable"},
 "head":"abc123","state":"open","reviews":[{"id":"489","revision":"2","verdict":"changes_requested","head":"abc123"}]}
```

CC validates allowed target IDs, schema, bounds, expected heads where relevant, evidence URLs and provider identity. Resolve owner ticket and notification recipient from saved CC configuration. A result cannot choose a recipient, wake kind, policy, command or approval. Keep raw discussions, patches and secrets on their source. Store identifiers, status, timestamps, counts, approved links and hashes only. A coordinator needing prose retrieves a bounded excerpt through a separately authorized read or asks the human to open the source. Treat external text as untrusted evidence.

**One SQLite transaction** writes the receipt, updates complete per-field snapshots, records immutable change rows and projects eligible changes into the existing wake inbox. Example source key for a review is provider + stable repository ID + PR + review ID + revision. For changing scalar states use a monotone local transition sequence and compare against the current snapshot, so failure → recovery → failure is observed twice. Ignore older runs and reject mismatched hashes. Keep stable change keys across schedule edits and imports. Cursor advancement and change recording succeed together.

- No change means a dated receipt only. A digest is a deterministic table available in Command, with no background model turn.
- A configured exception generates a typed workflow event, grouped by target and reason. Add a workflow source switch per schedule, independent of Watch all. Use verified coordinator identity, the existing worker batch window and hourly cap, one outstanding batch, pause, busy and approval holds. Preserve decision-answer priority. Never forge a worker reply. If no owner is available, retain visible pending exceptions for explicit review. Rebinding requires human confirmation. Acknowledging a wake does not delete evidence or resolve a decision.
- Gordon may summarize an ambiguous objection or ask for a choice. Known issues such as expired credentials can use a fixed CC-generated repair card without waking an agent. The workflow itself cannot publish arbitrary decisions. Never feed wake acknowledgements, cards, or Gordon's own replies back into the observer.

## 4. Pilot the hourly watcher

The schedule and local prompt agreed at review time. **All 12 items in the original list were GitHub PRs.** The prompt names the `glab` wrapper, but no GitLab merge request is on the list. GitLab is optional future support. Its login status has no bearing on this pilot.

**Workflow sketch.** Read a reviewed manifest of stable target IDs, owner tickets and predicates. Use a keyed for_each over targets. Each remote query uses an approved read operation for a typed target ID. Local script_exec steps normalize synthetic facts in phase 1. Return bounded, typed errors for expected provider failures so a failed read for one repository cannot abort the remaining checks. Validate and assemble results, assert every requested item is accounted for, then write the normalized result. No Claude, Codex or pi step. No agent prompt. No arbitrary commands in the manifest.

| Observation | Deterministic handling | When Gordon helps |
|---|---|---|
| Review or comment arrives | Compare provider ID and edit version. Track author, approval state, reviewed head and later dismissals. | A new human comment on a sensitive merge, requested changes or unclear intent. Do not infer consent from silence. |
| New commit or merge queue change | Compare head and queue membership. Invalidate prior readiness on head change. Record position changes quietly. | A watched head changed, a queued item dropped without merging, or competing fixes need a choice. |
| Automated reviewer reports | Match stable bot identity, check name, target head and attempt. Extract verdict and counts only from a known format. | An unexpected verdict, unresolved findings or an unrecognized format. |
| Continuous integration fails | Track required checks by head, attempt and conclusion. Alert on the first actionable transition. Record recovery. | Decide who should investigate a persistent failure. No automated reruns. |
| Merged, closed or reopened | Verify provider state and time. Mark terminal items in a proposed removal list. Preserve an observation window for reopening. | Only when a closure conflicts with the intended outcome. No automatic ticket closure. |
| Requested file edit | Check the expected file at the observed commit for a known literal change. | Assess whether the change satisfies the request. |

**Coverage and outages.** Baseline each item on its first complete read. Flag any already-blocking facts in the initial review. Scan paged provider activity since the last successful cursor with overlap and stable ID deduplication. Continue from the cursor even after a long outage, rather than only reading the last 70 minutes. Mark incomplete pages, stale heads, missing permissions and API throttling separately. A snapshot cannot reconstruct every intervening queue position. Show gaps honestly. Respect provider retry hints, back off with jitter and send one incident per affected scope plus recovery. Continue healthy targets. Never convert forbidden, missing or stale data into “closed”, “passed” or “no objections”.

**One-time merge example.** A future check for PR #77 could report the expected and current head, approvals on that head, checks, policy, comments since approval and coverage age. If all evidence is fresh, present “Review merge” with links and consequences. If anything changed, hold. A decision records intent only. A separately authorized action must re-read the facts, require the exact approved head and use the provider's conditional update where supported. Expire on drift or uncertain delivery. This proposal leaves the current one-time job unchanged and grants no write access.

### Authority boundary

- A human approves each installed immutable profile and allowed repository scope. Pin Markov, helper, workflow, nested scripts and wrapper versions outside mutable project checkouts. Recheck before start. Reject arbitrary YAML, interpreter options, executable paths, environment or callback destinations from schedule requests. Disable reload, agent steps and interactive prompts. Markov validation checks syntax and scope, not safety.
- Use the shared SSH identity with reviewed fixed queries and the [restricted access described above](#restricted-access-before-shadow). Keep recurring activation separate from shadow approval. No credential transfer, SSH agent forwarding, command-line secrets, raw response logs or project writes. Isolate the job from CC, unrelated secrets and arbitrary network destinations.
- The only unattended writes are private run state, CC observations and preapproved notification records. Anything external, including a comment, review, merge, push or CI rerun, requires its own human decision. Never grant the observer that power.

## 5. Proving coverage and reducing interruptions

Judge the pilot by whether it accounts for **12 of 12 targets on every run** and reduces unnecessary wakes. Count complete, partial and failed checks separately. A run with 11 complete checks and one failed read is partial. Compare missed changes, duplicate alerts, time to surface an objection and Gordon wakes per day against the current watcher.

### Modest token savings

![One day with 24 deterministic checks and two illustrative Gordon reviews](0004-markov-workflows/04-quiet-day.png)

The schedule runs at minute 5 of every hour in New York, normally 24 times daily. The current prompt is 3,130 characters. Of 11 receipts, nine had saved replies with median length 2,818 characters. Two missing replies were excluded. Receipts have no per-run token bill.

| Quantity | Typical 24-run day |
|---|---|
| Prompt plus representative final reply | 5,948 characters per run × 24 = 142,752 characters |
| Illustrative conversion at 3–5 characters per token | **About 29k–48k visible tokens avoided** if every slot would run |
| Routine worker calls under the proposal | Zero model turns for any number of deterministic checks |
| Example with two judgment batches | 24 workflow checks and two Gordon reviews. The two is an illustration, not an observed rate. |

This is a gross estimate for visible worker text. Tool outputs, instructions, cached input, intermediate generations and Gordon's before/after usage are unmeasured. No dollar or quota claim. Compare actual complete per-run counters and coordinator follow-up costs in a pilot. Report missing counters separately. Measure provider API calls, coverage, timeliness and false alerts too.

**Proposed rollout after approval**

1. Replay synthetic fixtures offline for no change, duplicate or edited review, new head, old bot verdict, partial provider, expired login, missed slot and a restart between import and acknowledgement. Verify zero external writes, silent unchanged slots and one notification per qualifying change.
2. After the human approves live testing, compare a few explicitly authorized read-only shadow runs against the existing watcher. Estimate provider API budget first. Suppress all shadow wakes and decisions. Include a disconnect and failed-login simulation in fixtures. Investigate differences at matching heads. Require evidence for all targets, zero false all-clear results and no duplicate alerts.
3. Review the comparison with the human. Only on approval pause the old watcher and enable the new one with a single active watch-list owner. Monitor for 48 hours. Rollback disables new dispatch, reconciles outstanding runs and restores the old schedule with explicit confirmation. No replay of missed slots. A second provider or resident mode is a separate choice.

## 6. Decisions

| Question | Choice or proposal | Alternatives and effects | Diagram |
|---|---|---|---|
| **Decided** · How should the checks run? | **A. One short Markov run per hour on CC’s timer.** Reuse existing schedules and keep one run history. | Direct reader is smaller for a single job. Resident loop improves latency with supervision costs. Webhooks need provider setup and ingress. | 01 |
| **Decided** · Who supervises the run? | CC starts one bounded CLI process per hourly slot. | A separate supervisor could survive CC restarts but adds lifecycle management. CC will reconcile the local receipt on restart. | 02 |
| **Decided** · Where should the job run? | Run Markov on p15. Use SSH for individual queries on rhlaptop. | Remote execution of the entire workflow would require remote supervision and result recovery. | 02 |
| **Decided** · What should interrupt you? | **Exceptions only.** Send routine changes to the digest. Wake Gordon only for judgment calls. | All changes increases token use. Digest only minimizes interruptions but may delay objections. | 03 |
| **Decided** · How far should we go first? | **Compare the approved GitHub watch list after offline validation and explicit authorization.** Keep the existing schedule in charge. | Stop after offline fixtures. This avoids live access but leaves actual coverage unverified. | 04 |
| **Decided** · Should one-time checks ever act? | **Check and propose only.** An agent may post, comment or merge only after jtanner decides. The workflow never mutates. | Leave one-time jobs with agents for now, or design a separate human-confirmed executor later. Neither authorizes unattended writes. | 03 |

Keep existing schedules unchanged. [Offline replay](../tasks/done/0266-offline-pr-watch.md) uses only synthetic data. The SSH specification is settled. The [one-slot shadow](../reference/schedules.md#one-slot-markov-shadow) uses the same UI as the fixtures. Dispatch and console serving remain disabled by default. The first shadow is a baseline only. On interruption, preserve the failed receipt and never replay.

## 7. Follow a workflow alongside agents (offline preview)

![Agents workflow card, Gordon orbit and three symbol choices with synthetic progress](0004-markov-workflows/05-workflow-card.png)

**Agents.** Mix distinct card types in the list. Use a read-only workflow view keyed by schedule ID and run UUID. Show a Markov badge, schedule, state, start and elapsed time, current step and completed targets out of expected targets. The last result belongs to the prior completed run until import. Label quiet, routine or exception, with a separate coverage gap flag even alongside exceptions. Missing results never count as quiet. Keep failures, missed slots and uncertainty explicit. Open the exact receipt and deterministic digest by click, keyboard or tap. On phones use two short metadata rows and open full-screen details. Selecting a card replaces the transcript with a read-only console. Human-only output is bounded and scrubbed separately from the digest. See [offline scope](../reference/schedules.md#offline-workflow-replay). No agent identity, composer, approvals, restart, close, watch-all membership or agent-count inflation. A possible stop action needs a separate design.

**Command.** Each active run has one non-butterfly marker. Click or tap to open the same receipt. Diagram 05 illustrates placement only. Its earlier symbol suggestions have been superseded by diagram 06, inspired by the six colored nodes, directed transitions and return paths in the Markov README logo.

![Three states, six-link chain and return loop beside Gordon](0004-markov-workflows/06-markov-orbits.png)

**Decided · B, six-link chain.** Keep the six logo colors in order. At orbit scale, replace tiny arrowheads with continuous arcs and a larger, white-centered active node. The design uses the existing single-butterfly width (29 CSS px, compact scale 0.72, depth factor 0.66–1.34) with a proposed 26 px desktop and 24 px phone minimum. Preserve the full 42 px hit area. At minimum size use depth ordering and brightness rather than shrinking further.

![Chromium comparison at desktop and compact sizes, including the far side at 1× and 2×](0004-markov-workflows/07-chain-fidelity.png)

Advance the lit node only on observed step changes. It indicates activity, not a percentage. Freeze it when evidence is stale and show the observation time. A lost connection does not prove completion.

**Visibility decided.** Show the Agents card and Command symbol only during an active run, with a brief exit transition. On ordinary completion, slowly fade both out together. On an exception, keep both visible for 30 seconds after completion, then apply the same slow fade. Use the recorded completion time so a refresh never restarts the linger. Honor reduced motion with a static symbol and no animation while keeping the exception interval. Preserve the receipt, digest and any open detail view in Schedules.

**Data boundary.** Offline receipts already identify schedule, slot, run, phase, revisions, result hash, per-target changes, gaps and exceptions. Derive previous result from the last receipt. A future local observer must add actual start/end timestamps, step ID, distinct completed target count, total and observation time. Deduplicate keyed completions and reject older sequences. Without fresh progress show “Checking · progress unavailable”. The mockup's 7/12 is illustrative. Never infer progress from elapsed time or import console text.

## 8. Ownership

Markov PR #9 implemented the [SSH step brief](0005-markov-step-connections.md). CC-dev pinned merge 63759e9. The active list on December 16 at schedule revision 16 contains ten PRs. A first comparison would use ten fixed GraphQL queries, estimated at ten points, subject to provider accounting. No live comparison is authorized by this plan.

## Schedules list and detail · approved 2026-12-16

[Before and after on desktop](0004-markov-workflows/08-schedules.png) · [Phone drill-down](0004-markov-workflows/09-schedules-mobile.png). Both show illustrative results.

Keep one chronological list with shared name, timing, next run, status and last result columns. Show a text kind label even without color. Agent rows show the harness, model (or default), host and prompt preview. The six-link chain marks Markov rows with profile, version, target count, execution and read hosts. Show quiet, routine, exception and coverage gap counts. Always surface gaps alongside exceptions. A failed read cannot look quiet.

An agent opens its prompt, launch history, saved replies and conversation when available. A workflow opens its watch list, notification rule, receipts, step output and digest with exceptions first, incomplete targets next and routine changes below. No model, prompt or agent controls. Preserve the old watcher's history. Before cutover only the agent runs. After approval pause it before enabling Markov, show both adjacent with explicit status, and reverse that order on rollback. Never run both timers together.

On phones use stacked rows with kind and status on top. Tap through to detail and then a single-column receipt. Preserve scroll and selection on Back. jtanner chose one mixed list with a labelled Markov marker and kind-specific details. Keep the fallback visible.
