# 0240 Command toolbar sizing
Claimed 2026-12-15 by CC-dev. Compare desktop and mobile screenshots and button metrics before and after deployment.

Moved wake status and last wake from a second button line to adjacent text. Live Chromium captures in ignored .local/wakes-button/ at 1440×900 and 390×844. Desktop height changed from 46.5 to 36 CSS px with 7px 11px padding and 13px font. Phone changed from 41 to 36 with 5px padding and 12px font. Wakes and Decisions are both text-only. Verified all 12 Command browser cases, reran focused toolbar assertions after adjusting mobile selector width, and passed the frontend build. Guarded restart verified four access paths and unchanged tmux processes. Measured and inspected both deployed after screenshots.
