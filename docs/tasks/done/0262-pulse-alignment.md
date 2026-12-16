# 0262 Align transcript and composer

CC-dev. Compare transcript and composer edges across 4K, scaled and split windows. Verify and deploy.

Observed a 243px offset on 3840, 3072, 2560 and 1920px windows. Shared transcript and input gutters now keep the column fixed, including reduced widths on constrained layouts. Desktop orbit uses the same center. Frontend build and 12 focused Playwright checks passed. Regression compares both edges at 13 widths before, during and after Pulse. Deployed static assets with atomic entry page replacement. Rechecked live ACP at twelve widths including 3840×2160 and 125%/150% effective viewport sizes. Capture-only dashed outline marks the transcript, with chat text obscured.
