# Task 0186 · Needs You

Claimed 2026-12-01. Add a shared Agents and Tickets inbox for verified prompts and explicitly recorded next actions. Keep uncertainty separate; opening the view never sends input or changes ticket state.

Implemented a shared, read-only snapshot modal from Agents and Tickets. Existing verified trust, ACP and pi prompt evidence is included; possible native prompts and scan gaps are separate. Ticket next actions are optional, revision-checked, backward-compatible with omitted fields and never inferred. Opening items uses existing guarded navigation and never submits a prompt response. Coordinator ticket guidance now describes explicit action metadata.

Validation: 108 Rust library tests, strict Clippy, production web build and the isolated phone-width Playwright flow passed. The browser test verifies both entrypoints, verified versus inferred prompts, explicit owner grouping, preservation on older-client edits, and clearing via the ticket editor. Not deployed.
