"""Remote, read-only PR snapshot. Use the operator's existing remote wrapper."""
import hashlib
import json
import os
import pwd
import subprocess
import sys
from pathlib import Path

QUERY = """query($owner:String!, $name:String!, $number:Int!) {
 rateLimit { cost }
 repository(owner:$owner,name:$name) {
  pullRequest(number:$number) {
   headRefOid state reviewDecision mergeQueueEntry { position }
   commits(last:1) {nodes {commit {oid statusCheckRollup {state}}}}
   reviews(first:100) {totalCount pageInfo {hasNextPage} nodes {
     databaseId updatedAt state author {__typename} commit {oid}
   }}
   comments(first:100) {pageInfo {hasNextPage} nodes {databaseId updatedAt}}
  }
 }
}"""


def provider_id(item):
    value = item["databaseId"]
    if type(value) is not int or value <= 0:
        raise ValueError()
    return value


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
        row["comments"] = [dict(id=provider_id(c), revision=revision(c)) for c in comments["nodes"]]
    reviews = pr["reviews"]
    decision = pr.get("reviewDecision")
    if decision in ("APPROVED", "CHANGES_REQUESTED", "REVIEW_REQUIRED"):
        row["review_decision"] = decision.lower()
    row["review_count"] = reviews["totalCount"]
    if not reviews["pageInfo"]["hasNextPage"]:
        humans, bots = [], []
        for r in reviews["nodes"]:
            item = dict(id=provider_id(r), revision=revision(r), verdict=r["state"].lower())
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
    cost = {}
    try:
        home = Path(pwd.getpwuid(os.getuid()).pw_dir)
        owner, name = request["repo"].split("/")
        payload = dict(query=QUERY, variables=dict(owner=owner, name=name, number=request["number"]))
        env = {"PATH": "/usr/local/bin:" + os.defpath, "HOME": str(home),
               "GH_PROMPT_DISABLED": "1", "GH_NO_UPDATE_NOTIFIER": "1"}
        result = subprocess.run(
            [str(home / "bin/gh"), "api", "--hostname", "github.com", "graphql", "--input", "-"],
            input=json.dumps(payload).encode(), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            timeout=20, check=False, env=env, cwd=home)
        if len(result.stdout) > 524288:
            return dict(target=target, error="unavailable", **cost)
        body = json.loads(result.stdout)
        data = body.get("data") or {}
        value = (data.get("rateLimit") or {}).get("cost")
        if type(value) is int and 0 <= value <= 10000:
            cost = {"graphql_cost": value}
        if result.returncode or body.get("errors"):
            return dict(target=target, error="unavailable", **cost)
        return dict(normalize(target, data["repository"]["pullRequest"]), **cost)
    except PermissionError:
        return dict(target=target, error="forbidden")
    except Exception:
        return dict(target=target, error="unavailable", **cost)


if __name__ == "__main__":
    print(json.dumps(read(json.load(sys.stdin))))
