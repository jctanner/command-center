#!/usr/bin/env python3
"""Build and restart this checkout's CC backend, or start it after reboot (Linux)."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import signal
import socket
import sqlite3
import stat
import subprocess
import sys
import time
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
BINARY = ROOT / 'target/release/command-center'
STATE = ROOT / '.local/restart.json'


def fail(message):
    raise RuntimeError(message)


def private_json(path, value):
    temporary = path.with_suffix('.next')
    with temporary.open('w') as stream:
        json.dump(value, stream, indent=2)
    temporary.chmod(0o600)
    os.replace(temporary, path)


def start_identity(proc):
    return (proc / 'stat').read_text().rsplit(') ', 1)[1].split()[19]


def running():
    found = []
    for proc in Path('/proc').iterdir():
        if not proc.name.isdigit():
            continue
        try:
            argv = [os.fsdecode(a) for a in (proc / 'cmdline').read_bytes().split(b'\0') if a]
            exe = os.readlink(proc / 'exe').removesuffix(' (deleted)')
            if exe != str(BINARY) or os.readlink(proc / 'cwd') != str(ROOT):
                continue
            if proc.stat().st_uid != os.getuid():
                fail('Backend is owned by another user.')
            env = dict(os.fsdecode(a).split('=', 1) for a in (proc / 'environ').read_bytes().split(b'\0') if b'=' in a)
            found.append((proc, start_identity(proc), argv[1:], env))
        except (OSError, ValueError):
            continue
    if len(found) > 1:
        fail('Multiple release backends in this checkout; resolve them before restarting.')
    return found[0] if found else None


def option(args, name, default=None):
    for i, arg in enumerate(args):
        if arg == name:
            if i + 1 >= len(args):
                fail(f'Missing value for {name}.')
            return args[i + 1]
        if arg.startswith(name + '='):
            return arg.split('=', 1)[1]
    return default


def urls(args):
    result = ['http://' + option(args, '--listen', '127.0.0.1:8080')]
    for flag in ('--tailnet-listen', '--lan-listen'):
        if option(args, flag):
            result.append('http://' + option(args, flag))
    if option(args, '--public-origin'):
        result.append(option(args, '--public-origin').rstrip('/'))
    return list(dict.fromkeys(result))


def get(url):
    with urllib.request.urlopen(url, timeout=5) as response:
        return response.read()


def pane_processes():
    if not shutil.which('tmux'):
        return None
    result = subprocess.run(['tmux', 'list-panes', '-a', '-F', '#{pane_id}:#{pane_pid}'], capture_output=True, text=True)
    if result.returncode:
        if 'no server running' in result.stderr or 'No such file' in result.stderr:
            return []
        fail('Cannot snapshot tmux processes; inspect tmux before restarting.')
    return sorted(set(result.stdout.splitlines()))


def check_inflight(base, database):
    entries = json.loads(get(base + '/api/v1/agents/outbox'))['entries']
    if any(r['status'] == 'submitting' or (r.get('attachment') or {}).get('state') == 'copying' for r in entries):
        fail('Message delivery is in flight. Wait for it to finish, then run again.')
    if not database.exists():
        return
    with sqlite3.connect(database.as_uri() + '?mode=ro', uri=True) as db:
        tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        for table, field, phases in (
            ('agent_question_receipts', 'status', ('submitting',)),
            ('agent_trust_receipts', 'status', ('submitting',)),
            ('agent_restarts', 'state', ('checking',)),
            ('whiteboard_exports', 'state', ('rendering',)),
        ):
            if table in tables:
                rows = db.execute(f"SELECT json_extract(data,'$.{field}') FROM {table}") if table != 'whiteboard_exports' else db.execute("SELECT json_extract(metadata,'$.state') FROM whiteboard_exports")
                if any(row[0] in phases for row in rows):
                    fail(f'{table} has an in-flight operation; inspect it before restarting.')

        if 'file_transfers' in tables and db.execute(
                "SELECT 1 FROM file_transfers WHERE phase='copying' LIMIT 1").fetchone():
            fail("A file transfer is in progress. Inspect its receipt before restarting.")
        if 'agent_mode_switches' in tables:
            switches = [json.loads(row[0]) for row in db.execute(
                "SELECT data FROM agent_mode_switches WHERE json_extract(data,'$.state')='checking'"
            )]
            if switches:
                check_mode_switches(base, switches)


def prior_boot_switch(receipt):
    """A tmux pane number can be reused after reboot. Require two checks."""
    try:
        created = receipt['created']
        process = receipt['plan']['pane_process']
        pid, start = process['pid'], process['start']
        if (type(created) is not int or type(pid) is not int or pid <= 0
                or not isinstance(start, str) or not start.isdecimal()):
            return False
        boot = next(int(line.split()[1]) for line in Path('/proc/stat').read_text().splitlines()
                    if line.startswith('btime '))
        if not 0 < created < boot:
            return False
        try:
            current = Path(f'/proc/{pid}/stat').read_text().rsplit(')', 1)[1].split()[19]
        except FileNotFoundError:
            return True
        return current.isdecimal() and int(current) != int(start)
    except (OSError, ValueError, IndexError, KeyError, TypeError, StopIteration):
        return False


def check_mode_switches(base, switches):
    # A pane may still be alive under a linked session, so check the pane ID
    # across all windows rather than only its original session/window tuple.
    if any(r.get('host') != 'local' or not re.fullmatch(r'%[0-9]+', (r.get('target') or {}).get('pane') or '') for r in switches):
        fail('agent_mode_switches has an unresolved or unverifiable operation; inspect it before restarting.')
    inventory = json.loads(get(base + '/api/v1/hosts/local/inventory'))
    panes = {p['id'] for s in inventory['sessions'] for w in s['windows'] for p in w['panes']}
    for receipt in switches:
        pane = receipt['target']['pane']
        if pane in panes and not prior_boot_switch(receipt):
            fail(f'agent_mode_switches has an unresolved operation on local pane {pane}; inspect it before restarting.')
    print(f'Leaving {len(switches)} unresolved mode-switch receipt(s) intact. Their original local panes are gone.', flush=True)


def agent_has_identities(path):
    if not path:
        return False
    try:
        if not stat.S_ISSOCK(os.stat(path).st_mode):
            return False
        result = subprocess.run(
            ['ssh-add', '-l'], env={**os.environ, 'SSH_AUTH_SOCK': path},
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL, timeout=3, check=False,
        )
        return result.returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


def select_ssh_agent(env, caller):
    inherited = env.get('SSH_AUTH_SOCK')
    if agent_has_identities(caller):
        env['SSH_AUTH_SOCK'] = caller
    elif inherited != caller and agent_has_identities(inherited):
        print('Keeping the backend SSH agent. The caller agent has no usable identities.', flush=True)
    elif caller or inherited:
        fail('No SSH agent with loaded identities is available. Unlock your key in the calling shell and rerun.')


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, epilog='Initial setup: ./RESTART.sh --remember while CC is running. Cold-start overrides: ./RESTART.sh -- --config config.toml --listen 127.0.0.1:8080')
    parser.add_argument('--no-build', action='store_true', help='Use already built release binary and web/dist')
    parser.add_argument('--remember', action='store_true', help='Save current launch arguments only; do not restart')
    parser.add_argument('--dry-run', action='store_true', help='Show plan without saving, building or stopping')
    parser.add_argument('backend_args', nargs=argparse.REMAINDER, help='Explicit backend arguments after --')
    options = parser.parse_args(argv)
    os.umask(0o077)
    os.chdir(ROOT)
    local = ROOT / '.local'
    local.mkdir(exist_ok=True, mode=0o700)
    with (local / 'restart.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            fail('Another restart helper is running.')
        live = running()
        explicit = options.backend_args
        if explicit[:1] == ['--']:
            explicit = explicit[1:]
        if live:
            proc, identity, args, env = live
            if explicit and explicit != args:
                fail('Stop first or use the existing launch arguments; active listener changes are not implicit.')
        else:
            env = dict(os.environ)
            if explicit:
                args = explicit
            elif STATE.exists():
                if STATE.is_symlink() or STATE.stat().st_uid != os.getuid() or STATE.stat().st_mode & 0o077:
                    fail('Saved launch settings must be owner-only, owned by you, and not a symlink.')
                args = json.loads(STATE.read_text())['args']
            else:
                fail('No saved launch arguments. Use --remember while CC is running, or supply backend arguments after --.')
        if not isinstance(args, list) or not all(isinstance(a, str) and '\0' not in a for a in args):
            fail('Invalid saved launch arguments.')
        targets = urls(args)
        config = Path(option(args, '--config', 'config.toml')).resolve()
        database = config.with_suffix('.board.sqlite3')
        webdir = Path(option(args, '--web-dir', 'web/dist')).resolve()
        print(('Restart' if live else 'Start') + ' this checkout; access paths: ' + ', '.join(targets), flush=True)
        if options.dry_run:
            return 0
        if options.remember:
            if not live:
                fail('--remember requires a running backend.')
            private_json(STATE, {'args': args})
            print('Saved private launch arguments; backend left running.')
            return 0
        if 'CC_TRANSFER_POLICY' in os.environ:
            if os.environ['CC_TRANSFER_POLICY']:
                env['CC_TRANSFER_POLICY'] = os.environ['CC_TRANSFER_POLICY']
            else:
                env.pop('CC_TRANSFER_POLICY', None)
        select_ssh_agent(env, os.environ.get('SSH_AUTH_SOCK'))
        if not config.is_file():
            fail('Configured config file is missing; refusing to start with defaults.')
        if not live:
            host, port = option(args, '--listen', '127.0.0.1:8080').rsplit(':', 1)
            with socket.socket() as probe:
                probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                probe.bind((host, int(port)))
        backup = local / 'backups' / ('restart-' + time.strftime('%Y%m%d-%H%M%S') + '-' + str(time.time_ns()))
        backup.mkdir(parents=True)
        shutil.copy2(config, backup / config.name)
        for metadata in config.parent.glob(config.stem + '.*.json'):
            if metadata.is_file():
                shutil.copy2(metadata, backup / metadata.name)
        if live:
            shutil.copy2(proc / 'exe', backup / 'command-center')
        elif BINARY.exists():
            shutil.copy2(BINARY, backup / 'command-center')
        stage = local / ('restart-web-' + str(os.getpid()))
        try:
            if not options.no_build:
                subprocess.run(['cargo', 'build', '--release', '--locked'], check=True)
                if not (ROOT / 'web/node_modules').is_dir():
                    subprocess.run(['npm', 'ci', '--prefix', 'web'], check=True)
                subprocess.run(['npm', 'run', 'build', '--prefix', 'web', '--', '--outDir', str(stage)], check=True)
            if not BINARY.is_file() or not (stage if not options.no_build else webdir).joinpath('index.html').is_file():
                fail('Release binary or frontend missing; nothing stopped.')
            if env.get('CC_TRANSFER_POLICY'):
                subprocess.run([str(BINARY), '--check-transfer-policy', '--config', str(config)],
                               cwd=ROOT, env=env, check=True, timeout=10)
            before = pane_processes()
            if live:
                if start_identity(proc) != identity:
                    fail('Backend process changed during build; nothing stopped.')
                check_inflight(targets[0], database)
                pidfd = os.pidfd_open(int(proc.name))
                try:
                    if start_identity(proc) != identity:
                        fail('Backend process changed; nothing stopped.')
                    signal.pidfd_send_signal(pidfd, signal.SIGTERM)
                finally:
                    os.close(pidfd)
                # Let in-flight SSH helpers drain (20s timeout) before declaring failure.
                for _ in range(450):
                    try:
                        stopped = (proc / 'stat').read_text().rsplit(') ', 1)[1].split()[0] == 'Z'
                    except FileNotFoundError:
                        stopped = True
                    if stopped:
                        break
                    time.sleep(.1)
                else:
                    fail('Backend did not stop; no replacement started.')
            if running():
                fail('Another backend appeared during shutdown; no replacement started. Check for a service supervisor.')
            if database.exists():
                with sqlite3.connect(database) as source, sqlite3.connect(backup / database.name) as dest:
                    source.backup(dest)
            if (webdir).exists():
                shutil.copytree(webdir, backup / 'web-dist')
            if not options.no_build:
                webdir.mkdir(parents=True, exist_ok=True)
                for item in stage.iterdir():
                    if item.is_dir():
                        shutil.copytree(item, webdir / item.name, dirs_exist_ok=True)
                    elif item.name != 'index.html':
                        shutil.copy2(item, webdir / item.name)
                shutil.copy2(stage / 'index.html', webdir / 'index.html.next')
                os.replace(webdir / 'index.html.next', webdir / 'index.html')
            private_json(STATE, {'args': args})
            logpath = local / 'backend.log'
            logpath.touch(mode=0o600, exist_ok=True)
            logpath.chmod(0o600)
            with logpath.open('ab', buffering=0) as log:
                child = subprocess.Popen([str(BINARY), *args], cwd=ROOT, env=env, stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True)
            for _ in range(100):
                if child.poll() is not None:
                    fail(f'Backend startup failed; inspect {logpath}. No automatic retry. Backup: {backup}')
                try:
                    get(targets[0] + '/api/v1/health')
                    break
                except OSError:
                    time.sleep(.2)
            else:
                fail(f'Health check timed out; inspect {logpath}. No automatic retry.')
            for base in targets:
                get(base + '/api/v1/health')
                index = get(base + '/')
                if index != (webdir / 'index.html').read_bytes():
                    fail('Served index differs from deployed frontend.')
                for asset in re.findall(rb'(?:src|href)="(/assets/[^"]+)"', index):
                    relative = asset.decode().lstrip('/')
                    if get(base + '/' + relative) != (webdir / relative).read_bytes():
                        fail('Served entry asset differs from deployed frontend.')
            if child.poll() is not None or start_identity(Path('/proc') / str(child.pid)) is None:
                fail(f'New backend exited; inspect {logpath}.')
            if pane_processes() != before:
                fail('Local tmux pane process inventory changed; inspect before proceeding.')
            private_json(local / 'restart-result.json', {'pid': child.pid, 'access_paths': len(targets), 'pane_processes_unchanged': True, 'backup': str(backup), 'at': time.time()})
            print(f'CC is healthy on {len(targets)} access paths. tmux processes unchanged. Log: {logpath}', flush=True)
        finally:
            if stage.exists():
                shutil.rmtree(stage)
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (OSError, ValueError, KeyError, RuntimeError, subprocess.CalledProcessError) as error:
        print('RESTART: ' + str(error), file=sys.stderr)
        sys.exit(1)
