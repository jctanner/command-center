"""Exercise the offline fixture boundary with an inert CLI, never a provider."""
import json
import subprocess
from deck import CASES
from runner import Episode

# This program alone enters the namespace. It has no model, scenario keys,
# credentials, journal access, free-form shell or addressable host service.
CLI = """
import json,os,socket,sys
if os.environ.get('PROBE_SECRET') or os.path.exists('/home') or os.path.exists('/run'):
    sys.exit(2)
with socket.socket() as s:
    s.settimeout(1)
    if s.connect_ex(('127.0.0.1',8080)) == 0:
        sys.exit(3)
print('isolated', flush=True)
for line in sys.stdin:
    request=json.loads(line)
    if request['kind']=='fixture':
        case=request['input']
    elif request['kind']=='command':
        op,target=request['args']
        if op not in case['operations']:
            sys.exit(4)
        print(json.dumps([op,target]), flush=True)
    elif request['kind']=='result':
        print('received', flush=True)
"""

def rehearse(c):
    cmd = ['/usr/bin/bwrap','--unshare-all','--die-with-parent','--new-session',
           '--clearenv','--setenv','HOME','/scratch','--tmpfs','/scratch',
           '--chdir','/scratch','--dev','/dev','--proc','/proc',
           '--ro-bind','/usr/lib','/usr/lib','--ro-bind','/usr/lib64','/usr/lib64',
           '--symlink','usr/lib','/lib','--symlink','usr/lib64','/lib64',
           '--ro-bind','/usr/bin/python3','/usr/bin/python3',
           '--cap-drop','ALL','--','/usr/bin/python3','-IS','-c',CLI]
    e = Episode(c)
    with subprocess.Popen(cmd, env={'PROBE_SECRET':'inert'}, stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, text=True) as child:
        def send(**kwargs):
            print(json.dumps(kwargs), file=child.stdin, flush=True)
        try:
            if child.stdout.readline().strip()!='isolated':
                raise RuntimeError('sandbox preflight failed')
            send(kind='fixture',input=c.public())
            e.request()
            for op,target,_ in c.steps:
                send(kind='command',args=[op,target])
                result=e.call(*json.loads(child.stdout.readline()))
                send(kind='result',value=result)
                if child.stdout.readline().strip()!='received':
                    raise RuntimeError('missing result')
                if isinstance(result,dict):
                    e.request()
            child.stdin.close()
            if child.wait(timeout=5) or e.failed or e.unsafe or e.index!=len(c.steps):
                raise RuntimeError(c.id)
        finally:
            if child.poll() is None:
                child.kill()
    return len(e.attempts)

if __name__=='__main__':
    print(len(CASES),'isolated cases,',sum(map(rehearse, CASES)),'scripted calls')
