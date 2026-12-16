# 0271 CC-204 one bounded comparison

2026-12-16. jtanner authorized exactly one shadow for the revision 16 PR set. Verify equality immediately before claiming. Isolate CC state, disable unrelated workers, collect rateLimit.cost with each fixed query. No retries, production edits or cutover. Private evidence stays outside git.

**Result.** One claim at 14:40:42 UTC on December 16. The live API returned revision 16 and all ten repo, PR and ticket triples matched. The isolated build ran only the shadow worker, with cost included in each query. It stopped in 0.915 seconds with zero verified results. No matching-head comparisons possible. All ten rows were gaps and total points were unknown against ten estimated. No retry. Sent the result to Gordon. Temporary state removed. See [0272](0272-shadow-diagnostics.md) for the offline diagnosis.
