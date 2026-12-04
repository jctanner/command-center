# ACP provider limits

[Task 0207](../tasks/done/0207-acp-provider-rate-limits.md) fixes [bug 0069](../bugs/fixed/0069-acp-provider-limit-reported-as-failure.md). Explicit rate-limit evidence is distinct from a genuine ACP error. The broker holds follow-ups without replay and the UI reports the reset if known. Fixture testing passed. No live action or deployment.
