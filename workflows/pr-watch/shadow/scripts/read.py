"""Remote, read-only PR snapshot. Never inherit the user's gh login."""
import hashlib
import json
import os
import pwd
import re
import stat
import subprocess
import sys
import tempfile
from pathlib import Path

QUERY = """query($owner:String!, $name:String!, $number:Int!) {
 repository(owner:$owner,name:$name) {
  pullRequest(number:$number) {
   headRefOid state mergeQueueEntry { position }
   commits(last:1) {nodes {commit {oid statusCheckRollup {state}}}}
   reviews(first:100) {pageInfo {hasNextPage} nodes {
     databaseId updatedAt state author {__typename} commit {oid}
   }}
   comments(first:100) {pageInfo {hasNextPage} nodes {databaseId updatedAt}}
  }
 }
}"""


def credential(home, fingerprint):
    path = home / ".config/command-center/pr-watch.github"
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as f:
        meta = os.fstat(f.fileno())
        if not stat.S_ISREG(meta.st_mode) or meta.st_uid != os.getuid() or meta.st_mode & 0o077:
            raise PermissionError()
        token = f.read(513).strip()
    if not re.fullmatch(rb"github_pat_[A-Za-z0-9_]{16,500}", token):
        raise PermissionError()
    if hashlib.sha256(token).hexdigest() != fingerprint:
        raise PermissionError()
    return token.decode("ascii")


def revision(item):
    return int(hashlib.sha256(item["updatedAt"].encode()).hexdigest()[:15], 16) or 1


def normalize(target, pr):
    head = pr["headRefOid"]
    row = dict(target=target, head=head, state=pr["state"].lower(),
               queue=pr["mergeQueueEntry"] is not None)
    commit = pr["commits"]["nodes"][0]["commit"]
    if commit["oid"] != head:
        raise ValueError()
    checks = commit.get("statusCheckRollup") or {}
    if checks.get("state") in ("SUCCESS", "ERROR", "FAILURE", "PENDING", "EXPECTED"):
        row["checks"] = {"SUCCESS": "passed", "ERROR": "failed", "FAILURE": "failed"}.get(
            checks["state"], "pending")
    comments = pr["comments"]
    if not comments["pageInfo"]["hasNextPage"]:
        row["comments"] = [dict(id=c["databaseId"], revision=revision(c)) for c in comments["nodes"]]
    reviews = pr["reviews"]
    if not reviews["pageInfo"]["hasNextPage"]:
        humans, bots = [], []
        for r in reviews["nodes"]:
            item = dict(id=r["databaseId"], revision=revision(r), verdict=r["state"].lower())
            if item["verdict"] not in ("approved", "changes_requested", "commented", "dismissed"):
                return row
            if not r["author"]:
                return row
            if r["author"]["__typename"] == "Bot":
                # Findings cannot be derived from prose. A bot comment is
                # for review, never proof of zero findings or merge safety.
                bots = None
            else:
                humans.append(item)
        row["reviews"] = humans
        if bots is not None:
            row["bots"] = bots
    return row


def read(request):
    target = request["target"]
    try:
        token = credential(Path(pwd.getpwuid(os.getuid()).pw_dir), request["fingerprint"])
        owner, name = request["repo"].split("/")
        payload = dict(query=QUERY, variables=dict(owner=owner, name=name, number=request["number"]))
        with tempfile.TemporaryDirectory() as home:
            env = {"PATH": os.defpath, "HOME": home, "GH_CONFIG_DIR": home, "GH_TOKEN": token,
                   "GH_PROMPT_DISABLED": "1", "GH_NO_UPDATE_NOTIFIER": "1"}
            result = subprocess.run(
                ["/usr/bin/gh", "api", "--hostname", "github.com", "graphql", "--input", "-"],
                input=json.dumps(payload).encode(), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                timeout=20, check=False, env=env, cwd=home)
        if result.returncode or len(result.stdout) > 524288:
            return dict(target=target, error="unavailable")
        body = json.loads(result.stdout)
        if body.get("errors"):
            return dict(target=target, error="unavailable")
        return normalize(target, body["data"]["repository"]["pullRequest"])
    except PermissionError:
        return dict(target=target, error="forbidden")
    except Exception:
        return dict(target=target, error="unavailable")


if __name__ == "__main__":
    print(json.dumps(read(json.load(sys.stdin))))
