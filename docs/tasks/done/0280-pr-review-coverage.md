# 0280 CC-204 Markov watcher review coverage

2026-12-16 · Comparison for the watcher migration following [task 0273](../done/0273-second-shadow.md). No change to the active watcher or shadow scope.

- [x] Collect every review page or verify equivalent coverage with GitHub's latest opinionated review connection, including pagination of reviewers. Flag incomplete coverage instead of reporting absent approvals. Reassess the read budget before expanding the query.
- [x] Ignore unsubmitted PENDING drafts. Compute the latest submitted state by reviewer and preserve the latest opinion separately from later comments. Report aggregate reviewDecision independently. Preserve commit associations and handle dismissal explicitly.
- [x] Add a synthetic offline regression for epic-creator #84 with more than 111 reviews. Per Gordon, jctanner submitted APPROVED review 6371899698 at 13:14 UTC on c9843fe and separately has PENDING 6380404740. Exercise a page boundary, a newer draft, missing pages and divergent aggregate status. The approval must survive the draft and must not be attributed to a newer head.
- [x] Verify replay and digest behavior with no provider writes or live schedule changes.

The watcher incorrectly reported only the draft. Pagination and masking are suspected causes, still to be distinguished.

## Agreement log · UTC 2026-12-16

| Shadow | Reference | Observations | Runtime | Reported points |
|---|---|---|---:|---:|
| 0273 A/B | revision 16 | 10 each, 4 comparable heads, incomplete reviews | 7.686 / 8.187 s | 10 each |
| 22:03 | rev 20, 21:05 report | 9 open/green plus separate merged #77. Two reported matching heads (#5, #17). #84 contradicts missing-approval claim. | 10.961 s | 11 |
| 22:10 | rev 20, 22:05 report | 9 unchanged heads across reads, all open/green. #84 matched explicit head, both approvals, outstanding request and comment ID. Known aggregate suppressed. | 8.241 s | 10 |
| 22:18 | rev 20, 22:05 report | 9/9 unchanged across all three reads, source URLs verified. #84 only explicit matching head. No repeats or gaps in scoped facts. | 8.744 s | 10 |

Only count matching head prefixes explicitly present in agent reports. On #84 the second page resolved 113 records including a draft, leaving 112 submitted. The 20:59 comment and 20:21 approval already existed in both snapshots and were outside the second run's 70-minute lookback. The agent carried them forward from its prompt. No new event between passes. On #77 the previously observed head is merged and silent. The current nine differ from the old ten, so the private harness validated all nine triples before either run. Old list check stopped before IO. No production change or provider mutation. See schedules reference for limitations.

Validation: cargo fmt, cargo test --offline --lib (161 passed with loopback allowed), cargo clippy --offline --all-targets -- -D warnings, reader/replay (6), disposable SSH loopback (1), pinned Markov 63759e9. No claim of semantic summary parity.

Offline window replay of normalized snapshots at synthetic 21:05 and 22:05 slots recovered the #84 approval and PR comment, and #17 commit and opening comment in the initial overlap. The second slot repeated none of them. This checks window semantics, not what was observable at either historical instant. The three new comparisons span 15 minutes, not three independent hourly cycles. 31 points including #77. Two older ten-target reads are separate evidence.
