import {answerPrompt} from './ui-prompt';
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
 const edit=page.getByRole('dialog',{name:'New schedule'});await expect(edit).toBeVisible();
 for(const [width,padding] of [[393,'16px'],[1440,'24px'],[393,'16px']] as const){
  await page.setViewportSize({width,height:852});
  for(const edge of ['right','left'])await expect(edit.locator('.ui-body')).toHaveCSS('padding-'+edge,padding);
  const bounds=await edit.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(width);
 }
 await edit.getByLabel('Name',{exact:true}).fill('Weekday report');
 await edit.getByLabel('IANA timezone').fill('America/New_York');
 await edit.getByRole('button',{name:'Preview next runs'}).click();
 await expect(edit.getByRole('listitem')).toHaveCount(5);
 await expect(edit.getByLabel(/Singleton/)).toBeChecked();
 await expect(edit.getByLabel(/Close when done/)).not.toBeChecked();await edit.getByLabel(/Close when done/).check();
 await expect(edit.getByLabel(/Enabled/)).not.toBeChecked();
 await edit.getByLabel('Absolute project directory').fill(dir);
 await edit.getByLabel('Prompt for each new agent').fill('Prepare the weekday report.');
 await edit.getByRole('button',{name:'Save schedule'}).click();
 await expect(edit).toBeHidden();
 await expect(pane).toContainText('Paused');
 await expect(pane).toContainText('Close when done');
 await pane.getByRole('button',{name:'Run history'}).click();
 const history=page.getByRole('dialog',{name:'Schedule run history'});
 await expect(history).toContainText('No runs yet.');
 await expect(history).toHaveCSS('height','852px');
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

test('Run now on a paused schedule preserves its timer and receipts, including after retirement',async({page})=>{
 const id=randomUUID(), manual=randomUUID(),prompt='Manual fixture prompt';
 const entry={title:'Paused manual fixture',timing:{kind:'cron',expression:'0 8 * * *',timezone:'UTC'},enabled:false,singleton:true,host:'local',path:dir,provider:'claude',prompt};
 const saved=await api('schedules',{id,revision:null,entry});expect(saved.status).toBe(200);
 const original=await saved.json();
 await page.goto(base+'/#/schedules');
 const card=page.locator('article').filter({has:page.getByRole('heading',{name:entry.title,exact:true})});
 const runPath='schedules/'+id+'/runs';
 await expect(card).toContainText('Paused');
 await card.getByRole('button',{name:'Run now…'}).click();await answerPrompt(page,false);
 expect(await (await api(runPath)).json()).toEqual([]);
 const response=page.waitForResponse(r=>r.url().endsWith('/'+runPath)&&r.request().method()==='POST');
 await card.getByRole('button',{name:'Run now…'}).click();await answerPrompt(page,true);
 const result=await response;
 const first=await result.json();expect(first.phase,JSON.stringify(first)).toBe('launched');
 await expect.poll(()=>{try{return readFileSync(join(dir,'fixture-prompt'),'utf8');}catch{return '';}}).toBe(prompt);
 const current=(await (await api('schedules')).json()).find((v:{id:string})=>v.id===id);
 expect(current).toMatchObject({...original,completed:false,latest_run:first});
 const again=await (await api(runPath,{id:manual,revision:current.revision})).json();expect(again.phase).toBe('skipped');
 expect(await (await api(runPath,{id:manual,revision:current.revision})).json()).toEqual(again);
 expect(await (await api(runPath+'/'+first.manual_id)).json()).toEqual(first);
 await card.getByRole('button',{name:'Retire…'}).click();await answerPrompt(page,true);
 await expect(card).toContainText('Retired');
 await expect(card.getByRole('button',{name:'Run now…'})).toHaveCount(0);
 expect((await api(runPath,{id:randomUUID(),revision:current.revision+1})).status).toBe(409);
 expect((await (await api(runPath)).json()).map((r:{manual_id:string})=>r.manual_id)).toEqual([manual,first.manual_id]);
 await card.getByRole('button',{name:'Run history'}).click();
 await expect(page.getByRole('dialog',{name:'Schedule run history'}).locator('.schedule-run-phase').filter({hasText:'Launched'})).toBeVisible();
});

test('a completed one-time singleton keeps history but cannot run or retire again',async({page})=>{
 const id=randomUUID(), local=new Date(Date.now()+86400000).toISOString().slice(0,16);
 const entry={title:'One-time singleton',timing:{kind:'once',local,timezone:'UTC'},enabled:false,singleton:true,host:'local',path:dir,provider:'claude',prompt:'Complete this one-time fixture'};
 const saved=await api('schedules',{id,revision:null,entry});expect(saved.status).toBe(200);const {revision}=await saved.json();
 const path='schedules/'+id;const first=await (await api(path+'/runs',{id:randomUUID(),revision})).json();
 expect(first.phase,JSON.stringify(first)).toBe('launched');
 await page.goto(base+'/#/schedules');
 const card=page.locator('article').filter({has:page.getByRole('heading',{name:entry.title,exact:true})});
 await expect(card.getByText('Completed',{exact:true})).toBeVisible();
 await expect(card.getByRole('button',{name:'Run now…'})).toBeDisabled();
 await expect(card.getByRole('button',{name:'Retire…'})).toBeDisabled();
 expect((await api(path+'/runs',{id:randomUUID(),revision})).status).toBe(409);
 expect((await api(path+'/retire',{revision})).status).toBe(409);
 await card.getByRole('button',{name:'Run history'}).click();
 await expect(page.getByRole('dialog',{name:'Schedule run history'}).locator('.schedule-run-phase').filter({hasText:'Launched'})).toBeVisible();
});

test('next and latest run are visible and the original agent opens without terminal attach', async({page})=>{
 const id=randomUUID(),path='schedules/'+id, title='Morning review';
 const entry={title,timing:{kind:'cron',expression:'0 9 * * 1-5',timezone:'America/New_York'},enabled:true,singleton:true,host:'local',path:dir,provider:'claude',prompt:'Review fixture'};
 const {revision,endpoint}=await (await api('schedules',{id,revision:null,entry})).json();
 const run=await (await api(path+'/runs',{id:randomUUID(),revision})).json();expect(run.phase).toBe('launched');
 let terminalSockets=0;page.on('websocket',socket=>{if(socket.url().includes('/terminal'))terminalSockets++;});
 await page.goto(base+'/#/schedules');
 const card=page.locator('.schedule-row').filter({has:page.getByRole('heading',{name:title,exact:true})});
 await expect(card).toContainText('Next run');await expect(card).toContainText('America/New_York');await expect(card).toContainText('Launched');
 await card.getByRole('button',{name:'Pause',exact:true}).click();await answerPrompt(page,true);
 await expect(card).toContainText('Paused');
 const saved=(await (await api('schedules')).json()).find((e:any)=>e.id===id);
 expect(saved.endpoint).toBe(endpoint);expect(saved.revision).toBe(revision+1);expect(saved.next_at).toBeNull();
 const open=card.getByRole('button',{name:'Open agent'});
 await page.route('**/agents/launch-status?*',async route=>{
  const url=new URL(route.request().url());
  expect(url.searchParams.get('endpoint')).toBe(endpoint);expect(url.searchParams.get('launch_id')).toBe(run.launch_id);
  await route.fulfill({json:{found:true,running:true,window:run.window,pane:'%999',identity:'wrong',launch_id:run.launch_id}});
 },{times:1});
 await open.click();
 await expect(page.getByRole('status').filter({hasText:'original agent is no longer available'})).toBeVisible();
 await expect(page).toHaveURL(/#\/schedules$/);
 await open.click();
 await expect(page).toHaveURL(/#\/queue$/);
 expect(terminalSockets).toBe(0);
});

test('automatic pi run archives before cleanup and waits ten minutes after coordinator ack',async({page})=>{
 test.setTimeout(85000);
 const id=randomUUID(),bin=join(dir,'bin','pi'),db=join(dir,'config.board.sqlite3');
 // A fake harness in an isolated tmux server. Never call a provider or a real agent.
 writeFileSync(bin,`#!/bin/bash
exec -a pi /usr/bin/python3 "${dir}/pi_fixture.py" "$@"`,{mode:0o700});
 writeFileSync(join(dir,'pi_fixture.py'),String.raw`import os,sys,time,json,uuid
from pathlib import Path
root=Path(__file__).parent
os.umask(0o077)
pid=os.getpid()
Path('/proc/self/comm').write_text('pi')
session=str(uuid.uuid4())
log=root/(session+'.jsonl')
log.write_text(json.dumps(dict(type='session',version=3,id=session,cwd=os.getcwd()))+'\n'+json.dumps(dict(type='message',id='one',parentId=None,message=dict(role='assistant',content='Report complete')))+'\n')
status=root/'.pi/agent/command-center-status'/f'{pid}.json'
status.parent.mkdir(parents=True,exist_ok=True)
record=dict(schema=1,pid=pid,proc_start=Path('/proc/self/stat').read_text().rsplit(')',1)[1].split()[19],boot_id=Path('/proc/sys/kernel/random/boot_id').read_text().strip(),cwd=os.getcwd(),tmux_pane=os.environ['TMUX_PANE'],session_id=session,session_file=str(log),leaf_id='one',state='working' if 'owner' in sys.argv else 'ready',transition=str(uuid.uuid4()))
print(chr(10)*40+'─'*25+'\n\n'+'─'*25+'\n/tmp',flush=True)
while True:
 record['updated_at']=time.time()
 status.with_suffix('.tmp').write_text(json.dumps(record))
 status.with_suffix('.tmp').replace(status)
 time.sleep(1)
`);
 tmux('new-session','-d','-s','test-owner','-n','CC-coordinator.pi','-c',dir,'-e','PI_CODING_AGENT_DIR='+join(dir,'.pi/agent'),bin,'owner');
 const owner=async()=>((await (await api('command/wakes/targets')).json()) as any[]).find(x=>x.coordinator);
 await expect.poll(owner,{timeout:15000}).toBeTruthy();
 const key=(await owner()).key;
 const config=await api('command/wakes',{action:'configure',revision:0,watch_all:true,workers:[],owner:key});
 expect(config.status,await config.clone().text()).toBe(200);
 const entry={title:'Test watcher',timing:{kind:'cron',expression:'0 9 * * *',timezone:'UTC'},enabled:true,singleton:true,close_when_done:true,host:'local',path:dir,provider:'pi',prompt:'Report'};
 expect((await api('schedules',{id,revision:null,entry})).status).toBe(200);
 execFileSync('python3',['-c',`import sqlite3,sys,time
with sqlite3.connect(sys.argv[1]) as c:c.execute("UPDATE schedules SET next_at=? WHERE id=?",(int(time.time()),sys.argv[2]))`,db,id]);
 const latest=async()=> (await (await api('schedules/'+id+'/runs')).json())[0];
 await expect.poll(async()=>(await latest())?.phase,{timeout:15000}).toBe('launched');
 const run=await latest();
 const pending=async()=> (await (await api('command/wakes')).json()).pending.find((p:any)=>p.details.scheduled_launch===run.launch_id);
 await expect.poll(pending,{timeout:24000}).toBeTruthy();
 expect((await latest()).close_status).toBeUndefined();
 const wake=await pending(),batch=randomUUID();
 // Stand in for successful delivery, then use the actual ack endpoint.
 execFileSync('python3',['-c',`import sqlite3,sys,time
with sqlite3.connect(sys.argv[1]) as c:
 c.execute("UPDATE wake_inbox SET batch=? WHERE seq=?",(sys.argv[2],sys.argv[3]))
 c.execute("INSERT INTO wake_audit SELECT ?,?,json_extract(data,'$.owner'),'submitted',1 FROM wake_policy",(sys.argv[2],int(time.time())))`,db,batch,String(wake.seq)]);
 expect((await api('command/wakes',{action:'ack',owner:key,batch})).status).toBe(200);
 expect(wake.details.schedule_id).toBe(id);
 await expect.poll(latest,{timeout:20000}).toMatchObject({phase:'launched',final_reply:{text:'Report complete',truncated:false,cursor:wake.details.reply_cursor,conversation:wake.details.worker.conversation}});
 expect(tmux('list-sessions','-F','#{session_name}')).toContain('cc-agent-'+run.launch_id);
 // Age only this isolated fixture's ack instead of waiting ten real minutes.
 execFileSync('python3',['-c',`import sqlite3,sys
with sqlite3.connect(sys.argv[1]) as c:c.execute("UPDATE wake_inbox SET ack=ack-601 WHERE batch=?",(sys.argv[2],))`,db,batch]);
 await expect.poll(async()=>await latest(),{timeout:26000}).toMatchObject({phase:'finished',close_status:'closed'});
 const [closed]=await (await api('schedules/'+id+'/runs?launch_id='+run.launch_id)).json();
 expect(closed.final_reply.text).toBe('Report complete');
 expect(await (await api('schedules/'+id+'/runs?launch_id='+randomUUID())).json()).toEqual([]);
 await page.goto(base+'/#/schedules');
 await page.locator('article').filter({hasText:'Test watcher'}).getByRole('button',{name:'Run history'}).click();
 await page.locator('.schedule-report summary').click();
 await expect(page.locator('.schedule-report>div')).toHaveText('Report complete');
 const sessions=tmux('list-sessions','-F','#{session_name}');
 expect(sessions).not.toContain('cc-agent-'+run.launch_id);expect(sessions).toContain('test-owner');expect(sessions).toContain('original');
});

for(const [width,height] of [[1440,900],[1920,2160],[390,844],[844,390]]){
 test(`mixed schedules and history scroll independently at ${width}x${height}`,async({browser})=>{
  const touch=width<1000;
  const page=await browser.newPage({viewport:{width,height},hasTouch:touch});
  try{
   const items=Array.from({length:30},(_,i)=>({
    id:randomUUID(),title:'Watch '+String(i).padStart(2,'0'),host:'local',provider:'pi',enabled:false,
    timing:{kind:'cron',expression:'5 * * * *',timezone:'America/New_York'},
    prompt:'Check for new reviews and report changes.',path:'/fixture',
    execution:i%2?{profile:'pr-watch',revision:1,notify:'digest',targets:{example:123}}:undefined
   }));
   await page.route('**/api/v1/schedules',r=>r.fulfill({json:items}));
   await page.route('**/api/v1/schedules/*/runs',r=>r.fulfill({json:items.map((_,i)=>({
    due:1700000000-i*3600,phase:'finished',note:'Completed scheduled check '+i
   }))}));
   await page.goto(base+'/#/schedules');
   const pane=page.locator('#schedules-pane');
   await expect(pane.locator('.schedule-row')).toHaveCount(items.length);
   await expect(pane.locator('[data-kind="workflow"]')).toHaveCount(15);
   const scroll=async()=>{
    if(!touch){await page.mouse.move(width/2,height*.75);await page.mouse.wheel(0,12000);return;}
    const session=await page.context().newCDPSession(page);
    for(let i=0;i<10;i++)await session.send('Input.dispatchTouchEvent',{
     type:i?'touchMove':'touchStart',touchPoints:[{x:width*.43,y:height*(.85-i*.06)}]
    });
    await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await session.detach();
   };
   await scroll();
   await expect.poll(()=>pane.evaluate(n=>n.scrollTop)).toBeGreaterThan(50);
   await pane.evaluate(n=>n.scrollTop=n.scrollHeight);
   const last=pane.locator('.schedule-row').last();
   await expect(last.getByText('Run history')).toBeInViewport({ratio:1});
   expect(await pane.evaluate(n=>n.scrollWidth<=n.clientWidth&&n.parentElement!.scrollTop===0)).toBe(true);
   await last.getByText('Run history').click();
   const history=page.getByRole('dialog',{name:'Schedule run history'});
   await expect(history.getByRole('button',{name:'Close dialog',exact:true})).toBeVisible();
   await expect(history.locator('.schedule-run')).toHaveCount(items.length);
   const position=await pane.evaluate(n=>n.scrollTop);
   await scroll();
   await expect.poll(()=>history.evaluate(n=>n.scrollTop)).toBeGreaterThan(50);
   await page.keyboard.press('Escape');
   await expect(history).toBeHidden();
   expect(await pane.evaluate(n=>n.scrollTop)).toBe(position);
   await expect(last.getByText('Run history')).toBeInViewport({ratio:1});
  }finally{await page.close();}
 });
}

for(const width of [390,1920])test('managed jobs show collector digest without PR or launch controls '+width,async({page})=>{
 await page.setViewportSize({width,height:width===390?844:1080});
 const id=randomUUID();
 const run={phase:'skipped',due:1700000000,note:'Observatory · skipped · busy',
  workflow:{id:randomUUID(),digest:[],schedule_revision:2,job_digest:{outcome:'skipped',reason:'busy'}}};
 await page.route('**/api/v1/schedules',r=>r.fulfill({json:[{
  id,title:'Collector',host:'local',provider:'markov',enabled:false,revision:3,
  timing:{kind:'cron',expression:'47 * * * *',timezone:'America/New_York'},
  execution:{profile:'observatory-collect',revision:1,notify:'exceptions',targets:{}},latest_run:run
 }]}));
 await page.route('**/api/v1/schedules/*/runs',r=>r.fulfill({json:[run]}));
 await page.goto(base+'/#/schedules');
 const card=page.locator('.schedule-row').filter({hasText:'Collector'});
 await expect(card.getByText('Observatory collection v1')).toBeVisible();
 const definition={operation:'observatory-collect.v1',name:'Collector',machine:'local',timing:{kind:'cron',expression:'47 * * * *',timezone:'America/New_York'},singleton:true,parameters:{poll_seconds:1800}};
 const workflow={markov_revision:'63759e9',matches:true,files:{'watch.yaml':'type: ssh_shell_exec','collector.py':'STATUS = "/api/collector/status?lifecycle=1"'}};
 const writes:any[]=[];
 await page.route('**/api/v1/jobs/'+id,r=>{
  if(r.request().method()==='POST'){
   writes.push(r.request().postDataJSON());
   return r.fulfill({json:{after:{enabled:false,revision:4}}});
  }
  return r.fulfill({json:{id,revision:3,enabled:false,job:{definition,sha256:'a'.repeat(64)},workflow}});
 });
 await page.route('**/api/v1/jobs/preview',r=>r.fulfill({json:{registration_allowed:true,job:{definition:r.request().postDataJSON(),sha256:'b'.repeat(64)},next_runs:[1700000000]}}));
 await card.getByText('View workflow').click();
 const view=page.getByRole('dialog',{name:'Workflow definition'});
 await expect(view.getByText('Steps in order')).toBeVisible();
 for(const name of ['job.json','collector.py','watch.yaml'])await view.getByText(name,{exact:true}).click();
 await expect(view).toContainText('lifecycle=1');
 await expect(view).toContainText('ssh_shell_exec');
 await expect(view).toContainText('poll_seconds');
 expect(await view.evaluate(n=>n.scrollWidth<=n.clientWidth)).toBe(true);
 await view.getByLabel('Close dialog').click();
 await card.getByText('Edit',{exact:true}).click();
 const edit=page.getByRole('dialog',{name:'Edit paused job'});
 await expect(edit.getByRole('checkbox')).toHaveCount(0);
 await edit.getByText('Preview next runs').click();
 const save=edit.getByText('Save paused');
 await expect(save).toBeEnabled();
 await edit.getByLabel('Cron expression').fill('27 * * * *');
 await edit.getByLabel('Close dialog').click();await answerPrompt(page,false);
 await expect(edit.getByLabel('Cron expression')).toHaveValue('27 * * * *');
 await expect(save).toBeDisabled();
 await edit.getByText('Preview next runs').click();
 await save.click();
 await expect(edit).toHaveCount(0);
 expect(writes).toEqual([{operation_id:expect.any(String),revision:3,sha256:'b'.repeat(64),definition:{...definition,timing:{...definition.timing,expression:'27 * * * *'}}}]);
 await card.getByText('Job details').click();
 await expect(card.getByText(/skip if busy/)).toBeVisible();
 await card.getByText('Run history').click();
 await page.getByText('Job receipt').click();
 await expect(page.getByText('CC run '+run.workflow.id+' · revision 2')).toBeVisible();
});

test('managed jobs show pi maintenance without collector controls',async({page})=>{
 const id=randomUUID(),timing={kind:'cron',expression:'0 3 * * 0',timezone:'America/New_York'};
 const definition={operation:'ensure-pi-node.v1',name:'Managed pi Node',machine:'local',timing,singleton:true,parameters:{}};
 await page.route('**/api/v1/schedules',r=>r.fulfill({json:[{
  id,title:definition.name,host:'local',provider:'markov',enabled:false,revision:1,timing,
  execution:{profile:'ensure-pi-node',revision:1,notify:'exceptions',targets:{}}
 }]}));
 await page.route('**/api/v1/jobs/'+id,r=>r.fulfill({json:{
  id,revision:1,enabled:false,job:{definition,sha256:'a'.repeat(64)},
  workflow:{matches:true,markov_revision:'63759e9',files:{'ensure_pi_node.py':'MINIMUM = (22, 19, 0)'}}
 }}));
 let preview;
 await page.route('**/api/v1/jobs/preview',r=>{
  preview=r.request().postDataJSON();
  return r.fulfill({json:{registration_allowed:true,job:{definition:preview,sha256:'b'.repeat(64)},next_runs:[1700000000]}});
 });
 await page.goto(base+'/#/schedules');
 const card=page.locator('.schedule-row').filter({hasText:'Managed pi Node v1'});
 await expect(card.getByText('Paused',{exact:true})).toBeVisible();
 await card.getByText('View workflow').click();
 const view=page.getByRole('dialog',{name:'Workflow definition'});
 await expect(view).toContainText('pi 1.11.0');
 await expect(view).toContainText('ensure_pi_node.py');
 await view.getByLabel('Close dialog').click();
 await card.getByText('Edit',{exact:true}).click();
 const edit=page.getByRole('dialog',{name:'Edit paused job'});
 await expect(edit.getByLabel('Polling budget in seconds')).toHaveCount(0);
 await edit.getByText('Preview next runs').click();
 await expect(edit.getByText('Save paused')).toBeEnabled();
 expect(preview).toEqual(definition);
});

test('managed jobs show harness versions and partial failures',async({page})=>{
 const id=randomUUID(),timing={kind:'cron',expression:'0 3 * * 0',timezone:'America/New_York'};
 const definition={operation:'harness-update.v1',name:'Harness update',machine:'local',timing,singleton:true,parameters:{}};
 const run={phase:'failed',due:1700000000,note:'Harness update · failed · codex_needs_admin',
  workflow:{id:randomUUID(),digest:[],schedule_revision:2,job_digest:{outcome:'failed',reason:'codex_needs_admin',harnesses:{
   codex:{method:'npm',status:'needs_admin',before:'0.1.0',after:'0.1.0'},
   claude:{method:'native',status:'updated',before:'2.0.0',after:'2.1.0'},
   pi:{method:'none',status:'absent',before:null,after:null}
  }}}};
 await page.route('**/api/v1/schedules',r=>r.fulfill({json:[{
  id,title:definition.name,host:'local',provider:'markov',enabled:false,revision:2,timing,latest_run:run,
  execution:{profile:'harness-update',revision:1,notify:'exceptions',targets:{}}
 }]}));
 await page.route('**/api/v1/schedules/*/runs',r=>r.fulfill({json:[run]}));
 await page.route('**/api/v1/jobs/'+id,r=>r.fulfill({json:{
  id,revision:2,enabled:false,job:{definition,sha256:'a'.repeat(64)},
  workflow:{matches:true,markov_revision:'63759e9',files:{'update.py':'PACKAGES = {}'}}
 }}));
 await page.goto(base+'/#/schedules');
 const card=page.locator('.schedule-row').filter({hasText:'Harness update v1'});
 await card.getByText('View workflow').click();
 const view=page.getByRole('dialog',{name:'Workflow definition'});
 await expect(view).toContainText('Claude Code, Codex and pi');
 await expect(view).toContainText('update.py');
 await view.getByLabel('Close dialog').click();
 await card.getByText('Run history').click();
 await page.getByText('Job receipt').click();
 await expect(page.getByText(/claude · native · updated · 2.0.0 → 2.1.0/)).toBeVisible();
 await expect(page.getByText(/codex · npm · needs admin/)).toBeVisible();
 await expect(page.getByText(/pi · none · absent/)).toBeVisible();
});

for(const width of [390,1440])test('agent schedule presets and scoped project suggestions at '+width,async({page})=>{
 await page.setViewportSize({width,height:844});
 const hosts=['first','second','third'].map(id=>({id,name:id,connection_revision:id+'-rev'}));
 await page.route('**/api/v1/hosts',route=>route.fulfill({json:hosts}));
 let release!:()=>void;
 const wait=new Promise<void>(done=>release=done);
 await page.route('**/api/v1/hosts/*/projects',async route=>{
  const host=route.request().url().split('/').at(-2)!;
  if(host==='first')await wait;
  await route.fulfill({json:{connection_revision:host==='third'?'changed':host+'-rev',projects:[
   {name:'Other',path:'/other',pinned:false},{name:'Pinned',path:'/'+host,pinned:true}
  ]}});
 });
 await page.goto(base+'/#/schedules');
 const first=page.waitForRequest('**/hosts/first/projects');
 await page.getByRole('button',{name:'New schedule'}).click();
 await first;
 const form=page.getByRole('dialog',{name:'New schedule'});
 const machine=form.getByRole('combobox',{name:'Machine',exact:true}), project=form.getByRole('combobox',{name:'Project',exact:true});
 const path=form.getByLabel('Absolute project directory');
 await path.fill('/typed');
 await machine.selectOption('second');
 await expect(path).toHaveValue('');
 await expect(project.locator('option').nth(1)).toHaveText('★ Pinned · /second');
 await project.selectOption('/second');
 const firstDone=page.waitForResponse('**/hosts/first/projects');
 release();await firstDone;
 await expect(path).toHaveValue('/second');
 await expect(project).toHaveValue('/second');
 const cron=form.getByLabel('Cron expression'),repeat=form.getByLabel('Repeat');
 await repeat.selectOption({label:'Hourly on the hour'});
 await expect(cron).toHaveValue('0 * * * *');
 await form.getByLabel('IANA timezone').fill('UTC');
 await form.getByText('Preview next runs').click();
 await expect(form.getByRole('listitem')).toHaveCount(5);
 await cron.fill('27 * * * *');
 await expect(repeat).toHaveValue('custom');
 await expect(form.getByRole('listitem')).toHaveCount(0);
 await repeat.selectOption('once');
 await expect(cron).toBeHidden();
 await expect(form.getByLabel('Run at')).toBeVisible();
 await repeat.selectOption('custom');
 await expect(cron).toHaveValue('27 * * * *');
 await machine.selectOption('third');
 await expect(project.locator('option')).toContainText('Projects unavailable');
 await expect(project).toBeDisabled();
 await path.fill('/manual');
 await form.getByLabel('Name',{exact:true}).fill('Example');
 await form.getByLabel('Prompt for each new agent').fill('Report');
 await page.route('**/api/v1/schedules',route=>route.request().method()==='POST'?route.fulfill({json:{}}):route.continue());
 const saving=page.waitForRequest(r=>r.method()==='POST'&&r.url().endsWith('/schedules'));
 await form.getByText('Save schedule').click();
 expect((await saving).postDataJSON().entry).toMatchObject({host:'third',path:'/manual',enabled:false,timing:{expression:'27 * * * *',timezone:'UTC',kind:'cron'}});
 await expect(form).toBeHidden();
});
