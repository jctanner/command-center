# 0317 CC-238 Decision notice lifetime

Reconcile the Command save notice with the latest decision and verify automatic dismissal after coordinator follow-up.

The five supplied decisions were applied in the API. The visible workspace already polled every 12 seconds, but the save confirmation was plain text independent of the refreshed list. Bind it to the saved ID, revision and status. Successful refresh now clears a changed or missing decision's notice and preserves unrelated chat warnings.

Reproduced both apply and supersede against shipped assets with the coordinator CLI writing to an isolated CC instance. Both tests failed before the change and passed after it. Each checks the pending notice through an unchanged poll and then verifies automatic dismissal without reload. The first full suite also exposed a detached color probe during a capacity redraw. Sample the same theme variable on the persistent meter container.

All 36 Command Playwright tests passed on rerun. Production build, quiet warm restart, unchanged tmux processes and staged asset checks on all four paths passed. PR watch, paused fallback and managed job preserved.
