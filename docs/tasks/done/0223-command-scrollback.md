# 0223 Command scrollback
Claimed by CC-dev 2026-12-14. Scale recent chat with desktop height while retaining the compact layout and full History.

Reproduced the fixed 130px ceiling in Chromium. Above 900px desktop height, allocate half the added height to recent chat up to 38% of the viewport. [Validation](../../notes/2026-12-14-command-scrollback.md).
