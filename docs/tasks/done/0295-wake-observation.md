# 0295 Observe wake routing and design coordinator handoff

CC-dev, Dec 17. Observe direct-chat and progress candidates without suppressing or changing wake eligibility. Evaluate risk and shared-work signals first. Compact review includes only bounded untrusted visible assistant prose. Avoid copying excerpts to attention state or prompt, clear pending excerpts on review. Give Gordon the comparison at the first normal batch after 72 hours and flag nearby writes for manual verification. No automatic cutover. See plan 0007 for handoff design only.

Passed cargo fmt --check, Clippy all targets with warnings denied, 175 Rust library tests, 40 Python history fixtures, two preview and two coordinator helper tests, TypeScript/Vite release build, seven release Playwright tests including fake ACP and native histories, both wake lanes, preview and phone warning. No live input or synthetic production events.

Warm release of 2156c26 and 03258ab after the 15:05 UTC pilot finished. Four paths healthy, tmux processes unchanged, loaded SSH agent and one transfer route retained. The Markov timer remained enabled and the pi fallback paused. Policy revision 6 unchanged, Watch all on, 15-second worker batching and cap 60. Live decision batching reports five seconds.

Gordon caught an argparse dispatch regression in the new comparison helper. Corrected the command attribute, ran all three entry points via runpy against a mocked client and verified comparison against live CC. The inbox was empty during verification. No live acknowledgement, policy change, forced wake or compaction. The 72-hour observation starts with the first eligible reply.
