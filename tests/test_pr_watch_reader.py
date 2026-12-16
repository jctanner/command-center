"""Synthetic provider contract. No network or existing credentials."""
import importlib.util
import json
from pathlib import Path
import unittest
from unittest.mock import patch

source = Path(__file__).resolve().parents[1] / 'workflows/pr-watch/shadow/scripts/read.py'
spec = importlib.util.spec_from_file_location('reader', source)
reader = importlib.util.module_from_spec(spec)
spec.loader.exec_module(reader)


def snapshot():
    page = {"totalCount": 0, "pageInfo": {"hasNextPage": False}, "nodes": []}
    return {"state": "OPEN", "headRefOid": "abc1234", "mergeQueueEntry": None,
            "reviews": page, "comments": dict(page),
            "commits": {"nodes": [{"commit": {"oid": "abc1234", "statusCheckRollup": {"state": "SUCCESS"}}}]}}


class Reader(unittest.TestCase):
    def test_coverage(self):
        pr = snapshot()
        self.assertEqual(reader.normalize('a', pr)['checks'], 'passed')
        pr["reviewDecision"] = "CHANGES_REQUESTED"
        pr['reviews'] = {"totalCount": 107, "pageInfo": {"hasNextPage": True}, "nodes": []}
        partial=reader.normalize('a',pr)
        self.assertNotIn('reviews', partial)
        self.assertEqual(partial['review_decision'],'changes_requested')
        self.assertEqual(partial['review_count'],107)
        pr['reviews']['pageInfo']['hasNextPage'] = False
        pr['reviews']['nodes'] = [{"databaseId": 9, "state": "COMMENTED", "author": {"__typename": "Bot"},
                                   "updatedAt": "date", "body": "private"}]
        row = reader.normalize('a', pr)
        self.assertNotIn("private", json.dumps(row))
        self.assertNotIn("bots", row)
        pr['headRefOid'] = "def5678"
        with self.assertRaises(ValueError):
            reader.normalize('a', pr)

    def test_no_fallback(self):
        with patch.object(reader.subprocess, "run", side_effect=FileNotFoundError) as run:
            self.assertEqual(reader.read(dict(target="a", repo="demo/repo", number=7))["error"], "unavailable")
            run.assert_called_once()

    def test_fixed_query_no_ambient_login(self):
        with patch.object(reader.pwd, 'getpwuid') as account, patch.object(reader.subprocess, 'run') as run:
            account.return_value.pw_dir = "/test"
            run.return_value.returncode = 0
            run.return_value.stdout = json.dumps({"data":{"rateLimit":{"cost":1},"repository":{"pullRequest":snapshot()}}}).encode()
            request = dict(target='a', repo='demo/repo', number=7)
            row=reader.read(request)
            self.assertEqual(row['state'], 'open')
            self.assertEqual(row['graphql_cost'], 1)
            args, options = run.call_args
            self.assertNotIn('canary', str(args))
            self.assertNotIn('GH_TOKEN', options['env'])
            self.assertEqual(args[0], ['/test/bin/gh','api','--hostname','github.com','graphql','--input','-'])
            self.assertNotIn('mutation', json.loads(options['input'])['query'])
            pr=snapshot()
            pr["comments"]["nodes"]=[{"databaseId":None,"updatedAt":"time"}]
            run.return_value.stdout = json.dumps({"data":{"repository":{"pullRequest":pr}}}).encode()
            self.assertEqual(reader.read(request), dict(target='a', error='unavailable'))
            run.return_value.stdout = b'{"errors":[{"message":"canary"}]}'
            self.assertEqual(reader.read(request), dict(target='a', error='unavailable'))
            run.return_value.returncode=1
            run.return_value.stdout=b'{"errors":[{"message":"canary"}],"data":{"rateLimit":{"cost":3}}}'
            self.assertEqual(reader.read(request), dict(target='a',error='unavailable',graphql_cost=3))
            self.assertEqual(run.call_count,4)

class ReviewPages(unittest.TestCase):
    """#84 had a real approval and an unrelated, newer unsubmitted draft."""

    @staticmethod
    def review(i, state="COMMENTED"):
        return dict(databaseId=i, state=state, author=dict(login="owner", __typename="User"),
                    updatedAt="2026-12-16T13:14:12Z", submittedAt="2026-12-16T13:14:12Z",
                    commit=dict(oid="c9843fe"))

    def pages(self, fail=False, drift=False):
        pr = snapshot()
        pr["reviewDecision"] = "CHANGES_REQUESTED"
        pr["reviews"] = dict(totalCount=113, nodes=[self.review(i) for i in range(1, 101)],
                             pageInfo=dict(hasNextPage=True, endCursor="next"))
        nodes = [self.review(i) for i in range(101, 112)]
        nodes += [self.review(6371899698, "APPROVED"),
                  dict(databaseId=6380404740, state="PENDING", submittedAt=None)]
        second = dict(headRefOid="deadbee" if drift else pr["headRefOid"],
                      reviews=dict(totalCount=113, nodes=nodes, pageInfo=dict(hasNextPage=False)))

        def response(row):
            from types import SimpleNamespace
            return SimpleNamespace(returncode=0, stdout=json.dumps(dict(
                data=dict(rateLimit=dict(cost=1), repository=dict(pullRequest=row)))).encode())

        with patch.object(reader.subprocess, "run", side_effect=[
                response(pr), TimeoutError() if fail else response(second)]) as run:
            result = reader.read(dict(target="sample", repo="demo/repo", number=84))
            self.assertEqual(run.call_count, 2)
            payload = json.loads(run.call_args.kwargs["input"])
            self.assertEqual(payload["variables"]["after"], "next")
            self.assertNotIn("comments(", payload["query"])
            return result

    def test_draft_does_not_mask_approval_or_move_it_to_a_new_head(self):
        row = self.pages()
        self.assertEqual(row["graphql_cost"], 2)
        self.assertEqual(row["review_decision"], "changes_requested")
        self.assertEqual(len(row["reviews"]), 112)
        self.assertEqual(row["reviews"][-1]["verdict"], "approved")
        self.assertEqual(row["reviews"][-1]["head"], "c9843fe")
        self.assertNotEqual(row["head"], row["reviews"][-1]["head"])
        self.assertNotIn("6380404740", json.dumps(row))

    def test_missing_and_mixed_pages(self):
        row = self.pages(fail=True)
        self.assertNotIn("reviews", row)
        self.assertEqual(row["review_decision"], "changes_requested")
        self.assertEqual(self.pages(drift=True), dict(target="sample", error="unavailable", graphql_cost=2))
