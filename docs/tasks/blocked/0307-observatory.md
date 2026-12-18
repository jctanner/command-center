# 0307 Observatory collection and coordinator job plan

Plan 0008 submitted for review. Existing PR-watch route verified with read-only checks. No changes to pilot, review time, fallback, credentials or remote service. No collector POST.

The PA investigation skill and notes point to the laptop's loopback API. Observatory src/backend/app.py includes the collector router without auth dependencies. routers/collector.py returns 202 on task creation before collector/scheduler.py acquires the process-local lock. No API key requirement found. Live status returned seven pipeline rows with no busy or run ID. The current API cannot attribute an outcome to our request. Await the lifecycle decision before enabling.

Staged an owner-only paused draft under .local/0307/paused.json with the verified Markov pin, endpoint and source hashes. No live row. The current dispatcher only knows PR watch. Five preview slots on Dec 17 EST at 17:47 through 21:47. See workflows/observatory-collect for the strict prototype. Six Python tests and both pinned Markov CLI loopback tests passed, including jump, exact program stdin, private digest and existing PR regression. Next step is human review of 0008 and the service contract.

2026-12-17. jtanner chose one-use Command decision approval for enablement. Job definitions and Observatory lifecycle remain open. No schedule activation authorized.
All three choices settled. See docs/reference/observatory-collector-contract.md. Registration waits on the upstream fix and verification.
