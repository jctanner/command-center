#!/usr/bin/env bash
set -euo pipefail

if (( $# > 1 )) || [[ $# == 1 && $1 != --dry-run ]]; then
    echo "Usage: $0 [--dry-run]" >&2
    exit 2
fi

# Resolve relative config paths before switching to the coordinator workspace.
if [[ -n ${CLAUDE_CONFIG_DIR:-} && $CLAUDE_CONFIG_DIR != /* ]]; then
    export CLAUDE_CONFIG_DIR="$PWD/$CLAUDE_CONFIG_DIR"
fi
CDPATH= cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")"

session=$(python3 - <<'PY'
import json
import mmap
import os
import re
from datetime import datetime
from pathlib import Path

cwd = Path.cwd()
home = Path(os.environ.get("CLAUDE_CONFIG_DIR") or Path.home() / ".claude")
project = home / "projects" / re.sub(r"[^a-zA-Z0-9]", "-", str(cwd))


def last_turn(path):
    # Search backwards so even a large compacted history needs only its tail.
    with path.open("rb") as stream, mmap.mmap(stream.fileno(), 0, access=mmap.ACCESS_READ) as log:
        end = len(log)
        while end:
            start = log.rfind(b"\n", 0, end) + 1
            line = log[start:end]
            end = max(0, start - 1)
            try:
                row = json.loads(line)
                if (not isinstance(row, dict) or row.get("type") not in ("user", "assistant")
                        or row.get("isSidechain") or row.get("isMeta")
                        or row.get("sessionId") != path.stem or row.get("cwd") != str(cwd)):
                    continue
                stamp = datetime.fromisoformat(row["timestamp"].replace("Z", "+00:00"))
                if stamp.tzinfo:
                    return stamp
            except (ValueError, KeyError, AttributeError, UnicodeError):
                continue


sessions = []
for path in project.glob("*.jsonl"):
    if not re.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", path.stem):
        continue
    if path.is_symlink() or not path.is_file() or not path.stat().st_size:
        continue
    stamp = last_turn(path)
    if stamp:
        sessions.append((stamp, path.stem))

if not sessions:
    raise SystemExit(f"No coordinator conversation found in {project}. Run claude in {cwd} to start one.")
sessions.sort(reverse=True)
if len(sessions) > 1 and sessions[0][0] == sessions[1][0]:
    raise SystemExit("Two conversations have the same latest timestamp. Choose with claude --resume.")
print(sessions[0][1])
PY
)
if [[ ${1:-} == --dry-run ]]; then
    printf 'claude --resume %s\n' "$session"
    exit 0
fi
export CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY=1
exec claude --resume "$session"
