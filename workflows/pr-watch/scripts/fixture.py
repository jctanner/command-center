"""Synthetic provider only. Never load a provider client or run a command."""
import json
import sys


def normalize(pr):
    row = {"target": pr["target"]}
    if "error" in pr:
        row["error"] = pr["error"]
        return row
    row.update(head=pr["headRefOid"], state=pr["state"].lower())
    for field in ("checks", "queue", "reviews", "comments", "bots"):
        if field in pr:
            row[field] = pr[field]
    return row


if sys.argv[1] == "snapshot":
    with open("fixture.json", "rb") as f:
        raw = f.read(262145)
    if len(raw) > 262144:
        raise ValueError("oversized fixture")
    data = json.loads(raw)
    if not 1 <= len(data["items"]) <= 64:
        raise ValueError("expected 1 to 64 observations")
    print(json.dumps(data))
elif sys.argv[1] == "normalize":
    print(json.dumps(normalize(json.load(sys.stdin))))
elif sys.argv[1] == "assemble":
    rows = [json.loads(item["readings"]["stdout"]) for item in json.load(sys.stdin)]
    print(json.dumps({"version": 1, "slot": int(sys.argv[2]), "rows": rows}))
else:
    raise ValueError("unknown fixture operation")
