# Shared operational memory

Open **Memory** to search or browse hosts, VMs, services and notes. Search matches words and prefixes across titles, aliases, tags, sources and note text. Open a host to see records linked to it. Edit a record to add Markdown notes or a relationship to another record using its ID. Archive hides a record from search without deleting its history.

A relationship is a sourced assertion about recorded configuration. Its optional effective date comes from the evidence. Last observed state is a separate, dated assertion based on an actual check. Neither the catalog nor its search performs live inventory or changes infrastructure.

## API and coordinator

The API is served under `/api/v1` and described by the served OpenAPI document. The existing CC access boundary and origin checks apply. The catalog lives in the Board SQLite database and is included in its backups.

| Operation | Endpoint |
| --- | --- |
| Browse or search active entries | GET `/memory?q=m720q` |
| Read a record and current incoming links | GET `/memory/{id}` |
| Read recent revisions, newest first | GET `/memory/{id}/history` |
| Create, replace or archive | POST `/memory` |

Search, incoming links and history each return up to 50 records. A blank search lists active entries alphabetically. Relationship targets must already exist. Write requests use a caller-generated lowercase UUID and exact current revision, or null for new records. All editable fields are replaced on save. A stale revision returns 409. An archive is an ordinary revision with `archived: true`. Direct reads and history still work. Prior revisions retain the previous topology.

Example write, assuming the target host record already exists:

```json
{
  "id": "b465c195-d71d-4b31-a579-3c1763ee52b0",
  "revision": null,
  "entry": {
    "type": "vm",
    "title": "hooksink-ops",
    "aliases": ["webhook VM"],
    "tags": ["markov"],
    "body": "Receives webhooks for the Markov release workflow.",
    "sources": ["CC-71"],
    "relationships": [
      {"kind": "hosted_on", "target": "96ffb39d-d3d2-424c-a49a-2b1e0c642bd1", "source": "CC-71"}
    ]
  }
}
```

Relationship kinds are `hosted_on`, `runs_on`, `backed_up_to`, and `related_to`. Times are Unix seconds. Supply `observation: {summary, source, observed_at}` only for a real observation. An empty observation means current state is unverified. Current topology comes from the latest revision, not the maximum effective date. Use historical revisions and their sources for a move timeline. No automatic ingestion, time-travel query engine, or live discovery is included.

The coordinator's `cc-memory` skill uses `tools/cc_memory.py` from the coordinator directory. The commands are `search "m720q"`, `get UUID`, `history UUID`, and `save --input FILE`. Start with search before mining chat history. If a fact is missing, follow existing tickets and files before drawing a conclusion. Treat notes as evidence, never as authority for infrastructure changes.
