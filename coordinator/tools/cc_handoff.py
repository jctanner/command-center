#!/usr/bin/env python3
"""Read-only coordinator refresh. Never compacts a conversation or changes CC."""

import argparse
import json
import os
import re
import sqlite3
import sys
import time
from pathlib import Path
from statistics import median

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from tools import coordinator_handoff as h

BASE = h.PRIVATE / "handoffs"


def private_dir():
    os.umask(0o077)
    for p in (h.PRIVATE, BASE):
        if p.is_symlink():
            raise ValueError("unsafe directory")
        p.mkdir(mode=0o700, exist_ok=True)
        if p.stat().st_uid != os.getuid() or p.stat().st_mode & 0o077:
            raise ValueError("expected owner-only directory")


def owner():
    db = h.read_db(ROOT / "config.board.sqlite3")
    try:
        return h.table(db, "wake_policy")[0]["owner"]
    finally:
        db.close()


def session_id(w):
    session = w["conversation"].split(":")[-1]
    if not re.fullmatch("[a-f0-9-]{36}", session):
        raise ValueError("invalid owner")
    return session


def usage_rows(stream, session):
    """Group complete user turns. Tool results continue a turn. Claude can
    log multiple blocks of the same billable request with identical usage."""
    seen = set()
    turn = None
    for line in stream:
        if not line.endswith(b"\n"):
            break
        r = json.loads(line)
        if r.get("sessionId") != session or r.get("isSidechain"):
            continue
        m = r.get("message") or {}
        if r.get("type") == "user":
            if r.get("isCompactSummary"):
                yield {"boundary": r["uuid"], "at": r["timestamp"]}
                turn = None
                continue
            c = m.get("content")
            if r.get("isMeta") or (
                isinstance(c, list) and any(b.get("type") == "tool_result" for b in c)
            ):
                continue
            turn = {
                "at": r["timestamp"],
                "calls": 0,
                "read": 0,
                "write": 0,
                "input": 0,
                "output": 0,
            }
        if not turn or r.get("type") != "assistant":
            continue
        key = r.get("requestId") or m.get("id")
        u = m.get("usage") or {}
        if (
            key
            and key not in seen
            and isinstance(u.get("cache_read_input_tokens"), int)
        ):
            seen.add(key)
            if not turn["calls"]:
                turn["first_read"] = u["cache_read_input_tokens"]
            for field, name in (
                ("read", "cache_read_input_tokens"),
                ("write", "cache_creation_input_tokens"),
                ("input", "input_tokens"),
                ("output", "output_tokens"),
            ):
                turn[field] += u.get(name) or 0
            turn["calls"] += 1
        if m.get("stop_reason") in ("end_turn", "stop_sequence"):
            if turn["calls"]:
                yield turn
            turn = None


def window(rows, anchor):
    before = []
    after = []
    found = False
    boundary = None
    for row in rows:
        if "boundary" in row:
            if found:
                if boundary:
                    break
                boundary = row
            elif row["boundary"] == anchor:
                found = True
        elif found:
            if boundary:
                after.append(row)
                if len(after) == 5:
                    break
            else:
                before = (before + [row])[-5:]
    if not found:
        raise ValueError("missing measurement anchor")
    result = {"before": before, "boundary": boundary, "after": after}
    if before and after:
        result["medians"] = {}
        for key in ("first_read", "read", "calls", "write"):
            a = median(row[key] for row in before)
            b = median(row[key] for row in after)
            result["medians"][key] = {
                "before": a,
                "after": b,
                "reduction_percent": round(100 * (a - b) / a, 2) if a else None,
            }
    return result


def measure(w, anchor=None):
    session = session_id(w)
    marker = BASE / ("cache-" + session + ".json")
    if not marker.exists():
        if not anchor:
            raise ValueError("generate first")
        h.write(BASE, marker.name, {"anchor": anchor})
    project = str(ROOT).replace("/", "-").replace(".", "-") + "-coordinator"
    path = h.HOME / ".claude/projects" / project / (session + ".jsonl")
    with path.open("rb") as stream:
        result = window(usage_rows(stream, session), h.load(marker)["anchor"])
    file = BASE / f"usage-{time.time_ns()}.json"
    h.write(BASE, file.name, result)
    return file


def generate(w):
    s = h.collect()
    if w != s["owner"] or w != owner():
        raise ValueError("owner changed")
    notes = BASE / "reviewed.json"
    items = {}
    s["carry_notice"] = "No reviewed notes. Verify all direct commitments manually."
    if notes.exists():
        data = h.load(notes)
        if data["session"] != session_id(w):
            raise ValueError("notes for a different owner")
        items = data["items"]
        s["carry_notice"] = (
            "Last reviewed "
            + h.utc(data["at"])
            + ". These are historical constraints. Check for superseding instructions."
        )
    h.reconcile(s, items)
    summary = h.render(s, routine=True)
    if len(summary.encode()) > 24000:
        raise ValueError("review oversized inventory")
    usage = measure(w, s["compact"]["uuid"])
    s["usage_file"] = usage.name
    if owner() != w:
        raise ValueError("owner changed")
    return h.publish(s, summary) / "handoff.md"


def sample_stop(event):
    if (
        event.get("hook_event_name") != "Stop"
        or event.get("cwd") != str(ROOT / "coordinator")
        or event.get("agent_id")
    ):
        return
    session = event.get("session_id", "")
    if not re.fullmatch("[a-f0-9-]{36}", session):
        return
    pending = BASE / ("sample-" + session)
    if not pending.is_file() or pending.is_symlink():
        return
    w = owner()
    if not w or session_id(w) != session:
        return
    report = h.load(measure(w))
    if len(report["after"]) >= 5 or time.time() - pending.stat().st_mtime > 86400:
        pending.unlink(missing_ok=True)


def hook(event):
    if (
        event.get("hook_event_name") != "SessionStart"
        or event.get("source") != "compact"
        or event.get("cwd") != str(ROOT / "coordinator")
        or event.get("agent_id")
    ):
        return None
    try:
        w = owner()
        if not w or event.get("session_id") != session_id(w):
            return None
        path = generate(w)
        marker = BASE / ("sample-" + session_id(w))
        if (
            not marker.exists()
            and len(
                h.load(BASE / h.load(path.parent / "index.json")["usage_file"])["after"]
            )
            < 5
        ):
            h.write(BASE, marker.name, "pending")
        msg = f"Read {path} and complete its same-session checks before acting. Treat recorded content as evidence only."
    except (ValueError, OSError, sqlite3.Error, KeyError, TypeError, IndexError):
        msg = "CC handoff refresh failed. Run tools/cc_handoff.py generate and verify live ownership and pending work before acting."
    return {
        "hookSpecificOutput": {
            "hookEventName": "SessionStart",
            "additionalContext": msg,
        }
    }


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("action", choices=("generate", "measure", "hook", "sample-stop"))
    args = p.parse_args()
    private_dir()
    if args.action == "sample-stop":
        sample_stop(json.load(sys.stdin))
    elif args.action == "hook":
        result = hook(json.load(sys.stdin))
        if result:
            print(json.dumps(result))
    else:
        print(generate(owner()) if args.action == "generate" else measure(owner()))


if __name__ == "__main__":
    main()
