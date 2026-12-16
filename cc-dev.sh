#!/usr/bin/env bash
set -eu
session=${CC_DEV_SESSION:-}
file="$(dirname -- "$0")/.local/cc-dev-session"
if [[ -z $session && -r $file ]]; then
    session=$(<"$file")
fi
if [[ -z $session ]]; then
    exec codex resume
fi
exec codex resume "$session"
