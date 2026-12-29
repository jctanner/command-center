import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import unittest
import uuid

ROOT = Path(__file__).resolve().parents[1]


class StartTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.project = self.base / 'history' / 'projects' / re.sub('[^a-zA-Z0-9]', '-', str(ROOT))
        self.project.mkdir(parents=True)
        fake = self.base / 'claude'
        fake.write_text('#!/bin/sh\n[ "$CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY" = 1 ] || exit 1\npwd\nprintf "%s\\n" "$@"\n')
        fake.chmod(0o700)

    def start(self, *args):
        return subprocess.run([ROOT / 'START.sh', *args], cwd=self.base,
                              env=dict(os.environ, CLAUDE_CONFIG_DIR='history',
                                       PATH=f"{self.base}:{os.environ['PATH']}"),
                              capture_output=True, text=True)

    def history(self, day, **fields):
        sid = str(uuid.uuid4())
        row = dict(type='assistant', timestamp=f'2026-12-{day:02}T12:00:00Z',
                   cwd=str(ROOT), sessionId=sid)
        row.update(fields)
        (self.project / f'{sid}.jsonl').write_text(
            json.dumps(row) + '\n{"type":"system"}\n{"partial":')
        return sid

    def test_exact_resume_from_outside_workspace(self):
        chosen = self.history(10)
        self.history(5)
        self.history(11, isSidechain=True)
        self.history(12, cwd=str(ROOT.parent))
        self.history(13, sessionId=str(uuid.uuid4()))
        preview = self.start('--dry-run')
        self.assertEqual(preview.stdout, f'claude --resume {chosen}\n')
        result = self.start()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.splitlines(), [str(ROOT), '--resume', chosen])

    def test_no_implicit_new_session_or_arbitrary_tie_break(self):
        for tied in (False, True):
            if tied:
                self.history(8)
                self.history(8)
            result = self.start()
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(result.stdout, '')
