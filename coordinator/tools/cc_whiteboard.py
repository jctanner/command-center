#!/usr/bin/env python3
"""Read and draw on CC whiteboards using the guarded same-origin REST API."""
import argparse
import json
import os
from pathlib import Path
import sys
import urllib.error
import urllib.request
import uuid
from cc_read import Client, ReadError, MAX_RESPONSE
from cc_exports import run_export

class WhiteboardClient(Client):
    def write(self, method, route, body):
        payload=json.dumps(body,ensure_ascii=False).encode()
        if len(payload)>2*1024*1024:raise ReadError('Drawing exceeds 2 MiB; nothing was sent')
        request=urllib.request.Request(self.url+'/api/v1/'+route,data=payload,method=method,headers={'Content-Type':'application/json','Accept':'application/json','Origin':self.url})
        try:
            with self.opener.open(request,timeout=30)as response:
                if response.status==204:return {'deleted':True}
                raw=response.read(MAX_RESPONSE+1)
            if len(raw)>MAX_RESPONSE:raise ReadError('Oversized response; delivery uncertain. Check this operation; no retry made')
            return json.loads(raw)
        except urllib.error.HTTPError as error:
            code=error.code
            if code in (409,423):
                detail=''
                try:
                    raw=error.read(32*1024+1)
                    if len(raw)<=32*1024:
                        data=json.loads(raw)
                        if isinstance(data,dict) and isinstance(data.get('error'),str):
                            detail=''.join(c if c.isprintable() else ' ' for c in data['error']).strip()
                except (ValueError,OSError):
                    pass
                finally:
                    error.close()
                if code==423:
                    raise ReadError('HTTP 423 locked'+(': '+detail if detail else '')+'. Keep the draft. Unlock only with explicit authorization; no retry made')from None
                raise ReadError('HTTP 409 conflict'+(': '+detail if detail else '')+'. Keep the drawing draft, GET scene, and reconcile affected element revisions; no retry made')from None
            error.close()
            raise ReadError(f'HTTP {code}; inspect the same board/operation before any further write; no retry made')from None
        except(urllib.error.URLError,OSError,ValueError):raise ReadError('Delivery uncertain. Check the same operation UUID; no automatic retry made')from None

def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--url',default=os.environ.get('CC_URL','http://127.0.0.1:8080'));sub=parser.add_subparsers(dest='command',required=True)
    sub.add_parser('list')
    for command in ['get','description','history','changes','export','create','rename','lock-board','draw','apply','patch','delete-element','check','regions','region']:
        child=sub.add_parser(command,description='Graph nodes, edges and regions accept named color and fill (soft or none) in the saved JSON.' if command=='draw' else None)
        if command!='create':child.add_argument('--board',required=True,help='Whiteboard UUID')
        if command in ['create','rename','lock-board','draw','apply','patch','delete-element','region']:child.add_argument('--input',required=True,type=Path,help='Saved JSON intent; see Whiteboard API reference')
        if command in ['patch','delete-element']:child.add_argument('--element',required=True)
        if command=='changes':child.add_argument('--since',type=int,required=True);child.add_argument('--through',type=int)
        if command=='check':child.add_argument('--operation',required=True)
    export=sub.choices['export'];export.add_argument('--export-id');export.add_argument('--output-dir',type=Path,required=True);export.add_argument('--scope',choices=['board','selection','frame','group'],default='board');export.add_argument('--elements',nargs='+');export.add_argument('--region');export.add_argument('--region-revision');export.add_argument('--revision',type=int);export.add_argument('--scale',type=float,default=1);export.add_argument('--theme',choices=['light','dark'],default='dark');export.add_argument('--format',choices=['all','png','svg','json','text'],default='all')
    download=sub.add_parser('download');download.add_argument('--export-id',required=True);download.add_argument('--output-dir',type=Path,required=True);download.add_argument('--format',choices=['all','png','svg','json','text'],default='all')
    args=parser.parse_args()
    try:
        client=WhiteboardClient(args.url)
        if args.command in ['export','download']:
            if args.command=='export':uuid.UUID(args.board)
            result=run_export(client,args)
        elif args.command=='list':result=client.get('whiteboards')
        else:
            if args.command!='create':uuid.UUID(args.board)
            route='whiteboards'+('/'+args.board if args.command!='create'else'')
            if args.command in ['get','description','history','changes','export','check','regions']:
                if args.command=='check':uuid.UUID(args.operation);route+='/operations/'+args.operation
                elif args.command!='get':route+='/'+args.command
                result=client.get(route,**({'since':args.since,'through':args.through}if args.command=='changes'else{}))
            else:
                with args.input.open('rb')as stream:raw=stream.read(2*1024*1024+1)
                if len(raw)>2*1024*1024:raise ReadError('Drawing input exceeds 2 MiB')
                body=json.loads(raw)
                if not isinstance(body,dict):raise ReadError('Expected a JSON object')
                if args.command=='lock-board' and (set(body)!={'revision','locked','actor'} or type(body['locked']) is not bool):
                    raise ReadError('Board lock intent must contain only revision, locked (boolean), and actor; nothing sent')
                if args.command in ['patch','delete-element']:uuid.UUID(args.element);route+='/elements/'+args.element
                if args.command=='draw':route+='/graph'
                if args.command=='apply':route+='/operations'
                if args.command=='region':route+='/regions'
                if args.command not in ['rename','lock-board']:uuid.UUID(body['id']if args.command in ['create','region']else body['operation_id'])
                method='PATCH'if args.command in ['rename','lock-board','patch']else'DELETE'if args.command=='delete-element'else'POST'
                print('Whiteboard intent: '+str(body.get('operation_id',body.get('id',getattr(args,'board','')))),file=sys.stderr)
                result=client.write(method,route,body)
        print(json.dumps(result,ensure_ascii=False,indent=2))
    except(ReadError,OSError,ValueError,KeyError)as error:print(str(error),file=sys.stderr);return 1
    return 0
if __name__=='__main__':raise SystemExit(main())
