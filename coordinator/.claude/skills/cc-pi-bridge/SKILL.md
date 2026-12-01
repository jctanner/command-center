---
name: cc-pi-bridge
description: Inspect or explicitly install and update Command Center's passive native pi bridge on a configured machine. Use for missing native pi history or unknown status, not ACP.
---

Read repository-root `docs/reference/pi-bridge-management.md`. The bridge on disk and the heartbeat of a running pi process are separate evidence. A current default-home install does not prove a running process loaded it, especially when `PI_CODING_AGENT_DIR` is overridden.

Use the existing CC REST client. From the coordinator directory use `PYTHONPATH=tools`, construct `BoardClient` with the configured trusted CC URL, and resolve an unambiguous machine ID from `cc.get("hosts")`. Read `route = cc.route(host_id, "pi-bridge")` and `review = cc.get(route)`. Report `pi_home`, destination, and missing/current/outdated status. Don't print process environments or inspect credentials.

Only install or update when explicitly asked for the exact machine. Review the destination and both hashes, and make clear an update replaces the existing extension at that location. Stop if the relevant process uses a custom pi home. Do not use arbitrary uploads, direct SSH/SCP, or a path guessed from another host. If the file is current, no write is needed.

Allocate and privately retain a new UUID before the single POST. Use `cc.mutate("POST", route, {"id": install_id, "connection_revision": review["connection_revision"], "destination": review["destination"], "expected_hash": review["installed_hash"], "bundle_hash": review["bundle_hash"]})`. If the result is lost or uncertain, read `cc.get(route + "/installs/" + install_id)` and inspect current status. Never automatically retry or replace the UUID. A verified receipt confirms the file on disk only.

Tell the human the exact machine/session/window/pane where they can enter `/reload` while idle. Never send it, restart or close the agent, or rerun earlier work. After the human reloads, check that the queue item's `activity.source` is `"pi_bridge"` (verified live bridge evidence; there is no top-level `pi_bridge` response field, and its absence is expected) and separately confirm the conversation is process-linked. Don't choose a history by recency. Report remaining gaps separately from disk installation.
