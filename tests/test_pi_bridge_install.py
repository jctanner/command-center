import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]


class PiBridgeInstall(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.target = self.home / '.pi/agent/extensions/command-center.ts'
        self.source = (ROOT / 'integrations/pi/command-center.ts').read_text()
        self.hash = hashlib.sha256(self.source.encode()).hexdigest()

    def action(self, action, **params):
        request = dict(action=action, source=self.source, bundle_hash=self.hash,
                       destination=str(self.target), expected_hash=None)
        request.update(params)
        out = subprocess.run(['python3', str(ROOT / 'src/pi_bridge_remote.py')],
                             input=json.dumps(request), text=True, capture_output=True, check=True,
                             cwd=self.home, env={**os.environ, 'HOME': str(self.home)})
        return json.loads(out.stdout)

    def test_inspect_install_and_update(self):
        self.assertIsNone(self.action('status')['ok']['installed_hash'])
        self.assertFalse(self.target.parent.exists())
        self.assertEqual(self.action('install')['ok']['installed_hash'], self.hash)
        self.assertEqual(self.target.stat().st_mode & 0o777, 0o600)
        self.target.write_text('custom version')
        old = self.action('status')['ok']['installed_hash']
        self.assertNotEqual(old, self.hash)
        self.assertIn('error', self.action('install'))
        self.assertEqual(self.target.read_text(), 'custom version')
        self.assertEqual(self.action('install', expected_hash=old)['ok']['installed_hash'], self.hash)

    def test_no_scope_changes_or_symlink_following(self):
        self.assertIn('error', self.action('install', destination=str(self.home / 'unrelated')))
        self.assertFalse(self.target.parent.exists())
        self.target.parent.mkdir(parents=True, mode=0o700)
        other = self.home / 'unrelated'
        other.write_text('keep')
        self.target.symlink_to(other)
        self.assertIn('error', self.action('status'))
        self.assertIn('error', self.action('install'))
        self.assertTrue(self.target.is_symlink())
        self.assertEqual(other.read_text(), 'keep')

if __name__ == '__main__':
    unittest.main()
