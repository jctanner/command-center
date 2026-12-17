# 0285 CC-211 transfer folder policy

2026-12-16 New York. CC-dev. Change the existing cc210 pair to folder scope, keep endpoint and root pins, verify policy and warm restart. No file copies.

Removed only the two file pin sections from the private operator policy. Verified the remaining source and destination match configured hosts, roots and endpoint fingerprints. Saved the previous policy privately. Release policy check reported one route before and after RESTART.sh --no-build. Verified one folder pair and zero pins in the running backend's policy. All four access paths healthy, tmux unchanged, Markov timer active with pi paused. No transfers prepared or started.
