#!/usr/bin/env python3
"""Review or acknowledge one Command wake batch. Never configures wakes."""
import argparse
import hashlib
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


def observations(client, all_events=False):
    audit = client.get('command/wakes/routing')
    rows = audit['observations']
    kept = {row['batch'] for row in rows if not row['would_suppress']}
    candidates = [row for row in rows if row['would_suppress']]
    return {'mode': audit['mode'], 'rule_version': audit['rule_version'],
            'attempted_events': len(rows),
            'counts': dict(Counter(row['reason'] for row in rows)),
            'mixed_batches': len({row['batch'] for row in candidates} & kept),
            'events': rows if all_events else candidates}


def run(client, batch, owner=None, owner_hash=None):
    route = 'command/wakes'
    data = client.get(route)
    policy = data['policy']
    target = policy['owner']
    items = [item for item in data['pending'] if item['batch'] == batch]
    if not target or policy['paused'] or not items:
        raise ReadError('Batch unavailable, paused or already reviewed. No change made.')
    if owner_hash is not None:
        if hashlib.sha256(target['key'].encode()).hexdigest() != owner_hash:
            raise ReadError('Packet owner changed. No change made.')
        owner = target['key']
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
    commands.add_parser('observations').add_argument('--all', action='store_true')
    for action in ('review', 'ack'):
        cmd = commands.add_parser(action)
        cmd.add_argument('batch', type=uuid.UUID)
        if action == 'ack':
            group = cmd.add_mutually_exclusive_group(required=True)
            group.add_argument('--owner')
            group.add_argument('--owner-hash')
    args = parser.parse_args()
    try:
        client = BoardClient(args.url)
        if args.command == 'observations':
            result = observations(client, args.all)
        elif args.command == 'comparison':
            result = comparison(client)
        else:
            result = run(client, str(args.batch), getattr(args, 'owner', None), getattr(args, 'owner_hash', None))
        print(json.dumps(result, ensure_ascii=False))
    except (ReadError, KeyError, ValueError) as error:
        print('cc-wakes:', str(error).replace('ticket', 'wake'), file=sys.stderr)
        sys.exit(1)
