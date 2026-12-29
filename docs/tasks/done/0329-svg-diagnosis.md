# 0329 Diagnose missing presentation graphics

Codex claimed 2026-12-21. Compare the current deck structure with static preview output. A local source count found 14 ordinary embedded WebPs and 11 embedded SVG image elements. Chromium with network requests blocked applied the current HTML preview sanitizer options to the new source without executing file scripts. All 25 articles and 14 ordinary images remained. All 13 SVG elements were removed. The prior 0328 check covered an earlier revision. No renderer or source changes.
