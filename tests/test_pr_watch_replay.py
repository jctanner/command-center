"""End-to-end local fixtures. Set MARKOV_BIN to opt into the installed CLI."""
import copy
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
PROFILE = ROOT / "workflows/pr-watch"
FIXTURES = PROFILE / "fixtures"


@unittest.skipUnless(os.environ.get("MARKOV_BIN"), "set MARKOV_BIN to run local Markov")
class PrWatchReplay(unittest.TestCase):
    def test_keyed_fanout_to_cc_receipts(self):
        markov = Path(os.environ["MARKOV_BIN"]).resolve(strict=True)
        replay = ROOT / "target/debug/examples/pr_watch_replay"
        baseline = json.loads((FIXTURES / "baseline.json").read_text())
        changed = json.loads((FIXTURES / "changed.json").read_text())
        push = copy.deepcopy(changed)
        push["items"][0].update(headRefOid="cc333333", bots=[{
            "id": 5, "revision": 1, "head": "aa111111",
            "verdict": "changes_requested", "findings": 2}])
        partial = copy.deepcopy(push)
        partial["items"][1] = {"target": "sample-b", "error": "expired_login"}
        recovered = copy.deepcopy(push)
        recovered["items"][0]["bots"] = []
        with tempfile.TemporaryDirectory() as private:
            home = Path(private)
            env = {"HOME": private, "PATH": "/usr/bin:/bin", "TMPDIR": private}
            workflow = PROFILE / "pr-watch.yaml"
            subprocess.run([markov, "validate", workflow], cwd=home, env=env,
                           check=True, timeout=15, capture_output=True)
            reports = []
            for index, fixture in enumerate([baseline, baseline, changed, push, partial, recovered]):
                slot = baseline["slot"] + index * 3600
                folder = home / str(index)
                folder.mkdir(mode=0o700)
                (folder / "fixture.json").write_text(json.dumps(dict(fixture, slot=slot)))
                db = folder / "state.db"
                events = folder / "events.jsonl"
                subprocess.run([markov, "run", workflow, "--state-store", db,
                                "--callback", "jsonl://" + str(events)],
                               cwd=folder, env=env, check=True, timeout=30, capture_output=True)
                # A paused gate can exit zero. Require an exact completed root too.
                conn = sqlite3.connect(db.as_uri() + "?mode=ro", uri=True)
                try:
                    root, = conn.execute("SELECT run_id,status FROM runs WHERE parent_run_id IS NULL")
                finally:
                    conn.close()
                self.assertEqual(root[1], "completed")
                last = json.loads(events.read_text().splitlines()[-1])
                self.assertEqual((last["event_type"], last["run_id"]), ("run_completed", root[0]))
                result = folder / "report.json"
                self.assertEqual(result.stat().st_mode & 0o777, 0o600)
                reports.append(result)
            result = subprocess.run([replay, FIXTURES / "profile.json", *reports],
                                    cwd=home, env=env, check=True, timeout=15, capture_output=True)
            receipts = json.loads(result.stdout)
            self.assertEqual([r["phase"] for r in receipts],
                             ["finished"] * 3 + ["partial"] * 2 + ["finished"])
            self.assertTrue(all(r["launch_id"] is None for r in receipts))
            self.assertFalse(any(r["workflow"]["event_recorded"] for r in receipts))
            digest = [r["workflow"]["digest"] for r in receipts]
            self.assertEqual(digest[1][0]["changes"], [])
            self.assertEqual(digest[2][0]["exceptions"], ["review_edited"])
            self.assertEqual(digest[2][1]["changes"], ["merged"])
            self.assertEqual(digest[3][0]["exceptions"], ["head_changed"])
            self.assertEqual(digest[3][0]["gaps"], ["bots"])
            self.assertEqual(digest[4][1]["gaps"], ["expired_login"])
            self.assertEqual(digest[5][1]["changes"], ["coverage_restored"])
