# 0290 Schedule scrolling

CC-dev · 2026-12-16. Reproduce desktop and touch scrolling read-only and verify overflow against isolated mixed schedules before warm deployment.

The pane grew to its contents inside a clipping workspace. Its own overflow never engaged. Set height to 100% and contain scroll chaining. Live read-only Playwright against 10 schedules measured zero movement before. After warm deployment the same wheel or swipe moved 655 px at 1440×900, 1814 px at 390×844 and 627 px at 844×390.

TypeScript/Vite and all 10 Schedules Playwright tests passed, including 30 mixed agent/workflow rows and 30 history entries at the three sizes above plus 1920×2160. Verified independent scrolling, final control reachability, width and list position after history closes. All four live paths healthy with tested bundle. Local tmux processes unchanged, Markov enabled, pi paused and drained. No production schedule edits. Evidence in .local/0290.
