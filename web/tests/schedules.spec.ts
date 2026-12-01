import {test, expect} from '@playwright/test';
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {spawn, spawnSync, execFileSync, type ChildProcess} from 'node:child_process';
import {createServer} from 'node:net';
import {randomUUID} from 'node:crypto';

let dir:string, base:string, socket:string, backend:ChildProcess;
const tmux=(...args:string[])=>execFileSync('tmux',['-S',socket,...args],{encoding:'utf8'});
const api=(path:string,body?:unknown)=>fetch(base+'/api/v1/'+path,body===undefined?{}:{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify(body)});
test.beforeAll(async()=>{
 dir=mkdtempSync(join(tmpdir(),'cc-schedules-'));socket=join(dir,'tmux.sock');
 const bin=join(dir,'bin');mkdirSync(bin);
 writeFileSync(join(dir,'agent.py'),"import os,sys,time,pathlib\npathlib.Path(__file__).with_name('fixture-prompt').write_text(sys.argv[-1])\nwhile True: time.sleep(1)\n");
 writeFileSync(join(bin,'claude'),`#!/bin/bash\nexec -a claude /usr/bin/python3 "${join(dir,'agent.py')}" "$@"\n`,{mode:0o700});
 tmux('-f','/dev/null','new-session','-d','-s','original','/bin/sleep','3600');
 const config=join(dir,'config.toml');writeFileSync(config,`[[hosts]]\nid="local"\nname="Isolated machine"\nsocket=${JSON.stringify(socket)}\n`);
 const port=await new Promise<number>(r=>{const s=createServer();s.listen(0,'127.0.0.1',()=>{const p=(s.address() as {port:number}).port;s.close(()=>r(p));});});
 base='http://127.0.0.1:'+port;
 backend=spawn(resolve(process.env.CC_BINARY||'../target/debug/command-center'),['--listen',base.slice(7),'--config',config,'--web-dir',resolve(process.env.CC_WEB_DIR||'dist-next')],{env:{...process.env,HOME:dir,PATH:bin+':'+process.env.PATH},stdio:'ignore'});
 await expect.poll(async()=>{try{return(await api('health')).status;}catch{return 0;}}).toBe(200);
});
test.afterAll(async()=>{
 if(backend?.exitCode===null){const done=new Promise<void>(r=>backend.once('exit',()=>r()));backend.kill('SIGTERM');await done;}
 if(socket)spawnSync('tmux',['-S',socket,'kill-server']);
 if(dir)rmSync(dir,{recursive:true,force:true});
});

test('mobile preview, save paused by default, and read run history',async({page})=>{
 await page.setViewportSize({width:393,height:852});let terminalSockets=0;
 page.on('websocket',w=>{if(w.url().includes('/terminal'))terminalSockets++;});
 await page.goto(base+'/#/schedules');
 const pane=page.locator('#schedules-pane');await expect(pane).toBeVisible();
 await pane.getByRole('button',{name:'New schedule'}).click();
 const edit=page.getByRole('dialog',{name:'Schedule editor'});await expect(edit).toBeVisible();
 for(const [width,padding] of [[393,'16px'],[1440,'22px'],[393,'16px']] as const){
  await page.setViewportSize({width,height:852});
  for(const edge of ['top','right','bottom','left'])await expect(edit).toHaveCSS('padding-'+edge,padding);
  const bounds=await edit.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(12);
  expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(width-12);
 }
 await edit.getByLabel('Name',{exact:true}).fill('Weekday report');
 await edit.getByLabel('IANA timezone').fill('America/New_York');
 await edit.getByRole('button',{name:'Preview next runs'}).click();
 await expect(edit.getByRole('listitem')).toHaveCount(5);
 await expect(edit.getByLabel(/Singleton/)).toBeChecked();
 await expect(edit.getByLabel(/Enabled/)).not.toBeChecked();
 await edit.getByLabel('Absolute project directory').fill(dir);
 await edit.getByLabel('Prompt for each new agent').fill('Prepare the weekday report.');
 await edit.getByRole('button',{name:'Save schedule'}).click();
 await expect(edit).toBeHidden();
 await expect(pane).toContainText('Paused or completed');
 await pane.getByRole('button',{name:'Run history'}).click();
 await expect(pane).toContainText('No runs yet.');
 expect(terminalSockets).toBe(0);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('dispatches through isolated tmux once and skips the next slot while active',async()=>{
 test.setTimeout(40000);
 const id=randomUUID(), prompt='Scheduled fixture prompt';
 const before=tmux('display-message','-p','-t','original','#{pane_pid}');
 const entry={title:'Fixture schedule',timing:{kind:'cron',expression:'0 9 * * *',timezone:'UTC'},enabled:true,singleton:true,host:'local',path:dir,provider:'claude',prompt};
 const saved=await api('schedules',{id,revision:null,entry});
 expect(saved.status,await saved.clone().text()).toBe(200);
 expect((await api('schedules',{id,revision:null,entry})).status).toBe(409);
 const makeDue=()=>execFileSync('python3',['-c',`import sqlite3,sys,time
with sqlite3.connect(sys.argv[1]) as c:
    c.execute("UPDATE schedules SET next_at=? WHERE id=?", (int(time.time()),sys.argv[2]))`,join(dir,'config.board.sqlite3'),id]);
 const history=async()=>await (await api('schedules/'+id+'/runs')).json();
 makeDue();
 await expect.poll(async()=>(await history())[0]?.phase,{timeout:14000}).toBe('launched');
 await expect.poll(()=>{try{return readFileSync(join(dir,'fixture-prompt'),'utf8');}catch{return '';}}).toBe(prompt);
 const first=(await history())[0];expect(first.launch_id).toBeTruthy();
 makeDue();
 await expect.poll(async()=>(await history())[0]?.phase,{timeout:14000}).toBe('skipped');
 expect((await history())[1].launch_id).toBe(first.launch_id);
 expect(tmux('display-message','-p','-t','original','#{pane_pid}')).toBe(before);
});
