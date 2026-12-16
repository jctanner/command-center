# PR watch offline replay

Run from the CC checkout with a trusted local Markov CLI. No SSH, gh, glab, provider account or CC service is needed.

```sh
cargo test --offline --lib schedules::workflow
cargo build --offline --example pr_watch_replay --example workflow_output
MARKOV_BIN="$(command -v markov)" python3 -m unittest discover -s tests -p test_pr_watch_replay.py
```

Without MARKOV_BIN the Python test skips. It validates the YAML, runs six synthetic hours in private temporary directories, checks completed root status, JSONL completion identity and report permissions, then feeds the reports to CC. The fixture adapter reads fixture.json, fans out by target with concurrency two and writes report.json. Never use production inputs.

For previously generated normalized fixture reports, run `target/debug/examples/pr_watch_replay workflows/pr-watch/fixtures/profile.json report1.json report2.json`. The example starts fresh on every invocation. Supply 1–48 consecutive hourly reports at minute 05 New York time. The raw baseline and changed fixtures are Markov inputs, not normalized reports.

- The execution manifest fixes kind workflow, profile pr-watch, revision 1 and 1–64 synthetic target IDs mapped to ticket numbers. Omit notify for digest only. The exceptions option can journal one workflow.exception per slot with a configured test owner. Watch all alone does not enable it. The CLI uses an ownerless in-memory database and never delivers anything.
- A version 1 report has a Unix slot and rows keyed by target. Cap input at 256 KiB per report and 16 KiB for the manifest. Each row has either a typed failure or head and state plus checks, queue, reviews, comments and bots. Lists are complete snapshots. Missing fields or targets preserve prior known evidence and mark incomplete coverage. An old-head verdict alone leaves bot coverage unknown. No review prose or commands are accepted.
- The JSON output is an ordered set of schedule receipts. Each workflow object includes its UUID, schedule/profile revisions, normalized result hash, event_recorded and digest by target. Read changes for routine facts, exceptions for judgment calls and gaps plus last_complete for blind spots. An empty change list with gaps is not an all-clear. Only finished runs have complete coverage. Duplicate imports with matching identity and evidence return the original receipt. Conflicts and failed journal writes cannot advance the baseline.
- This verifies comparison and receipt semantics against fixtures. The separate [one-slot shadow](../../docs/reference/schedules.md#one-slot-markov-shadow) pins the SSH-capable CLI. Test it offline with MARKOV_BIN and CC_BINARY set to the two executables using python3 -m unittest discover -s tests -p test_markov_shadow.py. The fixture uses disposable loopback SSH servers and a fixed synthetic response. No production workflow can be created through this example.
