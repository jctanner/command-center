import json
import sqlite3
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from tools.coordinator_handoff import compact, gate, prose, read_db, urgent, write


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
