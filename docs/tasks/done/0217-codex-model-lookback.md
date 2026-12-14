# Task 0217 · Codex model lookback

Claimed Dec 14 by CC-dev. CC-178 has a recent usage event but its turn context lies beyond the 1 MiB tail. Recover only native model metadata, bound reads and reuse idle cursors.

Read the latest complete turn context independently of token events. The read-only extractor on corsair found the model after 3 MiB and both unchanged samples read zero additional transcript payload. 13 token extractor tests passed. All 121 library tests, Clippy and formatting passed. Not deployed.
