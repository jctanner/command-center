# Failed ACP restart

Added a guarded exact-session recovery for new Claude/Codex brokers. Already-failed older brokers cannot take the new atomic handoff and are rejected before mutation. The live coordinator was not touched. Recovering it is a separate operation.
