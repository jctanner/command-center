# 0008 Opt-in coordinator review turns

Accepted 2026-12-14. CC-dev.

Use the existing Command event journal for sequenced wake evidence. In the same SQLite transaction project events into an independent inbox that survives animation retention and human read acknowledgements. Keep attempts and acknowledgements separate. Only the fixed review notice enters the coordinator conversation. Paused or missing owners never fall back to another process.

Use a dedicated idle-only broker action and a one-use native grant with durable outbox submission. Ordinary busy-time queues would let a stale automated notice slip past pause, a rate limit or a pending human prompt. A restart during an attempt leaves an uncertain batch for review. The shared trusted API has no role authentication. [Operation and limitations](../reference/command-wakes.md).
