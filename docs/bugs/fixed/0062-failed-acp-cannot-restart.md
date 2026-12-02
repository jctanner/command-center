# Bug 0062 · A failed ACP broker cannot use Restart

The coordinator broker stayed Failed after Claude login was refreshed separately. It had no pending queue or running commands, but the guard required Ready even for an explicit exact-session restart.
