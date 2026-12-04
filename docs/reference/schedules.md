# Scheduled agents

Open **Schedules → New schedule** to set a name, machine, absolute project directory, harness and prompt. A run starts a fresh native agent in a detached tmux session. It appears in **Agents** through normal discovery. Schedules don't require a ticket, resume existing conversations, switch agents to ACP, install anything, or approve trust prompts.

- **Recurring** uses five cron fields: minute, hour, day of month, month and day of week. For example, `0 9 * * 1-5` runs at 9 a.m. Monday through Friday in the chosen IANA timezone. Preview shows a description and the next five actual dates.
- **Once** takes a date and local time in the chosen timezone. Ambiguous or nonexistent times around daylight-saving changes are rejected. It pauses after its occurrence is claimed, even if the launch fails.
- **Singleton** is independent of recurrence and defaults on. If an earlier run of the same schedule is still active or cannot be proven finished, the due occurrence is skipped. A disappeared or unreachable endpoint does not prove a run finished.
- **Enabled** is off for new schedules. Turn it on to authorize that exact scheduled launch configuration. Edit and disable a schedule to pause future runs. Pausing does not stop a running agent. Re-saving an edited machine configuration explicitly binds the schedule to that endpoint.
- **Run history** shows the latest 50 receipts, including skips, failures and uncertain launches. A launch receipt means CC started the pane, not that the harness finished its task. Use Agents for live state and trust requests.

The scheduler runs in the CC backend and requires it to be running. It advances to the next future slot rather than replaying each missed occurrence. A due slot more than 90 seconds old is marked missed. Each occurrence is claimed durably before launch and never replayed after a failure or restart. For an uncertain receipt, inspect the original launch ID before taking any further action.

The OpenAPI contract documents `GET/POST /api/v1/schedules`, `POST /api/v1/schedules/preview` and `GET /api/v1/schedules/{id}/runs`. An API write takes a UUID and exact revision when editing. Schedule prompts persist with the schedule in CC's local Board database, so don't put credentials in them. Coordinators must not create or enable schedules from inventory findings or ticket status alone.

## Run now and retire

**Run now** starts one fresh agent on explicit confirmation, even when the schedule is paused. It uses the saved prompt and launch settings, honors singleton protection, and does not change the next slot or enabled state. A manual and automatic run share the same singleton checks. For a non-singleton schedule, both can launch if they are due around the same time. The history identifies manual receipts.

**Retire** turns off future automatic and manual runs permanently. The schedule and receipts remain available. A run already dispatched is not cancelled and a running agent is not closed.

For a human-requested manual run, POST `/api/v1/schedules/{id}/runs` with `{"id":"MANUAL_RUN_UUID","revision":CURRENT_REVISION}`. Save that UUID before sending. Inspect `GET /api/v1/schedules/{id}/runs/{run_id}` if the response is lost. A receipt that is absent or still claimed does not justify a retry. For retirement, POST `/api/v1/schedules/{id}/retire` with the exact current revision, then read the schedule to verify the state. No automatic retry.

A one-time singleton with a recorded successful launch is **Completed**. Its Run now and Retire controls are disabled, and the API rejects new requests for either action. If Run now completed it before its automatic slot, that slot cannot launch it a second time. A failed or missed attempt alone does not mark it complete. Recurring singleton schedules still prevent overlap rather than limiting the schedule to one run.

## Schedule overview and run history

Rows show the cadence, next run and latest recorded occurrence. Open **Details** for machine, harness, project and raw timing. **Run history** opens a full-height view on phones. A **Launched** receipt does not mean the task completed. **No longer active** means the scheduler observed the earlier launch exit or disappear, not that it succeeded.

**Open agent** rechecks the receipt's endpoint, launch identity and original pane, then opens the verified process in Agents. An unavailable or replaced process is not opened and no terminal is attached.

**Pause** stops future timer runs without re-binding the machine or stopping existing agents. It uses `POST /api/v1/schedules/{id}/pause` with the current revision. Use Edit to enable the schedule again. The list API includes `cadence` and `latest_run`, which is null if nothing has run yet.
