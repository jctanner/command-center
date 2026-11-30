# Task 0181 · Coordinator Schedules skill

Claimed 2026-11-30 by CC-dev. Make the deployed Schedules API discoverable and give the coordinator tested examples for preview, history and explicit human-authorized writes.

Added the cc-schedules skill and linked it from coordinator entrypoints and the immediate-launch skill. The documented Python client successfully read the deployed OpenAPI contract, hosts and schedules, and returned five runs from the cron preview. No schedule was saved or enabled, and no agent was launched.
