# 0007 Command communication journal

Accepted 2026-12-14. CC-dev.

The standalone Gordon study simulated messages. Command needs to attribute real sends and responses across durable native and remote broker transports without starting any turns. Keep a bounded, metadata-only SQLite journal alongside the outbox. Use explicit, untrusted process attribution and correlate existing observations by native input position or ACP turn UUID. Missing attribution stays invisible. Reuse inventory and history reads to avoid opening another remote stream per worker.

SSE viewers start at the tail. This prioritizes fresh motion and drops events during disconnection. Human unread cursors, messaging authority, durable delivery recovery and any future automatic dispatch remain separate. See [Command](../reference/command.md#gordon-communication-signals).
