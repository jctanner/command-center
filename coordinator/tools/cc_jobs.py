#!/usr/bin/env python3
"""Manage reviewed Markov jobs. Never accepts approval text or executable source."""
import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from uuid import UUID, uuid4

from cc_read import Client, MAX_RESPONSE, ReadError


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--url", default=os.getenv("CC_URL", "http://127.0.0.1:8080"))
    cmds = cli.add_subparsers(dest="action", required=True)
    cmds.add_parser("list")
    for name in ("receipt", "get", "runs", "preview", "create", "update",
                 "pause", "request-enable", "enable"):
        cmd = cmds.add_parser(name)
        if name not in ("preview", "create"):
            cmd.add_argument("id", type=UUID)
        if name in ("receipt", "get", "runs"):
            continue
        if name in ("preview", "create", "update"):
            cmd.add_argument("definition", type=argparse.FileType("r"))
        if name == "preview":
            continue
        cmd.add_argument("--instance", required=True)
        if name != "create":
            cmd.add_argument("--revision", type=int, required=True)
        if name != "pause":
            cmd.add_argument("--sha256", required=True)
        if name == "enable":
            cmd.add_argument("--decision", type=UUID, required=True)
    args = cli.parse_args()
    cc = Client(args.url)
    if args.action == "list":
        return cc.get("jobs")
    if args.action == "receipt":
        return cc.get(f"jobs/operations/{args.id}")
    if args.action in ("get", "runs"):
        return cc.get(f"jobs/{args.id}" + ("/runs" if args.action == "runs" else ""))
    definition = None
    if hasattr(args, "definition"):
        with args.definition as f:
            try:
                definition = json.load(f)
            except ValueError:
                cli.error("Invalid JSON definition")
        if not isinstance(definition, dict) or set(definition) != {
                "name", "operation", "machine", "parameters", "singleton", "timing"}:
            cli.error("Expected a reviewed job definition")
    preview = args.action == "preview"
    if preview:
        body = definition
    else:
        op = str(uuid4())
        body = dict(action=args.action.replace("-", "_"), operation_id=op,
                    id=str(uuid4() if args.action == "create" else args.id),
                    revision=getattr(args, "revision", 0), instance=args.instance)
        if definition is not None:
            body["definition"] = definition
        if args.action != "pause":
            body["sha256"] = args.sha256
        if args.action == "enable":
            body["decision"] = str(args.decision)
        print(f"Job {body['id']}. Inspect with cc_jobs.py receipt {op}", file=sys.stderr, flush=True)
    url = cc.url + "/api/v1/jobs" + ("/preview" if preview else "")
    req = urllib.request.Request(url, json.dumps(body).encode(),
                                 {"Origin": cc.url, "Content-Type": "application/json"})
    try:
        with cc.opener.open(req, timeout=30) as response:
            result = json.loads(response.read(MAX_RESPONSE))
            if not preview and result.get("operation_id") != op:
                raise ValueError()
            return result
    except urllib.error.HTTPError as exc:
        exc.close()
        raise ReadError(f"HTTP {exc.code}. Check catalog, fields, live owner, revision, "
                        "preview and decision. Inspect the receipt before any new change.") from None
    except (ValueError, AttributeError, OSError):
        raise ReadError("Request incomplete. Inspect the operation receipt before any change.") from None


if __name__ == "__main__":
    try:
        print(json.dumps(main(), indent=2))
    except ReadError as exc:
        sys.exit(str(exc))
