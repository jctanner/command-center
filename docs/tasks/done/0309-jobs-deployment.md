# 0309 Quiet deployment of managed jobs

Deploy tested release with unverified Observatory catalog, no job registration, preserving active worker sessions and pilot. Notify Gordon before and after warm restart.

2026-12-17. Prebuilt release offline and used tools/restart_cc.py with the running environment and the 0600 preview-only catalog. Verified live wake owner and pre-notice completion, no pending wake batches or in-flight schedule claims at restart. Existing orphan mode-switch receipt left untouched. Four access paths returned health and jobs. tmux pane processes unchanged, transfer policy verified, live SSH agent retained. Verified cc_jobs.py list and nonmutating preview. No jobs registered, no remote collector call. PR watch increments revision on startup (hourly.rs), verified 12 to 13 with all eleven targets and next slot unchanged, pi fallback paused at 21.
Both verified coordinator ACP notices completed, including the all-clear queued behind a subsequent wake.
