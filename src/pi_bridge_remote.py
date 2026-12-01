"""Fixed-scope bridge deployment. Requests originate only from the CC backend."""
import contextlib
import fcntl
import hashlib
import json
import os
import stat
import sys
import tempfile
from pathlib import Path


def digest(data):
    return hashlib.sha256(data).hexdigest()


def bridge(request):
    home = Path.home().resolve(strict=True)
    path = home / '.pi' / 'agent' / 'extensions' / 'command-center.ts'
    write = request['action'] == 'install'
    if write and request['destination'] != str(path):
        raise ValueError('Bridge destination changed; inspect again')
    with contextlib.ExitStack() as stack:
        flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
        fd = os.open(home, flags)
        stack.callback(os.close, fd)
        for name in ('.pi', 'agent', 'extensions'):
            try:
                child = os.open(name, flags, dir_fd=fd)
            except FileNotFoundError:
                if not write:
                    return dict(pi_home=str(path.parent.parent), destination=str(path), installed_hash=None)
                if request['expected_hash'] is not None:
                    raise ValueError('Bridge changed; inspect again')
                try:
                    os.mkdir(name, 0o700, dir_fd=fd)
                except FileExistsError:
                    pass
                child = os.open(name, flags, dir_fd=fd)
            stack.callback(os.close, child)
            meta = os.fstat(child)
            if meta.st_uid != os.geteuid() or meta.st_mode & 0o022:
                raise ValueError('Bridge directory is not owner-controlled')
            fd = child
        if write:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)

        def installed():
            try:
                stream = os.open(path.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
            except FileNotFoundError:
                return None
            with os.fdopen(stream, 'rb') as f:
                meta = os.fstat(f.fileno())
                if not stat.S_ISREG(meta.st_mode) or meta.st_uid != os.geteuid() or meta.st_mode & 0o022 or meta.st_size > 131072:
                    raise ValueError('Bridge file is not a bounded owner-controlled regular file')
                data = f.read(131073)
                if len(data) > 131072:
                    raise ValueError('Bridge file exceeds limit')
                return digest(data)

        old = installed()
        if write:
            if old != request['expected_hash']:
                raise ValueError('Bridge changed; inspect again')
            data = request['source'].encode('utf-8')
            if len(data) > 131072 or digest(data) != request['bundle_hash']:
                raise ValueError('Invalid bundled bridge')
            if old != request['bundle_hash']:
                tmpfd, tmp = tempfile.mkstemp(prefix='.cc-pi-bridge-', dir=f'/proc/self/fd/{fd}')
                tmp = os.path.basename(tmp)
                try:
                    with os.fdopen(tmpfd, 'wb') as f:
                        f.write(data)
                        f.flush()
                        os.fsync(f.fileno())
                    if installed() != old:
                        raise ValueError('Bridge changed; inspect again')
                    if old is None:
                        os.link(tmp, path.name, src_dir_fd=fd, dst_dir_fd=fd, follow_symlinks=False)
                    else:
                        os.replace(tmp, path.name, src_dir_fd=fd, dst_dir_fd=fd)
                    os.fsync(fd)
                finally:
                    try:
                        os.unlink(tmp, dir_fd=fd)
                    except FileNotFoundError:
                        pass
                old = installed()
                if old != request['bundle_hash']:
                    raise ValueError('Installed bridge checksum could not be verified')
    return dict(pi_home=str(path.parent.parent), destination=str(path), installed_hash=old)


if __name__ == '__main__':
    try:
        print(json.dumps({'ok': bridge(json.load(sys.stdin))}))
    except ValueError as error:
        print(json.dumps({'error': str(error)}))
    except OSError:
        print(json.dumps({'error': 'Bridge path is unavailable, unsafe or busy; inspect before taking another action'}))
