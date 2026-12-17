#!/usr/bin/env python3
"""Review or acknowledge one Command wake batch. Never configures wakes."""
import argparse
from collections import Counter
import json
import os
import sys
import uuid

from cc_board import BoardClient, ReadError


def comparison(client):
    audit = client.get('command/wakes/routing')
    rows = audit['events']
    candidates = [r for r in rows if r['would_route'] in ('direct_chat', 'digest')]
    flags = [r for r in candidates if r['nearby_actions']]
    return {'mode': 'observe_only', 'since': audit['since'], 'review_at': audit['review_at'],
            'routes': dict(Counter(r['would_route'] for r in rows)),
            'would_defer': len(candidates), 'flagged': len(flags),
            'examples': [{k: r[k] for k in ('seq', 'batch', 'origin', 'signal', 'nearby_actions')} for r in flags[:12]],
            'note': 'Check flagged batches and unflagged samples before reporting. Nearby writes are correlations. Delivery remains unchanged.'}


def run(client, batch, owner=None):
    route = 'command/wakes'
    data = client.get(route)
    policy = data['policy']
    target = policy['owner']
    items = [item for item in data['pending'] if item['batch'] == batch]
    if not target or policy['paused'] or not items:
        raise ReadError('Batch unavailable, paused or already reviewed. No change made.')
    if owner is None:
        result = {'owner': target, 'batch': batch, 'events': items}
        if data.get('routing_review_batch') == batch:
            try:
                result['routing_review'] = comparison(client)
            except (ReadError, KeyError, ValueError):
                result['routing_review'] = 'Unavailable. Run cc_wakes.py comparison separately.'
        return result
    if target['key'] != owner:
        raise ReadError('Coordinator changed. No change made.')
    client.mutate('POST', route, {'action': 'ack', 'batch': batch, 'owner': owner})
    return {'acknowledged': batch}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', default=os.environ.get('CC_URL', 'http://127.0.0.1:8080'))
    commands = parser.add_subparsers(dest='command', required=True)
    commands.add_parser('comparison')
    for action in ('review', 'ack'):
        cmd = commands.add_parser(action)
        cmd.add_argument('batch', type=uuid.UUID)
        if action == 'ack':
            cmd.add_argument('--owner', required=True)
    args = parser.parse_args()
    try:
        client = BoardClient(args.url)
        result = comparison(client) if args.command == 'comparison' else run(client, str(args.batch), getattr(args, 'owner', None))
        print(json.dumps(result, ensure_ascii=False))
    except (ReadError, KeyError, ValueError) as error:
        print('cc-wakes:', str(error).replace('ticket', 'wake'), file=sys.stderr)
        sys.exit(1)
