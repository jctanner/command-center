# 0307 Observatory collection and coordinator job plan

Plan 0008 submitted for review. Existing PR-watch route verified with read-only checks. No changes to pilot, review time, fallback, credentials or remote service. No collector POST.

The PA investigation skill and notes point to the laptop's loopback API. Observatory src/backend/app.py includes the collector router without auth dependencies. routers/collector.py returns 202 on task creation before collector/scheduler.py acquires the process-local lock. No API key requirement found. Live status returned seven pipeline rows with no busy or run ID. The current API cannot attribute an outcome to our request. Await the lifecycle decision before enabling.

Staged an owner-only paused draft under .local/0307/paused.json with the verified Markov pin, endpoint and source hashes. No live row. The current dispatcher only knows PR watch. Five preview slots on Dec 17 EST at 17:47 through 21:47. See workflows/observatory-collect for the strict prototype. Six Python tests and both pinned Markov CLI loopback tests passed, including jump, exact program stdin, private digest and existing PR regression. Next step is human review of 0008 and the service contract.

2026-12-17. jtanner chose one-use Command decision approval for enablement. Job definitions and Observatory lifecycle remain open. No schedule activation authorized.
All three choices settled. See docs/reference/observatory-collector-contract.md. Registration waits on the upstream fix and verification.

2026-12-18. Reopened for CC-234 after CC-222. Verify the lifecycle contract with GETs only. Prepare paused registration or preview, with no trigger or enablement.

CC-234 preview, December 18. Health and both lifecycle GETs on the configured jump route returned 200. Latest and exact UUID agreed on finished, running false and a duration of 975 seconds. The upstream agent separately reported a busy 409. No collector POST by CC-dev.

Raised the job budget ceiling to 1800 seconds. A single trigger-capable step is followed only by bounded, UUID-specific GET steps. A recognized 503 reports failed with database_busy or dispatch. Unknown results stay uncertain. Seven Python replay tests passed including a simulated 975-second run with one trigger. Three pinned Markov loopback tests passed including the continuation program hash, busy skip and PR-watch regression. All 184 Rust library tests passed with loopback access, after two sandbox socket denials. Formatting, offline build and strict all-target Clippy passed.

Isolated cc_jobs preview with a temporary verified catalog and no SSH executable yielded five Dec 18 EST slots from 08:47 through 12:47. Private files .local/0307/job.json and preview.json supersede the old draft. Preview has no job UUID. No production changes. Next deploy the revised runner, set lifecycle_verified in the operator catalog, and have Gordon preview again and create paused. Require the server-generated one-use approval before enabling.

2026-12-18 rollout. Warm restart after quiet checks. Four access paths healthy and tmux PIDs unchanged. Existing Markov watch targets and next slot unchanged, pi fallback paused. Verified the catalog with registration disabled first, then marked the pinned lifecycle verified. All four paths listed observatory-collect.v1 with registration allowed and no jobs. The live coordinator CLI preview matched the isolated definition hash. Gordon owns paused creation and the one-use enable request. No job, decision or collection created by this rollout.
