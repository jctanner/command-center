import {test, expect} from '@playwright/test';
import {mkdtempSync, writeFileSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {spawn, type ChildProcess} from 'node:child_process';
import {createServer} from 'node:net';
import {randomUUID} from 'node:crypto';

let dir:string,base:string,backend:ChildProcess;
const route='/api/v1/hosts/local/pi-bridge';
const api=(path:string,body?:unknown)=>fetch(base+path,body===undefined?{}:{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify(body)});
test.beforeAll(async()=>{
 dir=mkdtempSync(join(tmpdir(),'cc-bridge-'));
 const config=join(dir,'config.toml');
 writeFileSync(config,`[[hosts]]\nid="local"\nname="Isolated pi host"\nsocket=${JSON.stringify(join(dir,'isolated.sock'))}\n`);
 const port=await new Promise<number>(r=>{const s=createServer();s.listen(0,'127.0.0.1',()=>{const p=(s.address() as {port:number}).port;s.close(()=>r(p));});});
 base='http://127.0.0.1:'+port;
 backend=spawn(resolve(process.env.CC_BINARY||'../target/debug/command-center'),['--listen',base.slice(7),'--config',config,'--web-dir',resolve(process.env.CC_WEB_DIR||'dist-next')],{env:{...process.env,HOME:dir},stdio:'ignore'});
 await expect.poll(async()=>{try{return (await api('/api/v1/health')).status;}catch{return 0;}}).toBe(200);
});
test.afterAll(async()=>{
 if(backend?.exitCode===null){const exit=new Promise<void>(r=>backend.once('exit',()=>r()));backend.kill('SIGTERM');await exit;}
 if(dir)rmSync(dir,{recursive:true,force:true});
});

test('inspect, explicitly install and recover a bridge receipt in Settings',async({page})=>{
 const target=join(dir,'.pi/agent/extensions/command-center.ts');
 await page.setViewportSize({width:393,height:852});
 await page.goto(base+'/#/settings');
 await page.locator('#settings-machines-tab').click();
 const section=page.getByRole('region',{name:'Native pi bridge'});
 await section.getByRole('button',{name:'Check pi bridge'}).click();
 await expect(section.getByRole('status')).toContainText('On disk: missing');
 await expect(section.getByRole('status')).toContainText(target);
 page.once('dialog',dialog=>void dialog.dismiss());
 await section.getByRole('button',{name:'Install bridge…'}).click();
 expect((await (await api(route)).json()).state).toBe('missing');
 const attempt=page.waitForResponse(r=>r.url().endsWith(route)&&r.request().method()==='POST');
 page.once('dialog',dialog=>void dialog.accept());
 await section.getByRole('button',{name:'Install bridge…'}).click();
 const res=await attempt;expect(res.status()).toBe(200);
 const receipt=await res.json();expect(receipt.phase).toBe('verified');
 await expect(section.getByRole('status')).toContainText('Run /reload manually');
 expect(readFileSync(target)).toEqual(readFileSync(resolve('../integrations/pi/command-center.ts')));
 expect(await (await api(route+'/installs/'+receipt.id)).json()).toEqual(receipt);
 expect((await api(route,res.request().postDataJSON())).status).toBe(409);
 writeFileSync(target,'unrelated custom contents');
 const status=await (await api(route)).json();expect(status.state).toBe('outdated');
 const body={id:randomUUID(),destination:target,connection_revision:status.connection_revision,expected_hash:status.bundle_hash,bundle_hash:status.bundle_hash};
 expect((await (await api(route,body)).json()).phase).toBe('uncertain');
 expect(readFileSync(target,'utf8')).toBe('unrelated custom contents');
 body.id=randomUUID();body.expected_hash=status.installed_hash;
 expect((await (await api(route,body)).json()).phase).toBe('verified');
});
