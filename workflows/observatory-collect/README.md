# Observatory collection draft

Paused profile for plan 0008. No live scheduler binding yet. CC supplies the SSH host and user from its pinned route and substitutes the JSON-quoted collector.py source as stdin. The only remote command is /usr/bin/python3 -I - . Use the PR-watch CLI revision and SSH configuration lookup. Run in a new private directory per occurrence. Reject a changed endpoint, runtime or workflow hash.

The deployed API returns a pipeline list. On that shape the collector returns activity_unavailable before POST. Registration waits on the [lifecycle contract](../../docs/reference/observatory-collector-contract.md) and operator verification in the [managed job catalog](../../docs/reference/managed-jobs.md).

- GET /healthz and GET /api/collector/status?lifecycle=1 establish health and idle status. A busy service skips before POST.
- POST /api/collector/run?lifecycle=1 must return 202 with a started UUID or 409 with an explicit busy skip. Never repeat a trigger on ambiguity.
- Poll /api/collector/status?lifecycle=1&run_id=<uuid> at five-second intervals for up to the configured budget. Only the same run's terminal state confirms completion or failure.
- The private report contains outcome, reason, started, run_id and exception. Only exceptional incidents wake the coordinator. CC keeps the digest with the schedule run.

Offline checks from the repo root

```
python3 -m unittest discover -s workflows/observatory-collect
MARKOV_BIN=.local/0270/markov CC_BINARY=target/debug/command-center python3 -m unittest discover -s tests -p test_markov_shadow.py
```

The SSH test uses a forced fixture command to verify the program hash and return a synthetic busy report. It never contacts the service.
