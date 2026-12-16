"""Synthetic provider contract. No network or existing credentials."""
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

source = Path(__file__).resolve().parents[1] / 'workflows/pr-watch/shadow/scripts/read.py'
spec = importlib.util.spec_from_file_location('reader', source)
reader = importlib.util.module_from_spec(spec)
spec.loader.exec_module(reader)


def snapshot():
    page = {"pageInfo": {"hasNextPage": False}, "nodes": []}
    return {"state": "OPEN", "headRefOid": "abc1234", "mergeQueueEntry": None,
            "reviews": page, "comments": dict(page),
            "commits": {"nodes": [{"commit": {"oid": "abc1234", "statusCheckRollup": {"state": "SUCCESS"}}}]}}


class Reader(unittest.TestCase):
    def test_coverage(self):
        pr = snapshot()
        self.assertEqual(reader.normalize('a', pr)['checks'], 'passed')
        pr['reviews'] = {"pageInfo": {"hasNextPage": True}, "nodes": []}
        self.assertNotIn('reviews', reader.normalize('a', pr))
        pr['reviews']['pageInfo']['hasNextPage'] = False
        pr['reviews']['nodes'] = [{"databaseId": 9, "state": "COMMENTED", "author": {"__typename": "Bot"},
                                   "updatedAt": "date", "body": "private"}]
        row = reader.normalize('a', pr)
        self.assertNotIn("private", json.dumps(row))
        self.assertNotIn("bots", row)
        pr['headRefOid'] = "def5678"
        with self.assertRaises(ValueError):
            reader.normalize('a', pr)

    def test_dedicated_file_only(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / ".config/command-center/pr-watch.github"
            path.parent.mkdir(parents=True)
            for prefix in ["ghp_", "github_pat_"]:
                token = prefix + "a"*40
                path.write_text(token)
                path.chmod(0o600)
                digest = hashlib.sha256(token.encode()).hexdigest()
                if prefix == "ghp_":
                    with self.assertRaises(PermissionError):
                        reader.credential(Path(d), digest)
                    continue
                self.assertEqual(reader.credential(Path(d), digest), token)
                for mode, fingerprint in [(0o600, 'wrong'), (0o644, digest)]:
                    path.chmod(mode)
                    with self.assertRaises(PermissionError):
                        reader.credential(Path(d), fingerprint)

    def test_fixed_query_no_ambient_login(self):
        with patch.object(reader, 'credential', return_value='canary'), patch.object(reader.subprocess, 'run') as run:
            run.return_value.returncode = 0
            run.return_value.stdout = json.dumps({"data":{"repository":{"pullRequest":snapshot()}}}).encode()
            request = dict(target='a', repo='demo/repo', number=7, fingerprint='fake')
            self.assertEqual(reader.read(request)['state'], 'open')
            args, options = run.call_args
            self.assertNotIn('canary', str(args))
            self.assertEqual(options['env']['GH_TOKEN'], 'canary')
            self.assertNotIn('mutation', json.loads(options['input'])['query'])
            run.return_value.stdout = b'{"errors":[{"message":"canary"}]}'
            self.assertEqual(reader.read(request), dict(target='a', error='unavailable'))
