# 0310 Watch validation and receipt diagnostics

Reject invalid note characters before submission. Preserve server errors and distinguish a refusal from a lost response. No live watch changes.

The note restriction is shared with the operator policy. Kept the allowed character set, added preflight validation with a comma example, documented the set in the skill, CLI and reference. Surface bounded printable server error details, explain 400/422 rejection and receipt 404, and retain inspection guidance for uncertain delivery. No server or live watch mutation.

Validation passed with python3 -m unittest discover -s coordinator/tests (20 tests, including four watch regressions), add --help inspection and git diff --check. Effective on next helper invocation.
