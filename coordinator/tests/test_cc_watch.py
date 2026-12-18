import contextlib
import io
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).parents[1] / "tools"))
import cc_watch as watch


class WatchTests(unittest.TestCase):
    def setUp(self):
        self.schedule = str(uuid4())
        self.add = ["add", "https://github.com/example/project/pull/18",
                    "--revision", "14", "--ticket", "20", "--instance", "fixture"]
        self.stderr = io.StringIO()
        self.opener = self.enterContext(patch("urllib.request.OpenerDirector.open"))
        self.enterContext(contextlib.redirect_stderr(self.stderr))

    def invoke(self, *args):
        with patch.object(sys, "argv", ["cc_watch.py", "--schedule", self.schedule, *args]):
            return watch.main()

    def test_bad_note_stops_before_submission(self):
        for value in ("CC-20 host-assumption cluster: gateway", "x"*121, "a/b", "a'b", "a\n"):
            with self.assertRaises(SystemExit):
                self.invoke(*self.add, "--note", value)
        self.opener.assert_not_called()
        self.assertIn("comma instead of a colon", self.stderr.getvalue())
        self.assertNotIn("receipt", self.stderr.getvalue())

    def test_allowed_note_and_server_refusal(self):
        self.opener.side_effect = HTTPError("", 400, "", {}, io.BytesIO(
            json.dumps({"error": "Unknown owner ticket", "other": "private"}).encode()))
        with self.assertRaisesRegex(watch.ReadError, "Unknown owner ticket.*No receipt") as caught:
            self.invoke(*self.add, "--note", "CC-20, gateway #1 (a_b).".ljust(120))
        self.assertNotIn("private", str(caught.exception))
        self.opener.assert_called_once()

    def test_missing_receipt(self):
        self.opener.side_effect = HTTPError("", 404, "", {}, io.BytesIO(b'{"error":"Unknown watch operation"}'))
        with self.assertRaisesRegex(watch.ReadError, "Unknown watch operation.*Rejected changes leave no receipt"):
            self.invoke("receipt", str(uuid4()))

    def test_conflict_and_uncertain_delivery(self):
        for code, body, message in [(409, b'{"error":"Already watched"}', "Already watched.*reconcile"),
                                     (502, b"<html>private</html>", "502.*Inspect the receipt")]:
            self.opener.side_effect = HTTPError("", code, "", {}, io.BytesIO(body))
            with self.assertRaisesRegex(watch.ReadError, message) as caught:
                self.invoke(*self.add)
            self.assertNotIn("private", str(caught.exception))
        self.opener.side_effect = TimeoutError()
        with self.assertRaisesRegex(watch.ReadError, "Outcome uncertain"):
            self.invoke(*self.add)
        self.assertEqual(self.opener.call_count, 3)
