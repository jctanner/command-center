# 0280 CC-204 Markov watcher review coverage

2026-12-16 · Backlog for the watcher migration following [task 0273](../done/0273-second-shadow.md). No change to the active watcher or shadow scope.

- [ ] Collect every review page or verify equivalent coverage with GitHub's latest opinionated review connection, including pagination of reviewers. Flag incomplete coverage instead of reporting absent approvals. Reassess the read budget before expanding the query.
- [ ] Ignore unsubmitted PENDING drafts. Compute the latest submitted state by reviewer and preserve the latest opinion separately from later comments. Report aggregate reviewDecision independently. Preserve commit associations and handle dismissal explicitly.
- [ ] Add a synthetic offline regression for epic-creator #84 with more than 111 reviews. Per Gordon, jctanner submitted APPROVED review 6371899698 at 13:14 UTC on c9843fe and separately has PENDING 6380404740. Exercise a page boundary, a newer draft, missing pages and divergent aggregate status. The approval must survive the draft and must not be attributed to a newer head.
- [ ] Verify replay and digest behavior with no provider writes or live schedule changes.

The watcher incorrectly reported only the draft. Pagination and masking are suspected causes, still to be distinguished.
