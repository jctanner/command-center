# Task 0195 · Independent model evidence

Claimed 2026-12-01 for CC-125. Preserve linked Claude and active-branch pi model evidence when usage totals or context are incomplete. Do not infer a model or context limit.

Claude now reads a bounded changed-file tail for independent last-reported model evidence while usage catches up. Pi keeps a bounded rolling metadata index and traverses only the proven active branch. Gaps, incomplete scans, caps and ambiguous evidence still do not fill in token totals or context. Existing card identity, provider and association checks remain in place.

Validation: 112 Rust library tests, strict Clippy and 10 Python metrics tests passed. New cases cover oversized Claude entries, partial records and sidechain rejection, model survival across unavailable totals, cache reset, and pi branch/cap behavior. No live agent changes. Not deployed.
