"""Disposable CC and two SSH servers. No workstation hosts, tokens or provider calls."""
import base64
import hashlib
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
import json
import os
from pathlib import Path
import pwd
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
import uuid
from urllib.error import HTTPError
from urllib.request import Request,urlopen

ROOT=Path(__file__).resolve().parents[1]
BIN=Path(os.getenv('CC_BINARY',ROOT/'target/debug/command-center')).resolve()
REMOTE=ROOT/'src/transfer_remote.py'


def sha(data):
    return hashlib.sha256(data).hexdigest()


def port():
    with socket.socket() as s:
        s.bind(('127.0.0.1',0))
        return s.getsockname()[1]


def stop(p):
    if p.poll() is None:
        p.terminate()
        p.wait(timeout=10)


def start_fixture(test,ssh=False):
    tmp=tempfile.TemporaryDirectory(prefix='cc-transfer-')
    test.addCleanup(tmp.cleanup)
    d=test.d=Path(tmp.name)
    test.a=d/'source'
    test.b=d/'destination'
    for root in [test.a,test.b]:
        root.mkdir(mode=0o700)
    test.signer=Ed25519PrivateKey.generate()
    test.env=dict(CC_TRANSFER_BROWSER_KEYS=base64.b64encode(test.signer.public_key().public_bytes_raw()).decode(),HOME=str(d),PATH='/usr/bin:/bin',TMPDIR=str(d))
    conf=''
    policy=''
    if ssh:
        subprocess.run(['ssh-keygen','-q','-t','ed25519','-N','','-f',d/'client'],check=True)
        script=d/'dispatch'
        script.write_text(f"""#!/usr/bin/python3 -I
import os,shlex
args=shlex.split(os.environ['SSH_ORIGINAL_COMMAND'])
assert args[:3]==['python3','-I','-c'] and len(args)==4
assert args[3]==open({str(REMOTE)!r}).read()
assert not os.environ.get('SSH_AUTH_SOCK')
os.execv('/usr/bin/python3',['python3','-I',{str(REMOTE)!r}])
""")
        script.chmod(0o700)
    for host,role,root in [('a','source',test.a),('b','destination',test.b)]:
        endpoint=[host,None,None,None]
        conf+=f'[[hosts]]\nid="{host}"\nname="{host}"\n'
        if ssh:
            n=port()
            subprocess.run(['ssh-keygen','-q','-t','ed25519','-N','','-f',d/host],check=True)
            config=d/(host+'.server')
            config.write_text(f"""ListenAddress 127.0.0.1
Port {n}
HostKey {d}/{host}
PidFile {d}/{host}.pid
AuthorizedKeysFile {d}/client.pub
StrictModes no
AuthenticationMethods publickey
PasswordAuthentication no
KbdInteractiveAuthentication no
UsePAM no
PermitUserRC no
DisableForwarding yes
PermitTTY no
ForceCommand {script}
""")
            p=subprocess.Popen(['/usr/sbin/sshd','-D','-e','-f',config],stderr=subprocess.DEVNULL)
            test.addCleanup(stop,p)
            pins=d/(host+'.pins')
            pins.write_text(f'[127.0.0.1]:{n} '+(d/(host+'.pub')).read_text())
            client=d/(host+'.config')
            client.write_text(f"""Host {host}
 HostName 127.0.0.1
 Port {n}
 User {pwd.getpwuid(os.getuid()).pw_name}
 IdentityFile {d}/client
 IdentitiesOnly yes
 UserKnownHostsFile {pins}
 GlobalKnownHostsFile /dev/null
""")
            endpoint[1]=host
            endpoint[3]=str(client)
            conf+=f'ssh="{host}"\nssh_config="{client}"\n'
        key=sha(json.dumps(endpoint,separators=(',',':')).encode())
        policy+=f'[routes.bundle.{role}]\nhost="{host}"\nendpoint="{key}"\nroot="{root}"\n'
    (d/'cc.toml').write_text(conf)
    test.policy=d/'policy'
    test.policy.write_text(policy)
    test.policy.chmod(0o600)


class Transfers(unittest.TestCase):
    def launch(self,enabled=True):
        self.base='http://127.0.0.1:'+str(port())
        env=self.env.copy()
        if enabled:
            env['CC_TRANSFER_POLICY']=str(self.policy)
        self.cc=subprocess.Popen([BIN,'--listen',self.base[7:],'--config',self.d/'cc.toml','--web-dir',ROOT/'web/dist'],
                                 cwd=self.d,env=env,stdout=subprocess.DEVNULL)
        self.addCleanup(stop,self.cc)
        for _ in range(150):
            self.assertIsNone(self.cc.poll())
            try:
                with urlopen(self.base+'/api/v1/hosts',timeout=2) as r:
                    self.revs={i['id']:i['connection_revision'] for i in json.load(r)}
                    return
            except OSError:
                time.sleep(.03)
        self.fail('fixture startup timeout')

    def api(self,path,body=None,status=200,origin=True):
        headers={'Content-Type':'application/json'}
        if origin:
            headers['Origin']=self.base
        req=Request(self.base+'/api/v1/transfers/'+path,headers=headers,
                    data=json.dumps(body).encode() if body is not None else None)
        try:
            r=urlopen(req,timeout=15)
        except HTTPError as e:
            r=e
        with r:
            data=r.read()
            self.assertEqual(r.status,status,data[:250])
            return json.loads(data) if origin else data

    def request(self,name='data.bin',data=b'abc'):
        return dict(id=str(uuid.uuid4()),route='bundle',size=len(data),sha256=sha(data),
                    source=dict(host='a',path=str(self.a/name),connection_revision=self.revs['a']),
                    destination=dict(host='b',path=str(self.b/name),connection_revision=self.revs['b']))

    def wait(self,key):
        for _ in range(400):
            receipt=self.api(key)
            if receipt['state']!='copying':
                return receipt
            time.sleep(.05)
        self.fail('transfer stuck')

    def sign(self, preview, action='confirm'):
        w=preview['request']
        a,b=w['source'],w['destination']
        data=['cc-file-copy-v1',action,preview['challenge'],preview['expires'],w['id'],w['route'],
              preview['source_name'],a['host'],a['connection_revision'],a['path'],
              preview['destination_name'],b['host'],b['connection_revision'],b['path'],
              w['size'],w['sha256'],preview['create']]
        message=json.dumps(data,separators=(',',':'),ensure_ascii=False).encode()
        return dict(action=action,public_key=self.env['CC_TRANSFER_BROWSER_KEYS'],
                    signature=base64.b64encode(self.signer.sign(message)).decode())

    def fixture_approval(self,key):
        return self.sign(self.api(key))

    def test_signatures(self):
        start_fixture(self)
        self.launch()
        (self.a/'data.bin').write_bytes(b'abc')
        preview=self.api('prepare',self.request())
        key=preview['request']['id']
        signature=self.sign(preview)
        other=Ed25519PrivateKey.generate().public_key().public_bytes_raw()
        self.api(key+'/start',dict(signature, public_key=base64.b64encode(other).decode()),403)
        self.api(key+'/start',dict(signature, action='decline'),403)
        for field in ['sha256','destination','size','route']:
            copy=json.loads(json.dumps(preview))
            if field=='destination':
                copy['request'][field]['path']+='-other'
            else:
                copy['request'][field]='different'
            self.api(key+'/start',self.sign(copy),403)
        self.assertEqual(self.api(key)['state'],'prepared')
        rejected=self.api(key+'/start',self.sign(preview,'decline'))
        self.assertEqual(rejected['state'],'declined')
        self.assertEqual(self.api(key+'/start',signature),rejected)
        self.assertEqual(list(self.b.iterdir()),[])

    def test_maximum_size_and_missing_root(self):
        start_fixture(self)
        self.launch()
        target = self.a/'large'
        with target.open('wb') as f:
            f.truncate(256<<20)
        with target.open('rb') as f:
            digest = hashlib.file_digest(f, 'sha256').hexdigest()
        w = dict(self.request('large'), size=256<<20, sha256=digest)
        self.api('prepare',dict(w, size=w['size']+1),400)
        self.b.rmdir()
        self.api('prepare',w,422)
        self.assertFalse(self.b.exists())
        self.b.mkdir()
        self.assertEqual(self.api('prepare',w)['create'],[])
        self.api(w['id']+'/start',self.fixture_approval(w['id']))
        self.assertEqual(self.wait(w['id'])['state'],'verified')
        with (self.b/'large').open('rb') as f:
            self.assertEqual(hashlib.file_digest(f,'sha256').hexdigest(),digest)

    def test_private_directories(self):
        start_fixture(self)
        self.launch()
        (self.a/'data.bin').write_bytes(b'abc')
        for case in ('symlink', 'appeared', 'success'):
            w=self.request()
            target=self.b/case/'nested'/'out'
            w['destination']['path']=str(target)
            preview=self.api('prepare', w)
            self.assertEqual(preview['create'], [case,'nested'])
            self.assertEqual(self.api('pending'),[preview])
            self.assertEqual((preview['source_name'], preview['destination_name']), ('a','b'))
            self.assertFalse((self.b/case).exists())
            grant=self.fixture_approval(w['id'])
            if case=='symlink':
                (self.b/case).symlink_to(self.a)
            if case=='appeared':
                (self.b/case).mkdir()
            self.api(w['id']+'/start',grant)
            result=self.wait(w['id'])
            self.assertEqual(self.api('pending'),[])
            if case=='success':
                self.assertEqual(result['state'],'verified')
                self.assertEqual(target.read_bytes(), b'abc')
                for folder in (target.parent, target.parent.parent):
                    self.assertEqual(folder.stat().st_mode & 0o7777, 0o700)
            else:
                self.assertEqual(result['state'],'not_published')
                self.assertFalse(target.parent.exists())
        self.assertFalse((self.a/'nested').exists())

    def test_commit_barrier(self):
        start_fixture(self)
        target = self.b / 'race.bin'
        meta = self.b.stat()
        req = dict(op='write', root=str(self.b), path=str(target),
                   parent=[meta.st_dev, meta.st_ino], size=3, sha256=sha(b'abc'), limit=256<<20)
        header = json.dumps(req).encode()+b'\n'
        for payload in (b'ab', b'abc', b'xyz!', b'abc!extra', b'abc!'):
            with self.subTest(payload=payload), subprocess.Popen(
                ['python3','-I',REMOTE], stdin=subprocess.PIPE, stdout=subprocess.PIPE
            ) as proc:
                proc.stdin.write(header)
                proc.stdin.flush()
                self.assertTrue(json.loads(proc.stdout.readline())['ready'])
                if payload == b'abc!':
                    target.write_bytes(b'other')
                proc.communicate(payload, timeout=5)
                self.assertNotEqual(proc.returncode, 0)
                self.assertFalse(list(self.b.glob('.cc-copy-*')))
                if payload == b'abc!':
                    self.assertEqual(target.read_bytes(), b'other')
                else:
                    self.assertFalse(target.exists())

    def test_guards(self):
        start_fixture(self)
        (self.a/'data.bin').write_bytes(b'abc')
        self.launch(False)
        self.api('prepare',self.request(),403)
        stop(self.cc)
        self.launch()
        self.api('prepare',self.request(),403,origin=False)
        w=self.request()
        w['source']['connection_revision']='stale'
        self.api('prepare',w,409)
        for name in ['../escape','.ssh/id_ed25519','.secrets/login','env/.env','../destination/x']:
            self.api('prepare',self.request(name),403)
        for name in ['auth.json','id_rsa','key.pem','credentials.csv','token.txt']:
            (self.a/name).write_bytes(b'abc')
            self.api('prepare',self.request(name),422)
        (self.a/'alias').symlink_to(self.a/'data.bin')
        (self.b/'link').symlink_to(self.a)
        self.api('prepare',self.request('alias'),422)
        w=self.request()
        w['destination']['path']=str(self.b/'link/out')
        self.api('prepare',w,422)
        w['destination']['path']=str(self.b/'missing/out')
        self.assertEqual(self.api('prepare',w)['create'],['missing'])
        self.assertFalse((self.b/'missing').exists())
        os.link(self.a/'data.bin',self.a/'hard')
        self.api('prepare',self.request(),422)
        (self.a/'hard').unlink()
        with (self.a/'large').open('wb') as f:
            f.truncate(256*1024*1024+1)
        self.api('prepare',self.request('large'),422)
        self.api('prepare',self.request(data=b'xyz'),409)
        self.assertTrue((self.b/'link').is_symlink())
        (self.b/'link').unlink()
        self.assertEqual(list(self.b.iterdir()),[])

    def test_races_and_restart(self):
        start_fixture(self)
        self.launch()
        src=self.a/'data.bin'
        dst=self.b/'data.bin'
        for scenario in ['replace','create','move','restart','expire','interrupt','success']:
            src.write_bytes(b'abc')
            w=self.request()
            key=w['id']
            prepared=self.api('prepare',w)
            self.assertNotIn('grant',prepared)
            grant=self.fixture_approval(key)
            self.api('prepare',w,409)
            self.api(key+'/start',dict(grant,signature='invalid'),403)
            if scenario=='replace':
                src.unlink()
                src.write_bytes(b'abc')
            elif scenario=='create':
                dst.write_bytes(b'other')
            elif scenario=='move':
                self.b.rename(self.d/'old')
                self.b.mkdir()
            elif scenario in ['restart','interrupt']:
                stop(self.cc)
                if scenario=='interrupt':
                    with sqlite3.connect(self.d/'cc.board.sqlite3') as db:
                        db.execute("UPDATE file_transfers SET phase='copying' WHERE id=?",(key,))
                self.launch()
            elif scenario=='expire':
                with sqlite3.connect(self.d/'cc.board.sqlite3') as db:
                    db.execute("UPDATE file_transfers SET plan=json_set(plan,'$.expires',0) WHERE id=?",(key,))
            if scenario=='expire':
                self.api(key+'/start',grant,403)
                grant=self.fixture_approval(key)
            self.api(key+'/start',grant)
            result=self.wait(key)
            expected={'success':'verified','restart':'expired','expire':'expired','interrupt':'uncertain'}.get(scenario,'not_published')
            self.assertEqual(result['state'],expected,scenario)
            self.assertNotIn('grant',result)
            self.assertEqual(self.api(key+'/start',grant),result)
            if scenario=='create':
                self.assertEqual(dst.read_bytes(),b'other')
                dst.unlink()
            elif scenario=='success':
                self.assertEqual(dst.read_bytes(),b'abc')
                dst.unlink()
                stop(self.cc)
                self.launch()
                self.assertEqual(self.api(key+'/start',grant),result)
            self.assertFalse(dst.exists())
            self.assertEqual(list(self.b.iterdir()),[])

    def test_two_ssh_hosts_and_tool(self):
        start_fixture(self,True)
        data=os.urandom(7256567)
        name="fixture ' $(false) #1.tar.gz"
        (self.a/name).write_bytes(data)
        with self.policy.open('a') as f:
            f.write(f'[routes.bundle.files."{name}"]\nsize={len(data)}\nsha256="{sha(data)}"\n')
        self.launch()
        self.api('prepare',self.request(),403)
        args=[sys.executable,ROOT/'coordinator/tools/cc_transfer.py','--url',self.base,'--store',self.d/'intent']
        preview=json.loads(subprocess.check_output(args+['prepare','--route','bundle','--source-host','a',
            '--source-path',self.a/name,'--destination-host','b','--destination-path',self.b/name,
            '--size',str(len(data)),'--sha256',sha(data)]))
        self.assertNotIn('grant',preview)
        self.assertEqual(list(self.b.iterdir()),[])
        key=preview['request']['id']
        self.api(key+'/start', self.fixture_approval(key))
        self.assertEqual(self.wait(key)['state'],'verified')
        dst=self.b/name
        self.assertEqual(dst.read_bytes(),data)
        self.assertEqual(dst.stat().st_mode & 0o777,0o600)
        self.assertEqual((self.a/name).read_bytes(),data)
        self.assertEqual(json.loads(subprocess.check_output(args+['status',key]))['state'],'verified')
        self.assertFalse((self.d/'intent'/(key+'.grant')).exists())
        self.assertEqual((self.d/'intent'/(key+'.intent')).stat().st_mode & 0o777,0o600)
        self.api('prepare',self.request(name,data),422)
