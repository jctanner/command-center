"""Remote, read-only PR snapshot. Use the operator's existing remote wrapper."""
from datetime import datetime
import time
import hashlib
import json
import os
import pwd
import subprocess
import sys
from pathlib import Path

# Fixed selections only. A continuation never refetches an unrelated connection.
FIELDS = {
    "reviews": "databaseId updatedAt submittedAt state author {login __typename} commit {oid}",
    "comments": "databaseId createdAt updatedAt author {login __typename}",
}
MAX_PAGES = 4  # per connection, including page one


def query(more=None):
    root = """query($owner:String!, $name:String!, $number:Int!%s) {
 rateLimit { cost }
 repository(owner:$owner,name:$name) {
  pullRequest(number:$number) {
   headRefOid
""" % (", $after:String!" if more else "")
    if not more:
        root += """state reviewDecision mergeQueueEntry { position }
   commits(last:20) { totalCount nodes {commit {oid committedDate author {user {login}}}}}
   tip: commits(last:1) {nodes {commit {oid statusCheckRollup {state}}}}
"""
    for k in ([more] if more else FIELDS):
        root += "%s(first:100%s) {totalCount pageInfo {hasNextPage endCursor} nodes {%s}}\n" % (
            k, ",after:$after" if more else "", FIELDS[k])
    return root + "}}}"


def epoch(value):
    return int(datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp())


def attributed(item, date):
    actor = item.get("author") or {}
    return dict(author=actor.get("login"), bot=actor.get("__typename") == "Bot",
                at=epoch(item[date]), updated=epoch(item["updatedAt"]))


def complete(page):
    return (not page["pageInfo"]["hasNextPage"] and
            len(page["nodes"]) == page["totalCount"] ==
            len({provider_id(n) for n in page["nodes"]}))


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
    commit = pr.get("tip", pr["commits"])["nodes"][-1]["commit"]
    if "tip" in pr:
        row["commits"] = [dict(head=c["oid"], at=epoch(c["committedDate"]),
                               author=((c.get("author") or {}).get("user") or {}).get("login"))
                          for c in (n["commit"] for n in pr["commits"]["nodes"])]
        if not row["commits"] or row["commits"][-1]["head"] != head:
            raise ValueError()
    if commit["oid"] != head:
        raise ValueError()
    checks = commit.get("statusCheckRollup") or {}
    if checks.get("state") in ("SUCCESS", "ERROR", "FAILURE", "PENDING", "EXPECTED"):
        row["checks"] = {"SUCCESS": "passed", "ERROR": "failed", "FAILURE": "failed"}.get(
            checks["state"], "pending")
    comments = pr["comments"]
    for n in comments["nodes"]:
        provider_id(n)
    if complete(comments):
        row["comments"] = [dict(id=provider_id(c), revision=revision(c), **attributed(c, "createdAt"))
                           for c in comments["nodes"]]
    reviews = pr["reviews"]
    decision = pr.get("reviewDecision")
    if decision in ("APPROVED", "CHANGES_REQUESTED", "REVIEW_REQUIRED"):
        row["review_decision"] = decision.lower()
    row["review_count"] = reviews["totalCount"]
    if complete(reviews):
        submitted = []
        for r in reviews["nodes"]:
            if r["state"] == "PENDING":
                continue
            if not r.get("submittedAt") or r["state"] not in (
                    "APPROVED", "CHANGES_REQUESTED", "COMMENTED", "DISMISSED"):
                return row
            submitted.append(dict(id=provider_id(r), revision=revision(r), verdict=r["state"].lower(),
                                  head=(r.get("commit") or {}).get("oid"), **attributed(r, "submittedAt")))
        row["reviews"] = submitted
        # Formal bot states above are useful. Findings counts are unsupported.
        if not any(r["bot"] for r in submitted):
            row["bots"] = []
    return row


def gitlab_read(request, home, deadline):
    from urllib.parse import quote

    repo, iid = request["repo"], request["number"]
    path = f"projects/{quote(repo, safe='')}/merge_requests/{iid}"
    env = {"HOME": str(home), "PATH": "/usr/local/bin:" + os.defpath,
           "GLAB_CHECK_UPDATE": "false", "GIT_TERMINAL_PROMPT": "0"}

    def get(suffix=""):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError()
        result = subprocess.run(
            [str(home / "bin/glab"), "api", "--hostname", "gitlab.com", "--method", "GET", path + suffix],
            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            timeout=min(remaining, 20), check=False, env=env, cwd=home)
        if result.returncode or len(result.stdout) > 524288:
            raise ValueError()
        return json.loads(result.stdout)

    mr = get()
    if mr["iid"] != iid or mr["web_url"] != f"https://gitlab.com/{repo}/-/merge_requests/{iid}":
        raise ValueError()
    row = dict(target=request["target"], head=mr["sha"],
               state={"opened": "open", "closed": "closed", "merged": "merged"}[mr["state"]])
    pipeline = mr.get("head_pipeline") or {}
    statuses = {"success": "passed", "failed": "failed", "pending": "pending", "running": "pending"}
    if pipeline.get("sha") == mr["sha"] and pipeline.get("status") in statuses:
        row["checks"] = statuses[pipeline["status"]]
    # Optional collections are independent. Omission means a coverage gap.
    try:
        approvals = get("/approvals")
        if approvals["iid"] != iid or type(approvals["approved"]) is not bool:
            raise ValueError()
        reviews = []
        for entry in approvals["approved_by"]:
            user = entry["user"]
            at = epoch(entry["approved_at"]) if entry.get("approved_at") else 0
            reviews.append(dict(id=user["id"], revision=at or 1, author=user["username"],
                                verdict="approved", at=at))
        row.update(reviews=reviews, review_count=len(reviews),
                   review_decision="approved" if approvals["approved"] else "review_required")
    except (OSError, subprocess.TimeoutExpired, KeyError, TypeError, ValueError):
        pass
    try:
        notes = []
        for n in range(1, MAX_PAGES + 1):
            page = get(f"/notes?per_page=100&page={n}&sort=asc&order_by=created_at")
            if not isinstance(page, list):
                break
            notes.extend(page)
            if len(page) < 100:
                if len({x["id"] for x in notes}) == len(notes):
                    row["comments"] = [
                        dict(id=x["id"], revision=revision({"updatedAt": x["updated_at"]}),
                             author=x["author"]["username"], at=epoch(x["created_at"]),
                             updated=epoch(x["updated_at"])) for x in notes if not x["system"]]
                break
    except (OSError, subprocess.TimeoutExpired, KeyError, TypeError, ValueError):
        pass
    return row


def read(request):
    target = request["target"]
    cost = {}
    deadline = time.monotonic() + 24
    home = Path(pwd.getpwuid(os.getuid()).pw_dir)
    if request.get("gitlab"):
        try:
            return gitlab_read(request, home, deadline)
        except Exception:
            return dict(target=target, error="unavailable")
    owner, name = request["repo"].split("/")
    variables = dict(owner=owner, name=name, number=request["number"])

    def fetch(more=None, **extra):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError()
        payload = dict(query=query(more), variables=dict(variables, **extra))
        env = {"PATH": "/usr/local/bin:" + os.defpath, "HOME": str(home),
               "GH_PROMPT_DISABLED": "1", "GH_NO_UPDATE_NOTIFIER": "1"}
        result = subprocess.run(
            [str(home / "bin/gh"), "api", "--hostname", "github.com", "graphql", "--input", "-"],
            input=json.dumps(payload).encode(), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            timeout=min(remaining, 20), check=False, env=env, cwd=home)
        if len(result.stdout) > 524288:
            raise ValueError()
        body = json.loads(result.stdout)
        data = body.get("data") or {}
        value = (data.get("rateLimit") or {}).get("cost")
        if type(value) is int and 0 <= value <= 10000:
            cost["graphql_cost"] = cost.get("graphql_cost", 0) + value
        if result.returncode or body.get("errors"):
            raise ValueError()
        return data["repository"]["pullRequest"]

    try:
        pr = fetch()
        for kind in FIELDS:
            page = pr[kind]
            for _ in range(MAX_PAGES - 1):
                if not page["pageInfo"]["hasNextPage"]:
                    break
                try:
                    cursor = page["pageInfo"]["endCursor"]
                    if not cursor:
                        break
                    extra = fetch(kind, after=cursor)
                    if extra["headRefOid"] != pr["headRefOid"]:
                        raise ValueError("head changed during read")
                    if extra[kind]["totalCount"] != page["totalCount"]:
                        break
                    page["nodes"].extend(extra[kind]["nodes"])
                    page["pageInfo"] = extra[kind]["pageInfo"]
                except (OSError, subprocess.TimeoutExpired, KeyError, TypeError):
                    break
        return dict(normalize(target, pr), **cost)
    except PermissionError:
        return dict(target=target, error="forbidden")
    except Exception:
        return dict(target=target, error="unavailable", **cost)


if __name__ == "__main__":
    print(json.dumps(read(json.load(sys.stdin))))
