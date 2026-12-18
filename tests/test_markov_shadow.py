"""Real pinned CLI, two throwaway loopback SSH servers, simulated MKV1 reader.
The forced command never executes the requested code or opens a provider.
"""
import hashlib
import json
import os
from pathlib import Path
import pwd
import socket
import sqlite3
import sys
import subprocess
import tempfile
import time
import unittest
from urllib.request import urlopen, Request
from urllib.error import HTTPError
import uuid

ROOT = Path(__file__).resolve().parents[1]
STUB = """#!/usr/bin/python3 -I
import json, os, struct, sys, time
from pathlib import Path
assert 'SSH_AUTH_SOCK' not in os.environ
cmd = os.environ['SSH_ORIGINAL_COMMAND']
if cmd == "exec '/usr/bin/python3' '--version'":
    if Path(__file__).with_name("fail").exists():
        print('Authorization: Bearer private-canary',file=sys.stderr)
        print('Permission denied: private-canary',file=sys.stderr)
        sys.exit(23)
    print('Python 3.12')
    sys.exit()
assert cmd.startswith('python3') and 'MKV1' in cmd
f = sys.stdin.buffer
v, m, n, size = struct.unpack('>4sIII', f.read(16))
assert v == b'MKV1' and json.loads(f.read(m))['interpreter'] == '/usr/bin/python3'
assert b'bin/gh' in f.read(n)
target = json.loads(f.read(size))['target']
with Path(__file__).with_name('requests').open('a') as log:
    print(target, file=log)
time.sleep(1)
def frame(k, data):
    sys.stdout.buffer.write(struct.pack('>cI', k, len(data))+data)
frame(b'D', b'private-canary')
frame(b'O', json.dumps(dict(target=target, graphql_cost=1, state='open', head='aabbccdd', queue=False,
                            checks='passed', reviews=[], comments=[], bots=[])).encode())
frame(b'X', bytes(4))
"""


def port():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        return s.getsockname()[1]


def stop(p):
    p.terminate()
    p.wait(timeout=10)


@unittest.skipUnless(os.environ.get('MARKOV_BIN') and os.environ.get('CC_BINARY'),
                     'set MARKOV_BIN and CC_BINARY to test loopback')
class Shadow(unittest.TestCase):
    def loopback(self, stub):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        d = Path(tmp.name)
        env = dict(HOME=str(d), PATH='/usr/bin:/bin', TMPDIR=str(d), SSH_AUTH_SOCK=str(d/'sock'))
        def daemon(args, **extra):
            proc = subprocess.Popen(args, cwd=d, env=dict(env, **extra))
            self.addCleanup(stop, proc)
            return proc
        daemon(['ssh-agent','-D','-a',d/'sock'])
        for name in ('client','target','relay'):
            subprocess.run(['ssh-keygen','-q','-t','ed25519','-N','','-f',d/name], check=True)
        subprocess.run(['ssh-add',d/'client'], env=env, check=True)
        (d/'stub').write_text(stub)
        (d/'stub').chmod(0o700)
        pins = ''
        config = ''
        for name in ('target','relay'):
            n = port()
            forwarding = 'AllowTcpForwarding no' if name=='target' else f'AllowTcpForwarding local\nPermitOpen 127.0.0.1:{target_port}'
            if name=='target':
                target_port=n
            (d/name).with_suffix('.conf').write_text(f"""ListenAddress 127.0.0.1
Port {n}
HostKey {d}/{name}
PidFile {d}/{name}.pid
AuthorizedKeysFile {d}/client.pub
StrictModes no
AuthenticationMethods publickey
PasswordAuthentication no
KbdInteractiveAuthentication no
UsePAM no
PermitUserRC no
AllowAgentForwarding no
X11Forwarding no
PermitTTY no
ForceCommand {d}/stub
{forwarding}
""")
            daemon(['/usr/sbin/sshd','-D','-e','-f',d/(name+'.conf')])
            pins+=f'[127.0.0.1]:{n} '+(d/(name+'.pub')).read_text()
            config+=f'Host {name}\n HostName 127.0.0.1\n Port {n}\n UserKnownHostsFile {d}/pins\n'
        # OpenSSH brackets numeric jump addresses in ssh -G output.
        config=config.replace("Host relay\n","Host 127.0.0.1\n")
        (d/'pins').write_text(pins)
        (d/'ssh.conf').write_text(config)
        user=pwd.getpwuid(os.getuid()).pw_name
        route=['fixture',user+'@target',None,str(d/'ssh.conf'),user+'@127.0.0.1']
        return d, env, daemon, config, route

    def test_observatory(self):
        self.observatory(False)

    def test_observatory_continuation(self):
        self.observatory(True)

    def observatory(self, continued):
        # No service IO. Verify the reviewed program reaches the far side intact.
        folder = ROOT / "workflows/observatory-collect"
        program = (folder / "collector.py").read_text()
        stub = """#!/usr/bin/python3 -I
import os, sys, hashlib
assert 'SSH_AUTH_SOCK' not in os.environ
assert os.environ['SSH_ORIGINAL_COMMAND'] == "exec '/usr/bin/python3' '-I' '-'"
from pathlib import Path
log = Path(__file__).with_name("observations")
index = len(log.read_text().splitlines()) if log.exists() else 0
with log.open("a") as f:
    print(index, file=f)
digest, reply = %r[index]
assert hashlib.sha256(sys.stdin.buffer.read()).hexdigest() == digest
print(reply)
"""
        run_id = str(uuid.uuid4())
        def response(source, outcome, reason):
            return (hashlib.sha256(source.encode()).hexdigest(), json.dumps(dict(
                outcome=outcome, reason=reason, started=continued, exception=outcome=='unknown',
                run_id=run_id if continued else None)))
        replies = [response(program, 'skipped', 'busy')]
        if continued:
            resume = program.replace('RESUME = None', f'RESUME = "{run_id}"')
            replies = [response(program, 'unknown', 'deadline'), response(resume, 'finished', 'complete')]
        stub = stub % replies
        d, env, daemon, _, route = self.loopback(stub)
        user, host = route[1].split('@')
        binary = Path(os.environ['MARKOV_BIN']).resolve()
        work = d/'run'
        work.mkdir(mode=0o700)
        workflow = (folder/'watch.yaml').read_text().replace(
            '__HOST__', json.dumps(host)).replace('__USER__', 'user: '+json.dumps(user))
        (work/'watch.yaml').write_text(workflow.replace('__COLLECTOR__', json.dumps(program)))
        subprocess.run([binary, 'validate', 'watch.yaml'], env=env, cwd=work, timeout=15, check=True)
        endpoint = hashlib.sha256(json.dumps(route,separators=(',',':')).encode()).hexdigest()
        config = d/'fixture.toml'
        config.write_text(f'[[hosts]]\nid="fixture"\nname="Lab"\nssh="{route[1]}"\nssh_config="{route[3]}"\nssh_jump="{route[4]}"\n')
        policy = d/'catalog'
        pins = dict(host='fixture', endpoint=endpoint, binary=str(binary),
                    sha256=hashlib.sha256(binary.read_bytes()).hexdigest(), lifecycle_verified=False)
        policy.write_text(json.dumps(pins))
        policy.chmod(0o600)
        addr=f'127.0.0.1:{port()}'
        daemon([Path(os.environ['CC_BINARY']).resolve(),'--config',config,'--listen',addr,
                '--web-dir',ROOT/'web/dist'],CC_JOBS_POLICY=str(policy))
        base='http://'+addr
        def cli(*args, success=True):
            result = subprocess.run([sys.executable,ROOT/'coordinator/tools/cc_jobs.py','--url',base,*args],
                                    env=env,capture_output=True,text=True,timeout=35)
            if success:
                self.assertEqual(result.returncode,0,result.stderr)
                return json.loads(result.stdout)
            self.assertNotEqual(result.returncode,0)
            return result.stderr
        for _ in range(100):
            try:
                with urlopen(base+'/api/v1/health',timeout=1):
                    break
            except OSError:
                time.sleep(.05)
        self.assertFalse(cli('list')['catalog']['registration_allowed'])
        pins['lifecycle_verified']=True
        policy.write_text(json.dumps(pins))
        definition=dict(name='Fixture',operation='observatory-collect.v1',machine='fixture',
                        timing=dict(kind='cron',expression='47 * * * *',timezone='America/New_York'),
                        singleton=True,parameters=dict(poll_seconds=1800 if continued else 90))
        (d/'job').write_text(json.dumps(definition))
        preview=cli('preview',d/'job')
        self.assertTrue(preview['registration_allowed'])
        job=preview['job']
        self.assertIn('409',cli('create',d/'job','--sha256',job['sha256'],'--instance','unlinked',success=False))
        self.assertEqual(cli('list')['jobs'],[])
        # Seed only the disposable DB clock. Real save/approval gates are tested in Rust.
        key=str(uuid.uuid4())
        row=dict(id=key,title='Fixture',revision=2,endpoint=endpoint,enabled=True,host='fixture',
                 path='',provider='markov',prompt='',singleton=True,timing=definition['timing'],
                 execution=dict(kind='workflow',profile='observatory-collect',revision=1,
                                targets={},notify='exceptions'))
        with sqlite3.connect(config.with_suffix('.board.sqlite3')) as db:
            db.execute('INSERT INTO managed_jobs(id,data) VALUES(?,?)',(key,json.dumps(job)))
            db.execute('INSERT INTO schedules VALUES(?,2,?,?)',(key,int(time.time()),json.dumps(row)))
        db.close()
        for _ in range(40):
            runs=cli('runs',key)
            if runs and runs[0]['phase']!='claimed':
                break
            time.sleep(.25)
        self.assertEqual(len(runs),1)
        self.assertEqual(runs[0]['phase'],'finished' if continued else 'skipped',runs)
        self.assertEqual(runs[0]['workflow']['job_digest']['reason'],'complete' if continued else 'busy')
        self.assertEqual(len((d/'observations').read_text().splitlines()), len(replies))
        self.assertFalse(runs[0]['workflow']['event_recorded'])

        # Inspect the real compiled sources with an enabled and paused job.
        url=base+'/api/v1/jobs/'+key
        def inspect():
            with urlopen(Request(url,headers={'X-CC-Workflow-View':'1'})) as response:
                return json.load(response)
        view=inspect()
        self.assertTrue(view['workflow']['matches'])
        self.assertEqual(view['workflow']['files']['collector.py'],program)
        self.assertNotIn(str(binary),json.dumps(view))
        definition['name']='Changed'
        (d/'job').write_text(json.dumps(definition))
        edit=dict(operation_id=str(uuid.uuid4()),revision=2,**cli('preview',d/'job')['job'])
        def update(intent):
            with urlopen(Request(url,data=json.dumps(intent).encode(),
                    headers={'Origin':base,'Content-Type':'application/json'})) as response:
                return json.load(response)
        with self.assertRaises(HTTPError) as active:
            update(edit)
        self.assertEqual(active.exception.code,409)
        active.exception.close()
        with sqlite3.connect(config.with_suffix('.board.sqlite3')) as db:
            db.execute("UPDATE schedules SET data=json_set(data,'$.enabled',json('false')),next_at=NULL WHERE id=?",(key,))
        db.close()
        self.assertEqual(inspect()['workflow'],view['workflow'])
        with self.assertRaises(HTTPError) as bad:
            update(dict(edit,enabled=True))
        self.assertEqual(bad.exception.code,422)
        bad.exception.close()
        receipt=update(edit)
        self.assertEqual(receipt,update(edit))
        self.assertFalse(receipt['after']['enabled'])
        self.assertEqual(receipt['after']['revision'],3)
        self.assertEqual(receipt['after']['job']['definition'],definition)

    def test_slot(self):
        d, env, daemon, config, route = self.loopback(STUB)
        pins = (d/"pins").read_text()
        (d/'cc.toml').write_text(f'''[[hosts]]
id="fixture"
name="Loopback"
ssh="{route[1]}"
ssh_config="{route[3]}"
ssh_jump="{route[4]}"
''')
        binary=Path(os.environ['MARKOV_BIN']).resolve()
        shadow=dict(id=str(uuid.uuid4()),approval='one-read-only-shadow',host='fixture',
                    slot=int(time.time()//60)*60, binary=str(binary),
                    endpoint=hashlib.sha256(json.dumps(route,separators=(',',':')).encode()).hexdigest(),
                    sha256=hashlib.sha256(binary.read_bytes()).hexdigest(),
                    targets=[dict(target='pr-'+str(i),repo='fixture/demo',number=i,ticket=i) for i in (1,2)])
        observed=[]
        def launch(enabled=True):
            (d/'policy').write_text(json.dumps(shadow))
            (d/'policy').chmod(0o600)
            addr='127.0.0.1:'+str(port())
            args=[Path(os.environ['CC_BINARY']).resolve(),'--config',d/'cc.toml','--listen',addr,
                  '--web-dir',ROOT/'web/dist']
            proc=daemon(args,**({'CC_MARKOV_SHADOW':str(d/'policy')} if enabled else {}))
            url='http://'+addr+'/api/v1/schedules/'+shadow['id']+'/runs'
            for _ in range(200):
                self.assertIsNone(proc.poll())
                try:
                    with urlopen(url,timeout=3) as r:
                        rows=json.load(r)
                except OSError:
                    time.sleep(.05)
                    continue
                if not enabled or (rows and rows[0]['phase']!='claimed'):
                    return proc,url,rows
                if rows and rows[0].get('step')=='inspect' and not observed:
                    log=url+'/'+rows[0]['workflow']['id']+'/output'
                    with urlopen(Request(log,headers={'X-CC-Workflow-View':'1'})) as r:
                        observed.append(json.load(r))
                time.sleep(.1)
            self.fail('shadow timed out')
        proc,url,rows=launch(False)
        self.assertEqual(rows,[])
        # Register a future hourly slot, without running a provider or an agent.
        origin = url.split('/api/')[0]
        fallback = str(uuid.uuid4())
        watch = dict(shadow, id=str(uuid.uuid4()), approval='hourly-read-only-watch',
                     fallback=fallback, slot=int(time.time()//3600)*3600+3900)
        entry = dict(title="Watch fixture", timing=dict(kind="cron", expression="5 * * * *",
                     timezone="America/New_York"), enabled=False, singleton=True,
                     host="fixture", path="/tmp", provider="pi", prompt="Fixture only")

        def post(base, path, payload):
            req = Request(base+'/api/v1/schedules'+path, data=json.dumps(payload).encode(),
                          headers={'Content-Type':'application/json', 'Origin':base})
            with urlopen(req,timeout=3) as result:
                return json.load(result)

        saved = post(origin, '', dict(id=fallback, entry=entry))
        stop(proc)
        (d/'watch').write_text(json.dumps(watch))
        (d/'watch').chmod(0o600)
        for enabled in (True, False):
            addr='127.0.0.1:'+str(port())
            origin='http://'+addr
            proc=daemon([Path(os.environ['CC_BINARY']).resolve(),'--config',d/'cc.toml',
                         '--listen',addr,'--web-dir',ROOT/'web/dist'],
                        **({'CC_MARKOV_WATCH':str(d/'watch')} if enabled else {}))
            for _ in range(100):
                self.assertIsNone(proc.poll())
                try:
                    with urlopen(origin+'/api/v1/schedules',timeout=3) as resp:
                        items={s["id"]:s for s in json.load(resp)}
                    if items.get(watch["id"],{}).get("enabled")==enabled:
                        break
                except OSError:
                    pass
                time.sleep(.05)
            else:
                self.fail("hourly registration/rollback timed out")
            self.assertFalse(items[fallback]["enabled"])
            self.assertEqual(items[watch["id"]]["next_at"],watch["slot"] if enabled else None)
            self.assertEqual(items[watch["id"]]["execution"]["notify"],"exceptions")
            if not enabled:
                with urlopen(Request(origin+'/api/v1/schedules/'+watch["id"]+'/workflow',
                        headers={'X-CC-Workflow-View':'1'})) as response:
                    view=json.load(response)
                self.assertTrue(view['archived'])
                self.assertEqual(view['execution'],items[watch["id"]]['execution'])
                self.assertIn('watch.yaml',view['files'])
            edit=dict(id=fallback, revision=saved["revision"], entry=entry)
            if enabled:
                with self.assertRaises(HTTPError) as locked:
                    post(origin, '', dict(edit, entry=dict(entry,enabled=True)))
                self.assertEqual(locked.exception.code,409)
                locked.exception.close()
                saved=post(origin,'',dict(edit,entry=dict(entry,prompt="Updated fallback")))
                self.assertFalse(saved["enabled"])
                self.assertIsNone(saved["next_at"])
                self.assertEqual(saved["prompt"],"Updated fallback")
            else:
                self.assertFalse(post(origin, '', edit)["enabled"])
            stop(proc)
        proc,url,rows=launch()
        row,=rows
        out=url+'/'+row['workflow']['id']+'/output'
        with self.assertRaises(HTTPError) as missing:
            urlopen(out)
        self.assertEqual(missing.exception.code,404)
        missing.exception.close()
        with urlopen(Request(out,headers={'X-CC-Workflow-View':'1'})) as r:
            data=json.load(r)
        self.assertEqual(row['phase'],'finished',(row,data))
        self.assertTrue(observed and not observed[0]['sealed'])
        self.assertIn('Started inspect', str(observed))
        self.assertEqual(row['complete'],2)
        self.assertEqual(row['query_costs'],{'pr-1':1,'pr-2':1})
        self.assertEqual(row['cli_exit_code'],0)
        self.assertFalse(row['workflow']['event_recorded'])
        self.assertTrue(data['sealed'])
        self.assertNotIn('private-canary',str((row,data)))
        stop(proc)
        proc,_,again=launch()
        self.assertEqual(rows,again)
        stop(proc)
        def failure():
            shadow.update(id=str(uuid.uuid4()),slot=int(time.time()//60)*60)
            proc,url,rows=launch()
            row,=rows
            out=url+'/'+row['workflow']['id']+'/output'
            with urlopen(Request(out,headers={'X-CC-Workflow-View':'1'})) as r:
                data=json.load(r)
            stop(proc)
            self.assertEqual(row['phase'],'failed')
            self.assertEqual(row['failed_step'],'preflight')
            self.assertEqual(row['cli_exit_code'],1)
            self.assertNotIn('private-canary',str((row,data)))
            self.assertTrue(data['sealed'])
            return row,str(data['lines'])

        (d/'fail').touch()
        bad,log=failure()
        self.assertEqual(bad['step_exit_code'],23)
        self.assertIn('Step stderr: Permission denied',log)
        self.assertIn('[redacted]',log)
        (d/'fail').unlink()
        # Simulate losing the configured identity after the preclaim check.
        empty=d/'empty'
        daemon(['ssh-agent','-D','-a',empty])
        for _ in range(100):
            if empty.exists(): break
            time.sleep(.02)
        (d/'ssh.conf').write_text('Host *\n IdentityAgent '+str(empty)+'\n IdentityFile none\n'+config)
        bad,log=failure()
        self.assertNotIn('step_exit_code',bad)
        self.assertIn('CLI stderr: SSH authentication: no usable identity',log)
        (d/'ssh.conf').write_text(config)
        (d/'pins').write_text(pins.replace((d/'target.pub').read_text(),(d/'relay.pub').read_text()))
        bad,log=failure()
        self.assertIn('SSH host key unknown or changed',log)
        self.assertEqual(sorted((d/'requests').read_text().splitlines()),['pr-1','pr-2'])
        # Empty inherited agent prevents the slot claim itself.
        env['SSH_AUTH_SOCK']=str(empty)
        shadow.update(id=str(uuid.uuid4()),slot=int(time.time()//60)*60)
        (d/'policy').write_text(json.dumps(shadow))
        addr='127.0.0.1:'+str(port())
        proc=daemon([Path(os.environ['CC_BINARY']).resolve(),'--config',d/'cc.toml',
                     '--listen',addr,'--web-dir',ROOT/'web/dist'],CC_MARKOV_SHADOW=str(d/'policy'))
        time.sleep(.6)
        with urlopen('http://'+addr+'/api/v1/schedules/'+shadow['id']+'/runs') as r:
            self.assertEqual(json.load(r),[])
        stop(proc)
