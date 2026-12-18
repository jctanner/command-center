"""Install a credential-free stdio tool in a new private temporary profile."""
import json
import os
from pathlib import Path
import shutil
import socket
import tempfile


def server_config(script):
    return {
        "command": "/usr/bin/bwrap",
        "args": [
            "--unshare-all", "--die-with-parent", "--new-session", "--clearenv",
            "--ro-bind", "/usr/lib", "/usr/lib", "--ro-bind", "/usr/lib64", "/usr/lib64",
            "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64",
            "--ro-bind", "/usr/bin/python3", "/usr/bin/python3",
            "--ro-bind", str(script), "/web_mcp.py", "--dev", "/dev",
            "--cap-drop", "ALL", "--", "/usr/bin/python3", "-IS", "/web_mcp.py",
        ],
        "exposure": "direct",
    }


def install(root):
    if socket.gethostname().split('.')[0] != 'p15':
        raise SystemExit("CC-244 is restricted to p15")
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    directory = Path(tempfile.mkdtemp(prefix='pi-', dir=root)).resolve()
    script = directory / "web_mcp.py"
    shutil.copyfile(Path(__file__).with_name(script.name), script)
    script.chmod(0o400)
    server = server_config(script)
    config = directory / "mcp.json"
    config.write_text(json.dumps({"mcpServers": {"cc-eval-web": server}}, indent=2))
    config.chmod(0o600)
    return directory


if __name__ == "__main__":
    os.umask(0o077)
    print(install(Path(__file__).resolve().parents[2] / ".local/0323"))
