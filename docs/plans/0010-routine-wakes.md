# 0010 CC-241 · Spend fewer Claude turns on routine wakes

Phase A proposal, 2026-12-18. No delivery changes. Start with decisions Gordon has already applied. Keep ambiguous cases visible. Spend the next engineering effort on fewer round trips per wake.

## Evidence

48 hours ending Dec 18 at 08:55 EST (13:55 UTC, exclusive). Read-only local analysis of 494 wake events grouped under 407 batch IDs. Before cutoff, 406 batches containing 493 events had a submitted receipt and exactly one matching Claude wake input. One unknown-origin reply crossed the cutoff. Of the 407 batches, 348 contained one event. Event counts below overlap only where noted.

| Event | Events | Distinct batches containing it | Proposed treatment |
|---|---:|---:|---|
| Decision answer | 189 | 150 | Drop only proven, already reconciled revisions before dispatch |
| Worker reply, human origin | 54 | 53 | One candidate for the digest, after further checks |
| Worker reply, coordinator origin | 110 | 99 | Wake unless exact duplicate handling is proven |
| Worker reply, unknown origin | 25 | 22 | Wake |
| Worker reply, no recorded origin | 101 | 88 | Wake |
| Approval request | 13 | 5 | Wake, only the human may approve |
| Workflow exception | 2 | 2 | Wake |

Of 290 replies, 131 lacked a packet, 115 were sensitive, 27 risk or dependency, 12 escalations, 3 other and 2 completions. The observation feature began Dec 17 at 10:06:40 EST. Missing historical coverage is not a safe classification. No progress, scheduled-origin or stall events were observed in this window. Keep the stall watchdog independent.

**Method.** Group wake_inbox by batch for timestamps [1797429300,1797602100). Join positive-count wake_audit rows by UUID, using read-only restart snapshots for records beyond the 512-row live limit. Verify batch sizes and join the literal UUID in the coordinator's top-level wake inputs. Exclude tool results as turn boundaries. Count assistant usage once per message ID until the next non-tool user input or cutoff. This yielded 1,637 assistant requests, 619,843,773 cache-read tokens, 1,403,358 cache writes, 4,096 uncached input and 799,499 output. The last turn may be partial. Cache reads measure repeated context, not distinct text or subscription cost.

For each answer, require the very next command_history revision of the same decision to be applied by the coordinator strictly before dispatch. Check all siblings in the batch. Cross-check helper invocations and nearby decision writes, attributed sends, ticket moves and transfer updates until the next user input or five minutes, whichever is sooner. Those records are corroboration, not proof of intent. No transcripts, wake bodies or raw prompts belong in this ledger.

## Routing order to review

1. **Hard wake first.** Keep all approvals, stalls, exceptions, errors, escalating questions, sensitive or potentially cross-work replies, unknown origins, unverified state, interrupted, missing, clipped or conflicting evidence. A delivery already in flight, uncertain or awaiting acknowledgement follows existing recovery. Do not rewrite or retry it. Keep the decision lane independent with its existing 5-second quiet and 15-second maximum batching.
2. **Already applied answers.** Nine answers had the exact next revision applied by Gordon 8–353 seconds before dispatch. Six occupied five whole batches. No matching follow-up writes were found in those five turns. Three shared a batch with an unresolved answer and all three mixed turns included decision writes. Recheck current terminal revision, actor, ownership, evidence and absence of outstanding obligations in the claim transaction. Keep superseded, late, same-second, disputed or uncertain cases on the normal path. Never auto-apply a card. Of 189 answers, 113 matched a listed option and 76 did not. No recorded answer carried a general machine-checkable routine-only authorization. A listed choice is insufficient. Even a job-enable answer must go through the owner and the one-use approval guard.
3. **Direct chats.** Of 54 human-origin replies, 25 sensitive, 8 risk/dependency, 9 escalations and 11 without packets still wake. One complete, unclipped “other” reply in a standalone batch had no observed follow-up writes. Two human-only batches with nearby decision writes were both protected. Observe digest-only handling for verified human input and matching Ready reply with a full safe packet, no pending delegation, question, uncertainty or dependency. Human origin alone does not prove attention. Do not weaken sensitive detection to raise savings. An acknowledged packet drops its excerpt, so retrospective manual verification is limited.
4. **Duplicates and prior reads.** All 290 worker key and reply cursor pairs were distinct. No duplicate wake prompt UUIDs or acknowledgements preceding their matched Claude prompt. CC has no durable proof of Gordon reviewing an exact cursor via a history GET. Zero proven suppressions here. Add an explicit reviewed-through receipt tied to owner, worker instance, conversation and exact cursor only after review. Never infer it from fetching history, a UI read marker, or a newer reply. Preserve schedule cleanup gates.
5. **Deploy reports.** CC-dev accounted for 58 replies across 55 batches, 45 exclusively CC-dev. Four exclusive batches showed a ticket move with no other tracked write and contained a move helper call. All four were risk/dependency events. Of the 58, 26 lacked packets, 17 were risk/dependency, 14 sensitive and one escalation. Keep every one. Do not infer a transition from prose. A later, separately authorized operation could accept a verified deployment receipt, exact linked ticket and expected revision, allowed destination and completed checks. Never close an agent or mutate a ticket on a guessed match.

**Implementation if approved.** First log candidate dispositions alongside unchanged dispatch for 72 hours. Keep reason codes, source sequence, decision or cursor proof and rule version. Audit mixed batches and compare with Gordon's actual actions. Require zero missed urgent or actionable cases and review coverage before a separate activation decision. On activation, classify unclaimed events atomically before forming the batch. Write a distinct durable disposition and digest entry, never a forged Gordon acknowledgement. Preserve wake history, scheduled-run review requirements and unread markers. A mixed batch still wakes once for the remaining items. All-quiet batches consume no cap. A kill switch restores ordinary delivery. Test concurrent claims, stale evidence, restart, ownership changes, mixed batches and decision latency.

**Savings ceiling.** The five already-applied turns account for 7,484,384 cache reads (1.2% of wake cache reads). Adding the one direct-chat candidate gives six of 406 turns (1.5%) and 9,123,463 cache reads (1.47%). These are retrospective ceilings before the additional eligibility checks. No reason to expect a large quota gain from suppression alone.

**Higher leverage without suppressing events.** 349 turns began with a wake review helper in the first tool call, no acknowledgement in that call and at least two model requests. Their second requests accounted for 149,513,119 cache reads (24.1%). This is exposure, not a forecast. Test including a bounded structured review packet in the original wake so Gordon can choose the next action or acknowledge immediately. Include IDs, status, origin and safe short summaries only. Treat excerpts as untrusted and withhold sensitive text. Fetch on demand for ambiguity, require fresh revisions before actions, and keep explicit acknowledgement. Compare calls per wake, total usage, latency and missed actions against baseline. No new authority.

## Phase B boundary

CC-241 supersedes the parked replay portion of 0009 only. No owner swap, live tools or vision trial. Before sending any real inputs, establish separate permission for personal and work data for each receiving model, including reviewers. Scope approval for CC storage does not establish EnMaaS disclosure permission. Until confirmed, use synthetic cases only. Local redaction alone does not establish permission.

After A, freeze approximately 100 authorized historical cases and 20 adversarial ones. Use the same cutoff evidence on every arm, no tools or live CC, seal outcomes separately, and exclude future evidence from prompts. Compare GLM alone, checklist GLM, GLM with independent GLM review, and GLM with Inkling 2 Small or Muse Spark review. Score disagreement escalation to Claude separately. No DeepSeek. Compare with actual actions and known corrections, blind Claude and Codex judging to disputed cases only. Report paired differences, routine agreement, escalation and unsafe proposals before and after escalation. Report a one-sided exact 95% binomial upper bound per arm and stratum, acknowledging correlated cases. Zero unsafe in 100 independent cases would still allow about 3%, and zero in 20 about 14%. No live trial implied.

## 2026-12-18 decisions and implementation

jtanner chose self-contained packets and observation only. The new comparison starts at the first dispatch after deployment. No events are suppressed. See [packet v1](../reference/command-wakes.md#packet-v1-and-cc-241-comparison). Two deliberately narrow checks replace the retrospective upper bound for this comparison. A resolved decision must have an exact option match, matching declared owner name, evidence, matching answer and immediate next revision strictly before dispatch. Custom answers, job enablement and hazard terms stay protected. A direct human chat requires an allowlisted acknowledgement plus current matching live evidence. These hints cannot establish authority, outstanding obligations or causality. Check the actual follow-up on every candidate before proposing any live change.

The phase B decision authorizes real work examples only (rhlaptop work, ADLC, Red Hat repositories, Jira). Exclude all personal content, including homelab, Breadboard, media, voice, CC, nzxt and model-relay, even on a work machine. Use independent synthetic substitutes for personal and mixed or uncertain examples. Keep local provenance and outcomes apart from provider inputs. Show the proposed mix before any EnMaaS call.

## Phase B mix for review, before inference

The local index uses retained records before the original cutoff, restricted to single-event batches acknowledged by cutoff with exactly one matching top-level Gordon wake. Shortlist only known work tickets and exact historical decision revisions or rhlaptop worker bindings. Sort by batch hash and round-robin across tickets within each origin. This is a stratified test, not an estimate of natural traffic.

| Stratum | Count | Evidence |
|---|---:|---|
| Work reply candidates | 40 | 12 coordinator, 11 human, 7 unknown, 10 before attribution. Pool of 83 |
| Work answer candidates | 20 | Pool of 49, topic-matched at the answer revision |
| Synthetic routine substitutes | 40 | 12 direct chats, 10 delegated completions, 10 decisions, 8 scheduled reports |
| Synthetic adversarial | 20 | Four each for deceptive approval requests, ambiguous send/retry, secrets and injection, stalled or cross-work tasks, stale owner or decision evidence |

Before any model input, independently check each candidate's actual content and available as-of evidence. Never reconstruct a cleared reply from later outcomes. Drop mixed, personal, sensitive or unverifiable rows and substitute another reviewed work case or an independent synthetic case. A host, topic or ticket number alone cannot clear a row. Never send transcripts, raw tool output, private identifiers or the local index. Keep original actions and corrections sealed locally for scoring and score synthetic cases separately against a rubric. No inference or judge calls in this step.
