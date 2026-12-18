#!/usr/bin/env python3
"""Manage the approved hourly watch without changing its timer or running a query."""
import argparse
import json
import os
import re
from http.client import HTTPException
import sys
import urllib.error
import urllib.request
from uuid import UUID, uuid4

from cc_read import Client, MAX_RESPONSE, ReadError


NOTE_HELP = ("Up to 120 ASCII letters, digits, spaces or .,_()-# only. "
             "Use a comma instead of a colon. No credentials.")


def note(value):
    if not re.fullmatch(r"[a-zA-Z0-9 .,_()#-]{0,120}", value):
        raise argparse.ArgumentTypeError(NOTE_HELP + " Nothing sent.")
    return value


class WatchHTTPError(ReadError):
    def __init__(self, code, reason):
        self.code = code
        super().__init__(f"HTTP {code}" + (f": {reason}" if reason else ""))


class WatchClient(Client):
    def http_error(self, error):
        # Only surface CC's bounded error field, never a proxy page or a request echo.
        reason = ""
        try:
            message = json.loads(error.read(4096)).get("error")
            if isinstance(message, str):
                reason = "".join(c if c.isprintable() else " " for c in message[:512]).strip()
        except (ValueError, AttributeError, OSError, HTTPException, RecursionError):
            pass
        return WatchHTTPError(error.code, reason)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--url", default=os.getenv("CC_URL", "http://127.0.0.1:8080"))
    cli.add_argument("--schedule", required=True, type=UUID)
    commands = cli.add_subparsers(dest="action", required=True)
    commands.add_parser("list")
    commands.add_parser("receipt").add_argument("operation_id", type=UUID)
    for name in ("add", "remove"):
        cmd = commands.add_parser(name)
        cmd.add_argument("target")
        cmd.add_argument("--revision", type=int, required=True)
        cmd.add_argument("--instance", required=True, help="Verified coordinator instance, never the wake key")
        if name == "add":
            cmd.add_argument("--ticket", type=int, required=True)
            cmd.add_argument("--note", default="", type=note, help=NOTE_HELP)
            cmd.add_argument("--until-closed", action="store_true")
    args = cli.parse_args()
    cc = WatchClient(args.url)
    path = f"schedules/{args.schedule}/workflow/watch"
    if args.action == "list":
        return cc.get(path)
    if args.action == "receipt":
        try:
            return cc.get(path, operation_id=str(args.operation_id))
        except WatchHTTPError as error:
            if error.code == 404:
                raise ReadError(f"{error}. No receipt found for this schedule and UUID. "
                                "Rejected changes leave no receipt. If delivery was uncertain, "
                                "check list before taking further action.") from None
            raise

    op = str(uuid4())
    intent = dict(operation_id=op, action=args.action, revision=args.revision,
                  instance=args.instance, url=args.target)
    if args.action == "add":
        intent.update(ticket=args.ticket, note=args.note, until_closed=args.until_closed)
    request = urllib.request.Request(cc.url + "/api/v1/" + path, json.dumps(intent).encode(),
                                     {"Origin": cc.url, "Content-Type": "application/json"}, method="POST")
    print(f"If delivery is uncertain, check with --schedule {args.schedule} receipt {op}", file=sys.stderr, flush=True)
    try:
        with cc.opener.open(request, timeout=30) as response:
            result = json.loads(response.read(MAX_RESPONSE))
            if result.get("operation_id") != op:
                raise ValueError()
            return result
    except urllib.error.HTTPError as error:
        with error:
            reason = cc.http_error(error)
        if error.code in (400, 422):
            raise ReadError(f"{reason}. Change rejected. No receipt created.") from None
        if error.code == 409:
            raise ReadError(f"{reason}. Refresh list and reconcile before any new change.") from None
        raise ReadError(f"{reason}. Inspect the receipt before any further change.") from None
    except (OSError, ValueError, AttributeError, HTTPException):
        raise ReadError("Outcome uncertain. Inspect the receipt before any further change.") from None


if __name__ == "__main__":
    try:
        print(json.dumps(main(), indent=2))
    except ReadError as error:
        sys.exit(str(error))
