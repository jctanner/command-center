"""One bounded host-side probe. Never start, attach or clean up a server."""
import concurrent.futures
import json
import os
import stat
import subprocess


def discover():
    uid = os.getuid()
    directory = os.path.join(os.environ.get('TMUX_TMPDIR') or '/tmp', 'tmux-%d' % uid)
    if not os.path.isabs(directory):
        return []
    try:
        info = os.lstat(directory)
    except FileNotFoundError:
        return []
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != uid or info.st_mode & 0o077:
        return []
    candidates = []
    with os.scandir(directory) as entries:
        for entry in entries:
            if entry.name == 'default' or not entry.name.isprintable():
                continue
            try:
                s = entry.stat(follow_symlinks=False)
            except OSError:
                continue
            if stat.S_ISSOCK(s.st_mode) and s.st_uid == uid:
                candidates.append((entry.path, s.st_dev, s.st_ino))
                if len(candidates) == 32:
                    break

    def probe(item):
        path, dev, ino = item
        try:
            run = subprocess.run(['tmux', '-N', '-S', path, 'display-message', '-p',
                                  '#{pid}'], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                 stderr=subprocess.DEVNULL, timeout=0.5)
            s = os.lstat(path)
            if (not run.returncode and run.stdout.strip().isdigit()
                    and (s.st_dev, s.st_ino) == (dev, ino)):
                return dict(path=path, identity='%d:%d:%d' % (dev, ino, int(run.stdout)))
        except (OSError, subprocess.TimeoutExpired, ValueError):
            pass
        return None

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        return [s for s in pool.map(probe, sorted(candidates)) if s]


if __name__ == '__main__':
    print(json.dumps(discover()))
