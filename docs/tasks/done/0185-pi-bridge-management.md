# Task 0185 · Pi bridge management

Claimed 2026-12-01 by CC-dev. Add fixed-payload, revision-checked bridge installation and status to Machines and teach the coordinator the same guarded API. No live install, reload or restart during development.

Implemented default-home inspection and checksum-guarded installation in Settings → Machines and versioned REST. A receipt is recorded before sending the bundled source; fixed destination, owner-controlled directories and an expected digest gate atomic publication. No arbitrary source/path, automatic retries, or live process changes. Live heartbeat verification remains in Agents. Added cc-pi-bridge and entrypoint links for the coordinator.

Validation: Rust library suite (108 tests), strict Clippy, production web build, two Python helper tests and a Playwright case covering cancellation, real install in an isolated default home, receipt recovery, duplicate refusal, and stale-hash protection. No live machines or agents changed. Not deployed. Custom pi homes remain manual.
