#!/usr/bin/env python3
"""Read and reconcile Command decisions. Never sends agent input."""
import argparse
import json
import os
import re
from pathlib import Path
import sys
import uuid

from cc_board import BoardClient, ReadError


def check_brief(brief):
    if not isinstance(brief, dict):
        raise ReadError('Supply a full decision brief.')
    for key in ('about', 'context', 'question', 'if_deferred', 'source', 'recommendation'):
        if not isinstance(brief.get(key), str) or not brief[key].strip():
            raise ReadError(f'Explain brief.{key} before saving.')
    if len(brief['about'].split()) < 4:
        raise ReadError('Name the project and explain its purpose in brief.about.')
    options = brief.get('options')
    effects = brief.get('consequences')
    if (not isinstance(options, list) or not isinstance(effects, list)
            or len(options) != len(effects)
            or any(not isinstance(e, str) or not e.strip() for e in effects)):
        raise ReadError('Supply one brief.consequences explanation per option, in order.')
    images = brief.get('images', [])
    if not isinstance(images, list) or len(images) > 4:
        raise ReadError('brief.images accepts up to four previews.')
    for n, image in enumerate(images, 1):
        prefix = f'Image {n}: '
        if not isinstance(image, dict) or set(image) - {'alt', 'title', 'path', 'host', 'export_id', 'snapshot'}:
            raise ReadError(prefix + 'Use title, alt and either host + path or export_id. No URLs or uploads.')
        for key, limit in [('title', 160), ('alt', 500)]:
            value = image.get(key)
            if not isinstance(value, str) or not value.strip() or len(value.encode()) > limit:
                raise ReadError(prefix + f'Supply {key} (up to {limit} bytes).')
        if 'export_id' in image:
            try:
                uuid.UUID(str(image['export_id']))
            except ValueError:
                raise ReadError(prefix + 'Use a ready whiteboard export UUID.') from None
            if 'host' in image or 'path' in image:
                raise ReadError(prefix + 'Use only one image source.')
        else:
            path = image.get('path')
            host = image.get('host')
            if (not isinstance(host, str) or not re.fullmatch(r'[a-zA-Z0-9_-]{1,80}', host)
                    or not isinstance(path, str) or len(path) < 2 or not path.startswith('/') or path.startswith('//')
                    or len(path.encode()) > 4096 or any(ord(c) < 32 for c in path)):
                raise ReadError(prefix + 'Supply a configured host ID and an absolute file path.')
    prose = ' '.join([brief['about'], brief['question'], brief['context'],
                      brief['recommendation'], brief['if_deferred'], *effects, *map(str, options)])
    if re.search(r'\bCC-\d+\b|#\d+', prose, re.I) and not brief.get('references'):
        print('Brief warning: give numbered work a descriptive title and a verified reference link when available.', file=sys.stderr)
    if re.search(r'\b(?:rebased?|force[- ]push|with[- ]lease|cherry[- ]pick|squash|PR|SHA)\b', prose, re.I):
        print('Brief warning: explain version-control terms inline, including what can be overwritten and what stops the update.', file=sys.stderr)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', default=os.environ.get('CC_URL', 'http://127.0.0.1:8080'))
    commands = parser.add_subparsers(dest='command', required=True)
    commands.add_parser('list')
    commands.add_parser('history').add_argument('id', type=uuid.UUID)
    commands.add_parser('save').add_argument('--input', type=Path, required=True)
    args = parser.parse_args()
    try:
        client = BoardClient(args.url)
        if args.command == 'list':
            result = client.get('decisions')
        elif args.command == 'history':
            result = client.get(f'decisions/{args.id}/history')
        else:
            with args.input.open('rb') as stream:
                data = stream.read(131073)
            if len(data) > 131072:
                raise ReadError('Input exceeds 128 KiB. Nothing was sent.')
            body = json.loads(data)
            if not isinstance(body, dict) or not isinstance(body.get('id'), str):
                raise ReadError('Expected a write object with a stable UUID.')
            if body.get('action') not in ('create', 'revise', 'supersede', 'apply'):
                raise ReadError('Use Command for human answers and snoozing.')
            if body['action'] in ('create', 'revise'):
                check_brief(body.get('brief'))
            ident = uuid.UUID(body['id'])
            print(f'Decision ID for recovery: {ident}', file=sys.stderr)
            result = client.mutate('POST', 'decisions', body)
        print(json.dumps(result, ensure_ascii=False, indent=2))
    except (ReadError, OSError, ValueError) as error:
        print('cc-decisions: ' + (str(error).replace('ticket', 'decision').replace('Ticket', 'Decision') if isinstance(error, ReadError) else 'Invalid input or unavailable input file'), file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
