# Task 0212 · Pi configured context capacity

Claimed Dec 10. Resolve missing capacity from the process-linked pi model configuration without guessing or exporting config secrets. Preserve native precedence and label the fallback.

Implemented exact provider/model matching in the native history transport, bounded config reads and capacity provenance in the API and UI. No config contents leave the host. No restart required for existing pi agents once CC is deployed.

Verified 12 Python extractor/contract tests, 9 Rust token metrics tests, formatting, Clippy and an isolated frontend build. Read-only p15 check matched 1,048,576 tokens from existing pi history and configuration. Not deployed or validated against the remote UI.
