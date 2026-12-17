import json
import sqlite3
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from tools.coordinator_handoff import (
    compact,
    gate,
    obligation_lines,
    prose,
    read_db,
    reconcile,
    render,
    schedule_line,
    urgent,
    write,
)


class GateTests(unittest.TestCase):
    def setUp(self):
        self.s = {
            "pilot": {
                "schedule": "p",
                "fallback": "f",
                "start": 100,
                "first_slot": 110,
            },
            "jobs": {
                "p": {"enabled": True, "timing": {"kind": "cron"}},
                "f": {"enabled": False, "timing": {"kind": "cron"}},
            },
            "tickets": {"CC-1": {"status": "blocked"}},
            "workers": {"a": {"approval": True}},
            "decisions": {"d": {"status": "answered"}},
            "effects": {},
            "receipts": {},
            "wakes": [{"seq": 1}],
            "followups": {"return": {}},
            "memory": {},
            "rules": {},
            "notes": {"MEMORY.md": "x"},
            "gaps": [],
        }
        self.s["manifest"] = {
            k: sorted(self.s[k])
            for k in ("tickets", "memory", "jobs", "workers", "decisions")
        }
        self.s["urgent"] = self.s["urgent_check"] = sorted(urgent(self.s))
        self.review = {
            role: {
                k: {"next": "check", "authority": "read", "evidence": "id"}
                for k in self.s["urgent"]
            }
            for role in ("outgoing", "successor")
        }

    def test_exact_sets_and_incomplete_evidence(self):
        self.assertEqual(
            set(self.s["urgent"]),
            {"pilot/p", "CC-1", "approval/a", "decision/d", "wake/1", "follow/return"},
        )
        self.assertEqual(gate(self.s, self.review)["blockers"], [])
        self.assertFalse(gate(self.s, self.review)["live_authorized"])
        del self.review["outgoing"]["CC-1"]
        self.review["outgoing"]["unrecorded"] = {}
        self.review["successor"]["approval/a"]["authority"] = ""
        r = gate(self.s, self.review)
        self.assertEqual(r["outgoing"], {"missing": ["CC-1"], "extra": ["unrecorded"]})
        self.assertEqual(len(r["blockers"]), 2)

    def test_missing_inventory_and_duplicate_pilot_block(self):
        self.s["tickets"].clear()
        self.s["jobs"]["f"]["enabled"] = True
        self.s["workers"]["a"]["approval"] = None
        self.s["receipts"]["attempt"] = {"phase": "uncertain"}
        r = gate(self.s, self.review)
        self.assertTrue(
            {
                "inventory mismatch tickets",
                "pilot mismatch",
                "incomplete worker evidence",
                "independent urgent inventory mismatch",
                "unreconciled receipt evidence",
            }.issubset(r["blockers"])
        )

    def test_last_run_does_not_set_timer_status(self):
        job = dict(
            self.s["jobs"]["p"],
            title="Watch",
            revision=21,
            next_at=300,
            runs=[{"phase": "finished"}],
        )
        self.assertIn("active recurring", schedule_line("a", job))
        job.update(enabled=False, next_at=None)
        self.assertIn(
            "r21 · paused · next slot none · last run finished", schedule_line("a", job)
        )

    def test_reconcile_preserves_rules_without_turning_offers_into_actions(self):
        row = {"source": "outgoing review", "note": "only offered"}
        items = {
            "return": dict(row, kind="context"),
            "notice": dict(row, kind="rule", note="review before ack"),
            "limit": dict(row, kind="gate", owner="reviewer", stop="before scoring"),
        }
        reconcile(self.s, items)
        self.assertEqual(
            [x for x in self.s["urgent"] if x.startswith("follow/")], ["follow/limit"]
        )
        lines = "\n".join(obligation_lines(self.s["followups"]))
        self.assertIn("reviewer · before scoring", lines)
        self.assertIn("review before ack", lines)
        self.assertIn("Context only", lines)
        del self.s["followups"]["notice"]
        self.assertIn("reviewed obligations changed", gate(self.s)["blockers"])

    def test_reconcile_rejects_omissions_and_unsafe_fields(self):
        row = {
            "kind": "gate",
            "note": "verify",
            "source": "review",
            "owner": "reviewer",
            "stop": "before publishing",
        }
        for change in (
            {"stop": ""},
            {"owner": ""},
            {"note": "password=abc"},
            {"kind": "other"},
        ):
            with self.assertRaises(ValueError):
                reconcile(self.s, {"return": row | change})
        with self.assertRaisesRegex(ValueError, "Missing prior"):
            reconcile(self.s, {"other": row})

    def test_trigger_round_trip_and_boundaries(self):
        s = self.s
        row = {"note": "verify", "source": "review", "trigger": "before the timer"}
        reconcile(s, {"return": row})
        self.assertIn("before the timer", " ".join(obligation_lines(s["followups"])))
        for value in ("", "password=unsafe", None):
            with self.assertRaises(ValueError):
                reconcile(s, {"return": row | {"trigger": value}})
        with self.assertRaises(ValueError):
            reconcile(s, {"return": {"note": "verify", "source": "review"}})
        s.update(at=10, owner={"name": "owner", "pane": "pane"}, policy={"revision": 1})
        s["pilot"]["review"] = 200
        for job in s["jobs"].values():
            job.update(title="job", revision=1, next_at=None, runs=[])
        s["tickets"]["CC-1"].update(owner="human", next="check")
        s["tickets"]["CC-2"] = {
            "status": "ready",
            "owner": "worker",
            "next": "no authority",
        }
        summary = render(s)
        action, context = summary.split("## Supporting context only")
        self.assertIn("CC-1", action)
        self.assertNotIn("CC-2", action)
        self.assertIn("CC-2", context)
        for rule in [
            "operator alone",
            "jtanner chooses rollback",
            "never direct SSH/tmux",
            "submit once",
        ]:
            self.assertIn(rule, action)

    def test_summary_identity_and_cutoff(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "log"
            rows = [
                {
                    "timestamp": "2026-01-01T00:00:00Z",
                    "type": "user",
                    "isCompactSummary": True,
                    "sessionId": "a",
                    "uuid": "ok",
                    "message": {"content": "A"},
                }
            ]
            rows += [
                dict(rows[0], **v, uuid="ignore")
                for v in [
                    {"isSidechain": True},
                    {"sessionId": "b"},
                    {"timestamp": "2027-01-01T00:00:00Z"},
                ]
            ]
            path.write_text("".join(json.dumps(x) + "\n" for x in rows))
            self.assertEqual(compact(path, "a", 1790000000)[1], "ok")
            with self.assertRaises(ValueError):
                compact(path, "missing", 1790000000)

    def test_no_write_or_overwrite(self):
        with TemporaryDirectory() as folder:
            p = Path(folder) / "db"
            sqlite3.connect(p).close()
            db = read_db(p)
            with self.assertRaises(sqlite3.OperationalError):
                db.execute("CREATE TABLE bad(a)")
            db.close()
            with self.assertRaises(FileExistsError):
                write(p.parent, p.name, "overwrite")
            self.assertEqual(prose("password=abc"), "[inspect source]")
