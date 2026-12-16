# 0248 Command capacity widget

CC-dev 2026-12-15. Compare 1920px and phone screenshots before and after, preserve chat width and detailed account visibility.

Replaced the toolbar button with a strip beside the composer, retaining the details dialog. Show the lowest fresh account reading for each window, explicit limits first on phones, and hatching for unavailable values. No backend or policy changes.

Verified npm --prefix web run build -- --outDir dist-next and 18 Playwright tests in tests/command.spec.ts against the release backend. Fixture captures in test-results/capacity-{before,after}-{1920,393}.png show an unchanged centered 800px composer on desktop and 301px remaining on phone. ./RESTART.sh verified four access paths and unchanged tmux processes. Confirmed the served JS includes capacity-strip. Reload open clients once.
