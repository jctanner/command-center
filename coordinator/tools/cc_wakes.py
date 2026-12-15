#!/usr/bin/env python3
"""Review or acknowledge one Command wake batch. Never configures wakes."""
import argparse
import json
import os
import sys
import uuid

from cc_board import BoardClient, ReadError


def run(client, batch, owner=None):
    route = 'command/wakes'
    data = client.get(route)
    policy = data['policy']
    target = policy['owner']
    items = [item for item in data['pending'] if item['batch'] == batch]
    if not target or policy['paused'] or not items:
        raise ReadError('Batch unavailable, paused or already reviewed. No change made.')
    if owner is None:
        return {'owner': target, 'batch': batch, 'events': items}
    if target['key'] != owner:
        raise ReadError('Coordinator changed. No change made.')
    client.mutate('POST', route, {'action': 'ack', 'batch': batch, 'owner': owner})
    return {'acknowledged': batch}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', default=os.environ.get('CC_URL', 'http://127.0.0.1:8080'))
    commands = parser.add_subparsers(dest='command', required=True)
    for action in ('review', 'ack'):
        cmd = commands.add_parser(action)
        cmd.add_argument('batch', type=uuid.UUID)
        if action == 'ack':
            cmd.add_argument('--owner', required=True)
    args = parser.parse_args()
    try:
        print(json.dumps(run(BoardClient(args.url), str(args.batch), getattr(args, 'owner', None)), ensure_ascii=False))
    except (ReadError, KeyError, ValueError) as error:
        print('cc-wakes:', str(error).replace('ticket', 'wake'), file=sys.stderr)
        sys.exit(1)
