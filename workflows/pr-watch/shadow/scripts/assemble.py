"""Assemble only normalized facts from this run's keyed fan-out."""
import json
import sys

rows = [json.loads(item["readings"]["stdout"]) for item in json.load(sys.stdin)]
print(json.dumps({"version": 1, "slot": int(sys.argv[1]), "rows": rows}))
