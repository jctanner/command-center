#!/usr/bin/env python3
"""Prepare, start once, or inspect a CC file transfer. No direct file access to either host."""
import argparse
import json
import os
from pathlib import Path
import sys
import urllib.error
import urllib.request
import uuid

from cc_read import Client, ReadError

DEFAULT = Path(__file__).resolve().parents[2] / '.local/coordinator-transfers'


def save(path, value):
    with path.open('x', encoding='utf-8') as f:
        json.dump(value, f)
        f.flush()
        os.fsync(f.fileno())
    directory = os.open(path.parent, os.O_DIRECTORY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def post(client, path, body):
    request = urllib.request.Request(client.url+'/api/v1/transfers/'+path, data=json.dumps(body).encode(),
                                     headers={'Content-Type': 'application/json', 'Origin': client.url})
    try:
        with client.opener.open(request, timeout=105) as result:
            return json.loads(result.read(65536))
    except urllib.error.HTTPError as exc:
        exc.close()
        raise ReadError(f'HTTP {exc.code}. Inspect the same UUID with status. Do not repeat the request.') from None
    except (ValueError, OSError, urllib.error.URLError):
        raise ReadError('Response uncertain. Inspect the same UUID with status only.') from None


def execute(args):
    client = Client(args.url)
    if args.action == 'status':
        return client.get('transfers/'+str(args.id))
    directory = args.store
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    if directory.is_symlink() or not directory.is_dir() or directory.stat().st_mode & 0o077 or directory.stat().st_uid != os.getuid():
        raise ReadError('Expected an owner-only transfer intent directory')
    if args.action == 'start':
        key = str(args.id)
        intent = json.loads((directory/(key+'.intent')).read_text())
        if intent['url'] != client.url or intent['request']['id'] != key:
            raise ReadError('Transfer ID or CC endpoint changed. Inspect status only.')
        plan = json.loads((directory/(key+'.grant')).read_text())
        current = client.get('transfers/'+key)
        if (current != plan['receipt'] or current['state'] != 'prepared'
                or current['request'] != intent['request']):
            raise ReadError('Transfer changed or already attempted. Inspect status only.')
        save(directory/(key+'.attempt'), dict(id=key))
        return post(client,key+'/start',dict(grant=plan['grant']))

    key = str(uuid.uuid4())
    hosts = {h['id']: h['connection_revision'] for h in client.get('hosts')}
    def side(host, path):
        if host not in hosts:
            raise ReadError('Use exact host IDs from cc_read.py hosts')
        return dict(host=host, path=path, connection_revision=hosts[host])
    request = dict(id=key, route=args.route, size=args.size, sha256=args.sha256,
                   source=side(args.source_host,args.source_path),
                   destination=side(args.destination_host,args.destination_path))
    save(directory/(key+'.intent'), dict(url=client.url,request=request))
    print('Transfer ID '+key, file=sys.stderr, flush=True)
    reply = post(client,'prepare',request)
    receipt = reply['receipt']
    if receipt['request'] != request or receipt['state'] != 'prepared':
        raise ReadError('Preview mismatch. Inspect status only.')
    save(directory/(key+'.grant'),reply)
    return receipt


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url',default=os.environ.get('CC_URL','http://127.0.0.1:8080'))
    parser.add_argument('--store',type=Path,default=DEFAULT)
    commands = parser.add_subparsers(dest='action',required=True)
    preview = commands.add_parser('prepare')
    for field in ('route','source-host','source-path','destination-host','destination-path','sha256'):
        preview.add_argument('--'+field,required=True)
    preview.add_argument('--size',type=int,required=True)
    for action in ('start','status'):
        commands.add_parser(action).add_argument('id',type=uuid.UUID)
    try:
        print(json.dumps(execute(parser.parse_args()),indent=2))
    except (ReadError,OSError,ValueError,KeyError) as error:
        sys.exit(str(error) if isinstance(error, ReadError) else 'Check private intent and receipt. Do not retry.')


if __name__=='__main__':
    main()
