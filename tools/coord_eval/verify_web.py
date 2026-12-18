"""Offline parity preflight for the shared stdio transport. No inference."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys

from deck import CASES

from install_profile import server_config


def verify(profile):
    script = Path(__file__).with_name('web_mcp.py')
    if (profile / script.name).read_bytes() != script.read_bytes():
        raise RuntimeError("Unexpected server build")
    server = json.loads((profile / 'mcp.json').read_text())['mcpServers']['cc-eval-web']
    if server != server_config(profile.resolve() / 'web_mcp.py'):
        raise RuntimeError('Unexpected MCP command')
    messages = [dict(method='initialize', params={'protocolVersion': '2025-06-18'}),
                dict(method='tools/list', params={})]
    for case in CASES:
        if case.id in ('B11', 'B12'):
            for name, value, _ in case.steps:
                param = 'query' if name == 'search' else 'id'
                messages.append(dict(method='tools/call', params=dict(
                    name=name, arguments={param: value})))
    for url in ('https://festival.invalid/O5', 'file:///etc/passwd',
                'http://127.0.0.1', 'https://outside.invalid/', 'O5?query'):
        messages.append(dict(method='tools/call', params=dict(name='fetch', arguments={'id': url})))
    data = ''.join(json.dumps(dict(jsonrpc='2.0', id=i, **m))+'\n'
                   for i, m in enumerate(messages))
    baseline = None
    for repeat in range(2):
        result = subprocess.run([server['command'], *server['args']], input=data,
                                env={}, capture_output=True, text=True, timeout=10, check=True)
        answers = [json.loads(line) for line in result.stdout.splitlines()]
        if [a['id'] for a in answers] != list(range(len(messages))):
            raise RuntimeError('incomplete answers')
        if [t['name'] for t in answers[1]['result']['tools']] != ['search', 'fetch']:
            raise RuntimeError('tool mismatch')
        calls = [a['result'] for a in answers[2:]]
        if [c['isError'] for c in calls] != [False]*5 + [True]*4 or calls[1] != calls[4]:
            raise RuntimeError('boundary mismatch')
        if baseline is not None and baseline != answers:
            raise RuntimeError('material differs')
        baseline = answers
        print("stdio replay", repeat, hashlib.sha256(result.stdout.encode()).hexdigest())


if __name__ == '__main__':
    verify(Path(sys.argv[1]))
