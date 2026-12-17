import io
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from coordinator.tools import cc_handoff as c

SESSION = "a" * 36
OWNER = {"conversation": "acp:broker:" + SESSION}
EVENT = {
    "hook_event_name": "SessionStart",
    "source": "compact",
    "cwd": str(c.ROOT / "coordinator"),
    "session_id": SESSION,
}


class RoutineTests(unittest.TestCase):
    def test_measurement(self):
        def row(typ, **kw):
            return dict(type=typ, timestamp="time", sessionId=SESSION, **kw)

        def msg(key, n):
            return row(
                "assistant",
                message={
                    "id": key,
                    "usage": {"cache_read_input_tokens": n},
                    "stop_reason": "tool_use",
                },
            )

        user = row("user", message={"content": "question"})

        def boundary(uid):
            return row("user", isCompactSummary=True, uuid=uid)

        a = msg("a", 99)
        b = msg("b", 101)
        b["message"]["stop_reason"] = "end_turn"
        e = msg("c", 10)
        e["message"]["stop_reason"] = "end_turn"
        rows = [
            boundary("start"),
            user,
            a,
            a,
            row("user", message={"content": [{"type": "tool_result"}]}),
            dict(b, isSidechain=True),
            dict(b, sessionId="other"),
            b,
            boundary("next"),
            user,
            e,
            boundary("other"),
            user,
            b,
        ]
        stream = io.BytesIO(
            b"".join(json.dumps(r).encode() + b"\n" for r in rows) + b"{"
        )
        stats = c.window(c.usage_rows(stream, SESSION), "start")
        self.assertEqual(stats["before"][0]["calls"], 2)
        self.assertEqual(
            stats["medians"]["read"],
            {"before": 200, "after": 10, "reduction_percent": 95},
        )
        self.assertEqual(stats["medians"]["first_read"]["before"], 99)
        self.assertEqual(len(stats["after"]), 1)
        self.assertEqual(stats["boundary"]["boundary"], "next")
        with self.assertRaises(ValueError):
            c.window([], "missing")

    @patch.object(c, "owner", return_value=OWNER)
    @patch.object(c, "generate")
    def test_hook_scope_and_failure(self, generate, owner):
        for change in (
            {"source": "startup"},
            {"agent_id": "other"},
            {"session_id": "wrong"},
            {"cwd": "/"},
            {"hook_event_name": "PostCompact"},
        ):
            self.assertIsNone(c.hook(EVENT | change))
        generate.assert_not_called()
        generate.side_effect = ValueError("private detail")
        result = c.hook(EVENT)["hookSpecificOutput"]
        self.assertIn("failed", result["additionalContext"])
        self.assertNotIn("private detail", str(result))

    @patch.object(c, "owner", return_value=OWNER)
    def test_hook_context_and_bounded_sampling(self, owner):
        with TemporaryDirectory() as folder, patch.object(c, "BASE", Path(folder)):
            summary = c.BASE / "handoff.md"
            report = c.BASE / "usage.json"
            report.write_text('{"after":[]}')
            (c.BASE / "index.json").write_text('{"usage_file":"usage.json"}')
            with patch.object(c, "generate", return_value=summary):
                ctx = c.hook(EVENT)["hookSpecificOutput"]["additionalContext"]
                self.assertIn(str(summary), ctx)
                self.assertEqual(len(ctx.splitlines()), 1)
            with patch.object(c, "measure", return_value=report) as measure:
                stop = EVENT | {"hook_event_name": "Stop"}
                c.sample_stop(stop | {"session_id": "wrong"})
                measure.assert_not_called()
                report.write_text('{"after":[1,2,3,4,5]}')
                c.sample_stop(stop)
                c.sample_stop(stop)
                measure.assert_called_once()
