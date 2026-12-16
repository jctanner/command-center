"""Validate CC SQLite backups offline. Import only numeric point-in-time counts."""
import argparse
import datetime
import json
from pathlib import Path
import sqlite3
import time
import re
from zoneinfo import ZoneInfo

STATES = ('backlog', 'ready', 'in_progress', 'review', 'blocked', 'done')


def snapshot(path, start):
    # Only consume complete, standalone backup files with a timestamped directory.
    at = int(path.stat().st_mtime)
    if path.is_symlink() or path.parent.is_symlink():
        raise ValueError('linked backup')
    name = path.parent.name if path.name == 'config.board.sqlite3' else path.name
    match = re.search(r'(\d{8}-\d{6})(?:-(\d{19}))?', name)
    if not match:
        raise ValueError('missing backup time')
    stamp = datetime.datetime.strptime(match[1], '%Y%m%d-%H%M%S').replace(tzinfo=ZoneInfo('America/New_York')).timestamp()
    if match[2] and int(match[2]) // 10**9 not in (stamp, stamp + 1):
        raise ValueError('inconsistent backup time')
    with path.open('rb') as f:
        header = f.read(100)
    # Fresh sqlite3_backup destination, single committed write, valid page count.
    if any(int.from_bytes(header[i:i+4], 'big') != 1 for i in (24, 40, 92)):
        raise ValueError('unverified standalone backup')
    if not stamp <= at <= min(start - 1, stamp + (3600 if match[2] else 60)):
        raise ValueError('invalid backup time')
    if any(f.exists() and f.stat().st_size for f in (Path(str(path) + ext) for ext in ('-wal', '-journal'))):
        raise ValueError('sidecar present')
    db = sqlite3.connect(path.resolve().as_uri() + '?immutable=1', uri=True)
    try:
        if db.execute('pragma quick_check').fetchall() != [('ok',)]:
            raise ValueError('inconsistent snapshot')
        counts = [0] * 6
        # The pre-OpenAPI schema predates ticket tombstones.
        if name.endswith('-pre-openapi.sqlite3') and not db.execute(
                "SELECT 1 FROM sqlite_master WHERE name='ticket_deletions'").fetchone():
            db.execute('CREATE TEMP TABLE ticket_deletions(id TEXT)')
        for state, updated, match in db.execute("""
          SELECT json_extract(data,'$.status'),json_extract(data,'$.updated_at'),
                 id=json_extract(data,'$.id') AND version=json_extract(data,'$.revision')
          FROM tickets WHERE id NOT IN (SELECT id FROM ticket_deletions)
        """):
            if not match or not isinstance(updated, int) or not 0 < updated <= at:
                raise ValueError('invalid ticket')
            counts[STATES.index(state)] += 1
        return at, json.dumps(counts)
    finally:
        db.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    with sqlite3.connect('file:config.board.sqlite3?mode=rw', uri=True) as db:
        start = int(time.time())
        if args.apply:
            start = db.execute('SELECT at FROM telemetry_start').fetchone()[0]
        rows = []
        folder = Path('.local/backups')
        for path in [*folder.glob('*/config.board.sqlite3'), *folder.glob('*-pre-openapi.sqlite3')]:
            try:
                rows.append(snapshot(path, start))
            except (ValueError, sqlite3.Error, OSError) as exc:
                print('Skipped', path.parent.name, exc)
        print('Checked snapshots', len(rows))
        if rows:
            print('First snapshot', datetime.datetime.fromtimestamp(min(rows)[0]).isoformat())
        if args.apply:
            db.executemany('INSERT OR IGNORE INTO telemetry_counts VALUES (?,?)', rows)
            print('Inserted', db.total_changes)
