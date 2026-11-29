#!/usr/bin/env python3
"""Search, read, and explicitly maintain Command Center operational memory."""
import argparse
import json
import os
from pathlib import Path
import sys
import uuid

from cc_board import BoardClient, ReadError


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', default=os.environ.get('CC_URL', 'http://127.0.0.1:8080'))
    commands = parser.add_subparsers(dest='command', required=True)
    commands.add_parser('search').add_argument('query', nargs='?', default='')
    for name in ('get', 'history'):
        commands.add_parser(name).add_argument('id', type=uuid.UUID)
    commands.add_parser('save').add_argument('--input', type=Path, required=True)
    args = parser.parse_args()
    try:
        client = BoardClient(args.url)
        if args.command == 'search':
            result = client.get('memory', q=args.query)
        elif args.command in ('get', 'history'):
            result = client.get(f'memory/{args.id}' + ('/history' if args.command == 'history' else ''))
        else:
            with args.input.open('rb') as stream:
                data = stream.read(131073)
            if len(data) > 131072:
                raise ReadError('Input exceeds 128 KiB. Nothing was sent.')
            body = json.loads(data)
            if not isinstance(body, dict) or not isinstance(body.get('id'), str):
                raise ReadError('Expected a write object with a stable UUID.')
            ident = uuid.UUID(body['id'])
            print(f'Memory ID for recovery: {ident}', file=sys.stderr)
            result = client.mutate('POST', 'memory', body)
        print(json.dumps(result, ensure_ascii=False, indent=2))
    except (ReadError, OSError, ValueError) as error:
        print('cc-memory: ' + (str(error).replace('ticket', 'memory record').replace('Ticket', 'Memory record') if isinstance(error, ReadError) else 'Invalid input or unavailable input file'), file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
