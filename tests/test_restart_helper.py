"""Exercise restart orchestration against a disposable backend, never production."""
import importlib.util
import json
import os
from pathlib import Path
import signal
import shutil
import socket
import subprocess
import tempfile
import time
import unittest
from unittest.mock import patch

REPO = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('restart_cc', REPO / 'tools/restart_cc.py')
r = importlib.util.module_from_spec(spec)
spec.loader.exec_module(r)


class RestartTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory(prefix='cc-restart-test-')
        self.root = Path(self.directory.name)
        binary = self.root / 'target/release/command-center'
        binary.parent.mkdir(parents=True)
        source = REPO / 'target/release/command-center'
        if not source.exists():
            self.skipTest('Build release backend first with cargo build --release')
        shutil.copy2(source, binary)
        web = self.root / 'web/dist'
        (web / 'assets').mkdir(parents=True)
        (web / 'index.html').write_text('<script src="/assets/test.js"></script>')
        (web / 'assets/test.js').write_text('// fixture')
        (self.root / 'config.toml').write_text('hosts = []\n')
        with socket.socket() as probe:
            probe.bind(('127.0.0.1', 0))
            port = probe.getsockname()[1]
        self.args = ['--config', 'config.toml', '--listen', f'127.0.0.1:{port}']
        self.cwd = Path.cwd()
        self.patches = [patch.object(r, 'ROOT', self.root), patch.object(r, 'BINARY', binary),
                        patch.object(r, 'STATE', self.root / '.local/restart.json'),
                        patch.object(r, 'pane_processes', return_value=['%fixture:123']),
                        patch.dict(os.environ)]
        for p in self.patches:
            p.start()
        os.environ.pop('SSH_AUTH_SOCK', None)

    def tearDown(self):
        live = r.running()
        if live:
            os.kill(int(live[0].name), signal.SIGTERM)
            try:
                os.waitpid(int(live[0].name), 0)
            except ChildProcessError:
                pass
        os.chdir(self.cwd)
        for p in reversed(self.patches):
            p.stop()
        self.directory.cleanup()

    def test_cold_start_saved_start_restart_and_dry_run(self):
        self.assertEqual(r.main(['--no-build', '--', *self.args]), 0)
        first = r.running()
        self.assertIsNotNone(first)
        self.assertEqual(r.main(['--remember']), 0)
        self.assertEqual(r.main(['--dry-run']), 0)
        self.assertEqual(r.running()[0], first[0])
        self.assertEqual(r.main(['--no-build']), 0)
        second = r.running()
        self.assertNotEqual(first[0], second[0])
        self.assertEqual(second[2], self.args)
        os.kill(int(second[0].name), signal.SIGTERM)
        os.waitpid(int(second[0].name), 0)
        self.assertEqual(r.main(['--no-build']), 0)  # Saved arguments after simulated reboot.
        saved = json.loads(r.STATE.read_text())
        self.assertEqual(saved, {'args': self.args})
        self.assertEqual(r.STATE.stat().st_mode & 0o777, 0o600)

    def test_build_stages_assets_before_restarting(self):
        r.main(['--no-build', '--', *self.args])
        before = r.running()[0]
        calls = []
        def build(command, **kwargs):
            calls.append(command)
            self.assertEqual(r.running()[0], before)
            if command[:3] == ['npm', 'run', 'build']:
                stage = Path(command[-1])
                shutil.copytree(self.root / 'web/dist', stage)
                (stage / 'assets/test.js').write_text('// updated fixture')
            return subprocess.CompletedProcess(command, 0)
        with patch.object(r.subprocess, 'run', side_effect=build):
            self.assertEqual(r.main([]), 0)
        self.assertNotEqual(r.running()[0], before)
        self.assertIn(['cargo', 'build', '--release', '--locked'], calls)
        self.assertEqual((self.root / 'web/dist/assets/test.js').read_text(), '// updated fixture')

    def test_build_failure_does_not_stop_live_backend(self):
        r.main(['--no-build', '--', *self.args])
        before = r.running()[0]
        with patch.object(r.subprocess, 'run', side_effect=subprocess.CalledProcessError(1, 'cargo')):
            with self.assertRaises(subprocess.CalledProcessError):
                r.main([])
        self.assertEqual(r.running()[0], before)

    def test_transfer_restart_guard(self):
        db = self.root / 'test.sqlite3'
        with r.sqlite3.connect(db) as conn, patch.object(r, 'get', return_value=b'{"entries":[]}'):
            conn.execute("CREATE TABLE file_transfers(phase TEXT)")
            conn.execute("INSERT INTO file_transfers VALUES('copying')")
            conn.commit()
            with self.assertRaisesRegex(RuntimeError, 'file transfer'):
                r.check_inflight('unused', db)
            conn.execute("UPDATE file_transfers SET phase='verified'")
            conn.commit()
            r.check_inflight('unused', db)

    def test_inflight_delivery_refuses_restart(self):
        r.main(['--no-build', '--', *self.args])
        before = r.running()[0]
        with patch.object(r, 'get', return_value=json.dumps({'entries': [{'status': 'submitting'}]}).encode()):
            with self.assertRaisesRegex(RuntimeError, 'in flight'):
                r.main(['--no-build'])
        self.assertEqual(r.running()[0], before)

    def test_warm_environment_is_preserved_but_caller_ssh_agent_wins(self):
        os.environ['CC_RESTART_TEST_VALUE'] = 'original'
        r.main(['--no-build', '--', *self.args])
        os.environ['CC_RESTART_TEST_VALUE'] = 'changed-in-caller'
        path = str(self.root / 'agent.sock')
        os.environ['SSH_AUTH_SOCK'] = path
        with patch.object(r, 'agent_has_identities', side_effect=lambda p: p == path):
            r.main(['--no-build'])
            environment = r.running()[3]
            self.assertEqual(environment['CC_RESTART_TEST_VALUE'], 'original')
            self.assertEqual(environment['SSH_AUTH_SOCK'], path)
            self.assertNotIn('env', json.loads(r.STATE.read_text()))

            os.environ['SSH_AUTH_SOCK'] = str(self.root / 'empty.sock')
            r.main(['--no-build'])
            self.assertEqual(r.running()[3]['SSH_AUTH_SOCK'], path)

        before = r.running()[0]
        with patch.object(r, 'agent_has_identities', return_value=False):
            with self.assertRaisesRegex(RuntimeError, 'No SSH agent with loaded identities'):
                r.main(['--no-build'])
        self.assertEqual(r.running()[0], before)

    def test_agent_probe_does_not_accept_an_empty_socket(self):
        with socket.socket(socket.AF_UNIX) as agent:
            path = str(self.root / 'agent.sock')
            agent.bind(path)
            for code, usable in [(0, True), (1, False), (2, False)]:
                with patch.object(r.subprocess, 'run', return_value=subprocess.CompletedProcess([], code)) as probe:
                    self.assertEqual(r.agent_has_identities(path), usable)
                    self.assertEqual(probe.call_args.kwargs['env']['SSH_AUTH_SOCK'], path)
                    self.assertEqual(probe.call_args.kwargs['stdout'], subprocess.DEVNULL)

    def test_mode_switch_blocks_if_pane_survives_in_any_session(self):
        receipt = {'host': 'local', 'target': {'session': '$0', 'pane': '%3'}}
        inventory = {'sessions': [{'id': '$7', 'windows': [{'panes': [{'id': '%3'}]}]}]}
        with patch.object(r, 'get', return_value=json.dumps(inventory).encode()):
            with self.assertRaisesRegex(RuntimeError, 'local pane %3'):
                r.check_mode_switches('http://fixture', [receipt])

    def test_reused_pane_requires_prior_boot_and_gone_original_process(self):
        receipt = {'host': 'local', 'target': {'pane': '%3'}, 'created': 100,
                   'plan': {'pane_process': {'pid': 222, 'start': '101'}}}
        inventory = {'sessions': [{'windows': [{'panes': [{'id': '%3'}]}]}]}
        with patch.object(r, 'get', return_value=json.dumps(inventory).encode()):
            for created, live, allowed in [(100, '202', True), (100, '101', False),
                                           (200, '202', False), (201, '202', False),
                                           (None, '202', False), (0, '202', False)]:
                stat = '222 (tmux) ' + '0 ' * 19 + live
                with self.subTest(created=created, live=live), patch.object(
                        Path, 'read_text', side_effect=['btime 200', stat]):
                    if allowed:
                        r.check_mode_switches('http://fixture', [receipt])
                    else:
                        with self.assertRaisesRegex(RuntimeError, 'local pane'):
                            r.check_mode_switches('http://fixture', [dict(receipt, created=created)])

    def test_missing_local_pane_allows_restart_but_remote_or_failed_scan_blocks(self):
        receipt = {'host': 'local', 'target': {'pane': '%3'}}
        with patch.object(r, 'get', return_value=b'{"sessions":[]}'):
            r.check_mode_switches('http://fixture', [receipt])
            with self.assertRaisesRegex(RuntimeError, 'unverifiable'):
                r.check_mode_switches('http://fixture', [{**receipt, 'host': 'remote'}])
        with patch.object(r, 'get', side_effect=OSError('Inventory unavailable')):
            with self.assertRaisesRegex(OSError, 'Inventory unavailable'):
                r.check_mode_switches('http://fixture', [receipt])

    def test_no_saved_settings_refuses_guessing_and_busy_port_refuses_start(self):
        with self.assertRaisesRegex(RuntimeError, 'No saved'):
            r.main(['--no-build'])
        with socket.socket() as listener:
            listener.bind(('127.0.0.1', int(self.args[-1].split(':')[1])))
            listener.listen()
            with self.assertRaises(OSError):
                r.main(['--no-build', '--', *self.args])
        self.assertIsNone(r.running())


if __name__ == '__main__':
    unittest.main()
