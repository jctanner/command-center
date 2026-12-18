# 0308 Coordinator jobs

Implement plan 0008 with a reviewed catalog, one-use decisions and isolated validation. Keep Observatory unregistered and PR watch unchanged.

Implemented the named operation catalog, CLI, JSON contract, server-generated immutable enable card, one-use transactional application, job audit and recovery, independent bounded dispatcher, receipt digest, incident notifications, Schedules rendering and coordinator instructions. Cards expire for enablement after 24 hours. The original pilot is outside job management. The operator must verify the lifecycle contract before allowing even paused registration. Existing trust boundary applies to the human decision actor.

Validation on disposable fixtures

- cargo fmt --all --check, cargo build --offline and cargo clippy --offline --all-targets -- -D warnings passed.
- cargo test --offline --lib passed 183 tests with loopback enabled. Includes stale/declined/reused approvals, failed policy checks, singleton, interrupted claim and exception suppression.
- python3 -m unittest discover -s tests -p test_openapi.py passed 6 tests. Collector discovery under workflows/observatory-collect passed 6 tests.
- Pinned CLI and temporary two-hop SSH suite tests/test_markov_shadow.py passed both scenarios. Includes real preview/list/runs helper, live policy refresh in the fixture, rejected unlinked creation and a seeded disposable schedule with synthetic busy report. Approval path tested separately in Rust.
- npm --prefix web run build -- --outDir dist-next passed with existing CSS and chunk warnings. Six focused Playwright tests in schedules.spec.ts passed, covering collector digest at 390 and 1920 and mixed scrolling through landscape and desktop.
- No production deploy or registration. No live trigger or operator schedule mutation. See task 0307 for the outstanding external dependency.
