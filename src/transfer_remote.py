"""Single fixed operation. JSON header and binary payload travel on stdin/stdout."""
import hashlib
import json
import os
import pwd
import secrets
import stat
import sys

MAX = 256 * 1024 * 1024
BLOCK = 65536
DIRECTORY = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
IN, OUT = sys.stdin.buffer, sys.stdout.buffer


def require(condition):
    if not condition:
        raise ValueError()


def checked(path):
    if path.startswith("~/"):
        path = pwd.getpwuid(os.getuid()).pw_dir + path[1:]
    require(path.startswith("/") and len(os.fsencode(path)) <= 4096)
    parts = path[1:].split("/")
    for part in parts:
        name = part.casefold()
        require(part and not part.startswith(".") and part == part.strip()
                and part.isprintable() and "\\" not in part)
        require(name not in {"id_rsa", "id_dsa", "id_ecdsa", "id_ed25519",
                             "authorized_keys", "known_hosts", "shadow", "passwd",
                             "netrc", "kubeconfig", "keyring", "auth.json", "hosts.yml",
                             "gcloud", "keychains", "private-keys-v1.d", "cookies"}
                and not name.startswith(("id_rsa", "id_dsa", "id_ecdsa", "id_ed25519", "ssh_host_"))
                and not name.endswith((".crt", ".p8", ".key", ".pem", ".p12", ".pfx", ".kdbx", ".jks",
                                       ".ppk", ".gpg", ".env", ".keystore", ".keytab"))
                and not any(word in name for word in ("credential", "password", "secret", "token", "private_key")))
    require(parts[0] not in {"dev", "proc", "sys", "etc", "run", "boot"})
    return parts


def identity(fd):
    s = os.fstat(fd)
    return [s.st_dev, s.st_ino]


def parent(req, *, preview=False, create=False):
    root, path = checked(req["root"]), checked(req["path"])
    require(len(path) > len(root) and path[:len(root)] == root)
    fd = os.open("/", DIRECTORY)
    missing = req.get("create", []) if create else []
    for i, name in enumerate(path[:-1]):
        if missing and i == len(path) - 1 - len(missing):
            # Confirm the exact nearest existing ancestor before any mkdir.
            require(i >= len(root) and identity(fd) == req["parent"])
            require(path[i:-1] == missing)
            writable_parent(fd)
        if missing and i >= len(path) - 1 - len(missing):
            # An intervening mkdir (including a symlink) invalidates the plan.
            os.mkdir(name, mode=0o700, dir_fd=fd)
            child = os.open(name, DIRECTORY, dir_fd=fd)
            os.fchmod(child, 0o700)
            writable_parent(child)
        else:
            try:
                child = os.open(name, DIRECTORY, dir_fd=fd)
            except FileNotFoundError:
                require(preview and i >= len(root) and len(path[i:-1]) <= 32)
                writable_parent(fd)
                return fd, path[-1], path[i:-1]
        os.close(fd)
        fd = child
    return fd, path[-1], []


def writable_parent(directory):
    meta = os.fstat(directory)
    require(meta.st_uid == os.getuid() and not meta.st_mode & 0o022)


def snapshot(fd, limit):
    s = os.fstat(fd)
    require(stat.S_ISREG(s.st_mode) and s.st_nlink == 1 and s.st_uid == os.getuid()
            and 0 <= s.st_size <= limit <= MAX)
    return identity(fd) + [s.st_size, s.st_mtime_ns, s.st_ctime_ns]


def send(obj):
    OUT.write(json.dumps(obj).encode()+b"\n")
    OUT.flush()


def source(req, directory, name):
    require(stat.S_ISREG(os.stat(name, dir_fd=directory, follow_symlinks=False).st_mode))
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
    version = snapshot(fd, req["limit"])
    info = dict(parent=identity(directory), version=version, size=version[2])
    stream = req["op"] == "read"
    if stream:
        require(all(req["expected"][key] == v for key, v in info.items()))
        send({"ready": True})
    digest = hashlib.sha256()
    left = info["size"]
    while left:
        chunk = os.read(fd, min(BLOCK, left))
        require(chunk)
        digest.update(chunk)
        if stream:
            OUT.write(chunk)
        left -= len(chunk)
    require(not os.read(fd, 1) and snapshot(fd, req["limit"]) == version)
    current = os.stat(name, dir_fd=directory, follow_symlinks=False)
    require([current.st_dev, current.st_ino] == version[:2])
    require(identity(parent(req)[0]) == info["parent"])
    info["sha256"] = digest.hexdigest()
    if stream:
        require(info == req["expected"])
        OUT.flush()
    else:
        send(info)


def destination(req, directory, name, missing):
    writable_parent(directory)
    if missing:
        send(dict(parent=identity(directory), create=missing))
        return
    try:
        os.stat(name, dir_fd=directory, follow_symlinks=False)
    except FileNotFoundError:
        pass
    else:
        raise FileExistsError()
    if req["op"] == "destination":
        send(dict(parent=identity(directory), create=[]))
        return
    require(req["op"] == "write")
    if not req.get("create"):
        require(identity(directory) == req["parent"])
    final_parent = identity(directory)
    size = req["size"]
    require(0 <= size <= req["limit"] <= MAX)
    os.umask(0o077)
    staging = ".cc-copy-" + secrets.token_hex(16)
    fd = os.open(staging, os.O_RDWR | os.O_EXCL | os.O_CREAT | os.O_NOFOLLOW,
                 0o600, dir_fd=directory)
    try:
        os.fchmod(fd, 0o600)
        send({"ready": True})
        with os.fdopen(fd, "r+b", closefd=False) as f:
            left = size
            while left:
                data = IN.read(min(BLOCK, left))
                require(data)
                f.write(data)
                left -= len(data)
            # EOF or a broken relay is not a commit. CC sends this only after
            # the source exits successfully and its own independent hash agrees.
            require(IN.read(1) == b"!" and not IN.read(1))
            f.flush()
            os.fsync(fd)
            f.seek(0)
            digest = hashlib.sha256()
            for chunk in iter(lambda: f.read(BLOCK), b""):
                digest.update(chunk)
            require(digest.hexdigest() == req["sha256"])
            require(snapshot(fd, req["limit"])[2] == size)
        require(identity(parent(req)[0]) == final_parent)
        # Linux linkat follows only our own open descriptor. The final name
        # must not exist, even if created concurrently after prepare.
        os.link("/proc/self/fd/"+str(fd), name, dst_dir_fd=directory, follow_symlinks=True)
    finally:
        os.unlink(staging, dir_fd=directory)
    os.fsync(directory)
    published = os.open(name, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW, dir_fd=directory)
    require(identity(published) == identity(fd) and stat.S_IMODE(os.fstat(fd).st_mode) == 0o600
            and snapshot(fd, req["limit"])[2] == size)
    send(dict(sha256=digest.hexdigest(), size=size))


def main():
    raw = IN.readline(32769)
    require(len(raw) <= 32768 and raw.endswith(b"\n"))
    req = json.loads(raw)
    os.umask(0o077)
    directory, name, missing = parent(req, preview=req["op"] == "destination",
                                      create=req["op"] == "write")
    if req["op"] in ("source", "read"):
        source(req, directory, name)
    else:
        destination(req, directory, name, missing)


try:
    main()
except Exception:
    sys.exit(1)
