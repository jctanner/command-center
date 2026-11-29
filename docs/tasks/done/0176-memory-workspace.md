# Task 0176 · Shared operational memory

Claimed 2026-11-29 by CC-dev. Build a searchable typed catalog with notes, sourced relationships and revision history. Give the coordinator a documented read/write workflow. Validate with disposable m720q-style fixtures.

Completed 2026-11-29. Memory is a top-level workspace with four entry types, aliases, tags, notes, sources, and revision-checked CRUD via create, replace and archive. SQLite FTS indexes active entries. Current incoming relationships and revision snapshots answer present and historical placement questions. Dated observations are separate from recorded topology. The UI and coordinator CLI use the same REST contract. Added cc-memory and linked it from the coordinator role, inventory, coordination, ticket and launch skills.

Validation: frontend build, Rust formatting, Clippy and all 105 library tests passed. A Playwright test against an isolated backend exercised the actual coordinator CLI, found both fixture VMs by host alias, cited CC-71, distinguished unobserved status, moved a VM through the compact UI and recovered the original placement from history. Five skill validators passed. No production writes, restart or deploy. Saved restart helper changes remain separate.
