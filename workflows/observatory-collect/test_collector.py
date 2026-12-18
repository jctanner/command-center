import json
import unittest
from unittest.mock import patch
from collector import collect, poll, request, STATUS, RUN, LIMIT

OK = {"status": "ok"}
IDLE = {"running": False, "state": "idle", "run_id": None, "lifecycle_version": 1}
STARTED = {"state": "started", "run_id": "adaaa95a-a9a1-4b62-b427-2208479efb7e"}


class Replay(unittest.TestCase):
    def replay(self, *events):
        pending = iter(events)
        self.calls = []

        def call(path):
            self.calls.append(path)
            event = next(pending)
            if isinstance(event, Exception):
                raise event
            return event

        result = collect(call, lambda _: None, lambda: 0)
        self.assertLessEqual(self.calls.count(RUN), 1)
        self.assertNotIn("private", json.dumps(result))
        return result

    def test_current_api_and_ambiguous_state_never_trigger(self):
        for raw in ([{"last_error": "private"}] * 7, {}, {"running": 0}, {"running": False}):
            self.assertTrue(self.replay(OK, raw)["exception"])
            self.assertEqual(self.calls, ["/healthz", STATUS])

    def test_busy_before_or_during_start(self):
        self.assertFalse(self.replay(OK, {"running": True})["exception"])
        self.assertNotIn(RUN, self.calls)
        self.assertEqual(self.replay(OK, IDLE, {"state": "skipped"})["outcome"], "skipped")

    def test_completion_and_failure(self):
        for state in ("finished", "failed"):
            result = self.replay(OK, IDLE, STARTED, dict(STARTED, running=True, state="running"),
                                 dict(STARTED, running=False, state=state))
            self.assertEqual(self.calls, ["/healthz", STATUS, RUN] + [STATUS+"&run_id="+STARTED["run_id"]]*2)
            self.assertEqual(result["exception"], state == "failed")
            self.assertTrue(result["started"])

    def test_unknown_or_lost_results(self):
        for events in ((TimeoutError("private"),), (OK, IDLE, OSError("private")),
                       (OK, IDLE, {}), (OK, IDLE, STARTED, {"state": "finished", "run_id": "b"})):
            self.assertTrue(self.replay(*events)["exception"])

    def test_long_collection_only_posts_once(self):
        elapsed = 0
        calls = []
        def sleep(seconds):
            nonlocal elapsed
            elapsed += seconds

        def service(path):
            calls.append(path)
            if path in ("/healthz", STATUS, RUN):
                return {"/healthz": OK, STATUS: IDLE, RUN: STARTED}[path]
            self.assertEqual(path, STATUS+"&run_id="+STARTED["run_id"])
            return dict(STARTED, state="running" if elapsed < 975 else "finished",
                        running=elapsed < 975)

        result = collect(service, sleep, lambda: elapsed)
        for _ in range(20):
            if result["reason"] != "deadline":
                break
            result = poll(result["run_id"], elapsed+90, service, sleep, lambda: elapsed)
        self.assertEqual(elapsed, 975)
        self.assertEqual(result["outcome"], "finished")
        self.assertEqual(calls.count(RUN), 1)
        self.assertEqual(calls.count(STATUS), 1)

    def test_deadline(self):
        result = self.replay(OK, IDLE, STARTED, *([dict(STARTED, running=True, state="running")] * 17))
        self.assertEqual(result["reason"], "deadline")
        self.assertEqual(len(self.calls), 20)

    @patch("collector.http.client.HTTPConnection")
    def test_fixed_http_and_limits(self, connect):
        conn = connect.return_value
        response = conn.getresponse.return_value
        response.status = 202
        response.read.return_value = json.dumps(STARTED).encode()
        request(RUN)
        connect.assert_called_once_with("localhost", 8000, timeout=4)
        conn.request.assert_called_once_with("POST", RUN)
        response.status = 409
        response.read.return_value = b'{"state":"skipped","reason":"busy"}'
        self.assertEqual(request(RUN)["state"], "skipped")
        response.read.return_value = b'{}'
        with self.assertRaises(ValueError):
            request(RUN)
        response.status = 503
        for reason in ("database_busy", "dispatch"):
            response.read.return_value = json.dumps(dict(state="failed", reason=reason)).encode()
            result = self.replay(OK, IDLE, request(RUN))
            self.assertEqual((result["outcome"], result["reason"]), ("failed", reason))
        response.read.return_value = b'{"state":"failed","reason":"private"}'
        with self.assertRaises(ValueError):
            request(RUN)
        response.status = 403
        self.assertEqual(request(RUN)["state"], "rejected")
        for code, body in ((302, b'{}'), (403, b'{}'), (200, b' ' * LIMIT + b'{}')):
            response.status = code
            response.read.return_value = body
            with self.assertRaises(ValueError):
                request(STATUS)
        with self.assertRaises(ValueError):
            request("/api/admin/api-keys")
