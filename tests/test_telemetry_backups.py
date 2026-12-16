"""The offline importer must reject ambiguous or incomplete ticket snapshots."""
import datetime
import json
from pathlib import Path
import os
import sqlite3
import tempfile
import unittest
from zoneinfo import ZoneInfo

from tools.telemetry_backups import snapshot


class BackupTest(unittest.TestCase):
    def test_verified_counts(self):
        with tempfile.TemporaryDirectory() as folder:
            stamp = datetime.datetime(2026, 12, 10, tzinfo=ZoneInfo('America/New_York'))
            at = int(stamp.timestamp())
            path = Path(folder) / 'board-20261210-000000' / 'config.board.sqlite3'
            path.parent.mkdir()
            source = sqlite3.connect(':memory:')
            source.executescript("""
                CREATE TABLE tickets(id,version,data);
                CREATE TABLE ticket_deletions(id);
                INSERT INTO ticket_deletions VALUES('deleted');
                INSERT INTO tickets VALUES('deleted','a','{}');
                INSERT INTO tickets VALUES('1','b','{"id":"1","revision":"b","title":"secret","updated_at":100,"status":"ready"}');
            """)
            db = sqlite3.connect(path)
            source.backup(db)
            db.close()
            source.close()
            os.utime(path, (at, at))
            when, counts = snapshot(path, at+60)
            self.assertEqual(when, at)
            self.assertEqual(json.loads(counts), [0, 1, 0, 0, 0, 0])
            with self.assertRaises(ValueError):
                snapshot(path, at)
            Path(str(path)+'-wal').write_bytes(b'pending')
            with self.assertRaises(ValueError):
                snapshot(path, at+60)
