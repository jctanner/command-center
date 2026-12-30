import {answerPrompt} from './ui-prompt';
import {refreshQueue,openQueueFilters} from './queue-controls';
import {test,expect}from'@playwright/test';
import{mkdtempSync,writeFileSync,rmSync}from'node:fs';import{tmpdir}from'node:os';import{join,resolve}from'node:path';import{spawn,spawnSync,type ChildProcess}from'node:child_process';import{createServer}from'node:net';
let dir:string,base:string,backend:ChildProcess;
async function start(){backend=spawn(resolve(process.env.CC_BINARY||'../target/debug/command-center'),['--listen',base.slice(7),'--config',join(dir,'config.toml'),'--web-dir',resolve(process.env.CC_WEB_DIR||'dist-next')],{stdio:'ignore'});await expect.poll(async()=>{try{return(await fetch(base+'/api/v1/health')).status}catch{return 0;}}).toBe(200);}
async function stop(){if(backend?.exitCode===null){const done=new Promise<void>(r=>backend.once('exit',()=>r()));backend.kill('SIGTERM');await done;}}
test.beforeEach(async()=>{dir=mkdtempSync(join(tmpdir(),'cc-pinned-order-'));writeFileSync(join(dir,'config.toml'),'hosts=[]\n');const s=createServer();const port=await new Promise<number>(r=>s.listen(0,'127.0.0.1',()=>r((s.address()as any).port)));await new Promise<void>(r=>s.close(()=>r()));base=`http://127.0.0.1:${port}`;await start();const seed=spawnSync('python3',['-c',"import sqlite3,sys;c=sqlite3.connect(sys.argv[1]);c.executemany('INSERT INTO agent_cards(scope,revision,name,notes,color,pinned) VALUES(?,1,?,?,?,1)',[(x,x,'','')for x in ('a','b','c')]);c.commit()",join(dir,'config.board.sqlite3')],{encoding:'utf8'});expect(seed.status,seed.stderr).toBe(0);});
test.afterEach(async()=>{await stop();rmSync(dir,{recursive:true,force:true});});
async function layout(){return(await fetch(base+'/api/v1/settings/agents')).json();}
async function save(body:any){return fetch(base+'/api/v1/settings/agents',{method:'PUT',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify(body)});}
async function fixture(page:any){let active='b';let hidden=false;const writes:string[]=[];page.on('request',(r:any)=>{if(r.method()!=='GET')writes.push(new URL(r.url()).pathname);});const host={id:'fixture',name:'Fixture',connection_revision:'rev'};await page.route('**/api/v1/events/hosts',r=>r.fulfill({contentType:'text/event-stream',body:'event: hosts\ndata: {"hosts":[]}\n\n'}));await page.route('**/api/v1/hosts',r=>r.fulfill({json:[]}));await page.route('**/api/v1/agents/outbox',r=>r.fulfill({json:{entries:[]}}));await page.route('**/api/v1/queue',async r=>r.fulfill({json:{checked_at:Date.now()/1000,layout:await layout(),hosts:[{...host,items:['a','b','c','y','z'].filter(id=>!hidden||id!=='b').map(id=>({id,session:'$0',session_name:'Session',window:'@'+id,pane:'%'+id,window_name:id,project:'/project/'+id,agent:'codex',status:'live',prompt:'Live agent',card:{revision:1,name:id.toUpperCase(),notes:['a','c'].includes(id)?'Movable pair':'',pinned:['a','b','c'].includes(id),order_key:id},activity:{state:id===active?'approval':'working',source:'fixture',observed_at:1},attention:{instance:'instance-'+id,needs_attention:id===active}}))}]}}));await page.route('**/agents/conversation?*',r=>r.fulfill({json:{instance:'instance-a',project:'/project/a',messages:[],conversations:[],association:'none',context:'',send_available:false}}));await page.goto(base+'/#/queue');await expect(page.locator('.queue-card')).toHaveCount(5);return{writes,setActive:(id:string)=>{active=id;},hideB:()=>{hidden=true;}};}
const cards=(page:any)=>page.locator('.queue-card .queue-card-name');
test('manual pinned order survives activity, drag, browser/backend restart and filtered moves',async({page})=>{
 const f=await fixture(page);await expect(cards(page)).toHaveText(['A','B','C','Y','Z']);await page.locator('[data-agent-id=c]').dragTo(page.locator('[data-agent-id=a]'),{targetPosition:{x:30,y:2}});await expect.poll(async()=>(await layout()).order).toEqual(['c','a','b']);await expect(cards(page)).toHaveText(['C','A','B','Y','Z']);f.setActive('a');await refreshQueue(page);await expect(cards(page)).toHaveText(['C','A','B','Y','Z']);
 await stop();await start();await page.reload();await expect(cards(page)).toHaveText(['C','A','B','Y','Z']);await page.getByLabel('Search agents').fill('Movable pair');await expect(page.locator('.queue-card')).toHaveCount(2);await page.locator('[data-agent-id=a]').focus();await page.keyboard.press('Alt+ArrowUp');await expect.poll(async()=>(await layout()).order).toEqual(['a','c','b']);expect(f.writes.every(p=>p==='/api/v1/settings/agents')).toBe(true);
});
test('settings activity sort is explicit and preserves saved manual order',async({page})=>{const f=await fixture(page);await page.locator('#open-settings').click();await page.locator('#settings-agents-tab').click();const panel=page.locator('#settings-agents');await expect(panel.getByLabel('Pinned agent card order')).toHaveValue('manual');await panel.getByLabel('Pinned agent card order').selectOption('activity');await panel.getByRole('button',{name:'Save agent settings'}).click();await expect(panel.getByRole('status')).toContainText('saved');await page.locator('#show-queue').click();await expect(cards(page)).toHaveText(['B','A','C','Y','Z']);await expect(page.locator('.queue-pin-drag')).toHaveCount(0);f.setActive('z');await refreshQueue(page);await expect(cards(page)).toHaveText(['A','B','C','Z','Y']);await page.locator('#open-settings').click();await panel.getByLabel('Pinned agent card order').selectOption('manual');await panel.getByRole('button',{name:'Save agent settings'}).click();await page.locator('#show-queue').click();await expect(cards(page)).toHaveText(['A','B','C','Z','Y']);expect((await layout()).order).toEqual(['a','b','c']);});
test('stale, missing, duplicate or unknown keys cannot overwrite layout; metadata persists across clients',async({page,browser})=>{await fixture(page);const original=await layout();expect((await save({revision:original.revision,order:['b','a','c']})).status).toBe(200);expect((await save({revision:original.revision,order:['c','a','b']})).status).toBe(409);for(const order of [['a','b'],['a','b','b'],['a','b','unknown']])expect((await save({revision:1,order})).status).toBe(409);expect((await save({revision:1,pinned_sort:'bogus'})).status).toBe(422);const second=await browser.newContext();const other=await second.newPage();await fixture(other);await expect(cards(other)).toHaveText(['B','A','C','Y','Z']);await second.close();});
test('touch drag handle reorders without opening chat or stealing ordinary scrolling',async({browser})=>{const context=await browser.newContext({viewport:{width:393,height:852},hasTouch:true,isMobile:true});const page=await context.newPage();await fixture(page);const source=page.locator('[data-agent-id=c] .queue-pin-drag'),target=page.locator('[data-agent-id=a]');expect(await source.evaluate(e=>getComputedStyle(e).touchAction)).toBe('none');expect(await target.evaluate(e=>getComputedStyle(e).touchAction)).not.toBe('none');const from=(await source.boundingBox())!,to=(await target.boundingBox())!;const cdp=await context.newCDPSession(page);await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:from.x+5,y:from.y+5}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:to.x+40,y:to.y+5}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await expect.poll(async()=>(await layout()).order).toEqual(['c','a','b']);await expect(page.locator('.queue-body')).not.toHaveAttribute('data-detail','true');await page.screenshot({path:'../test-results/pinned-order-mobile.png'});await context.close();});
test('a concurrent layout edit rejects a drag without retry or overwriting the other choice',async({page})=>{await fixture(page);let puts=0;await page.route('**/api/v1/settings/agents',async route=>{if(route.request().method()!=='PUT')return route.continue();puts++;const l=await layout();expect((await save({revision:l.revision,pinned_sort:'activity'})).status).toBe(200);return route.continue();});await page.locator('[data-agent-id=c]').dragTo(page.locator('[data-agent-id=a]'),{targetPosition:{x:30,y:2}});await expect(page.getByText(/Order was not retried/)).toBeVisible();expect(puts).toBe(1);expect((await layout()).pinned_sort).toBe('activity');expect((await layout()).order).toEqual(['a','b','c']);});

test('workstream joins hosts, survives restart and removes metadata only',async({page})=>{
 const url=base+'/api/v1/agents/workstreams';
 const get=async()=>await(await fetch(url)).json();
 const f=await fixture(page);
 const seed=spawnSync('python3',['-c',`import sqlite3,sys
with sqlite3.connect(sys.argv[1]) as c:
 c.execute("INSERT INTO tickets VALUES('ticket','0',json_object('number',21))")
 c.execute("INSERT INTO command_decisions VALUES('d','cc-21.review',json_object('status','open','brief',json_object('question','Publish the patch?')))")`,join(dir,'config.board.sqlite3')],{encoding:'utf8'});
 expect(seed.status,seed.stderr).toBe(0);
 await page.route('**/api/v1/queue',async route=>{
  const hosts=['West','East'].map((name,i)=>({id:name,name,connection_revision:'rev',items:[{
   id:name,session:'$1',window:'@2',pane:'%3',project:'/src',agent:'codex',window_name:name,
   card:{name:i?'Reviewer':'Author',notes:'',pinned:false,order_key:(i?'a':'b').repeat(64)},
   activity:{state:i?'ready':'working',source:'fixture',observed_at:1},
   attention:{instance:'test-'+i,needs_attention:false},status:'live',prompt:'Live agent'
  }]}));
  await route.fulfill({json:{checked_at:Date.now()/1000,hosts}});
 });
 await refreshQueue(page);
 const source=page.locator('[data-agent-id=West]');
 await source.click({button:'right'});
 await page.getByRole('menuitem',{name:'Workstream…'}).click();
 const dialog=page.getByRole('dialog',{name:'Workstreams'});
 await dialog.getByLabel('Name',{exact:true}).fill('Rubric review');
 await page.keyboard.press('Escape');await answerPrompt(page,false);
 await expect(dialog.getByLabel('Name',{exact:true})).toHaveValue('Rubric review');
 await dialog.getByLabel('Ticket number (optional)').fill('21');
 await dialog.getByLabel('Status or handoff').fill('Reviewer waiting on patch');
 await dialog.getByText('Save workstream').click();
 const group=page.locator('.ws-group');
 await expect(group.locator('.queue-card')).toHaveCount(1);
 await page.locator('[data-agent-id=East]').dragTo(group.locator('header'));
 await expect(group.locator('.queue-card')).toHaveCount(2);
 await group.getByText(/Rubric review/).click();
 await expect(group.locator('.queue-card')).toHaveCount(0);
 await expect(group).toContainText('CC-21 · Reviewer waiting on patch');
 await expect(group).toContainText('Decision · Publish the patch?');
 await expect(group).toContainText('Author · West · working');
 await expect(group).toContainText('Reviewer · East · ready');
 const data=await get();
 expect(data.groups[0].members).toHaveLength(2);
 await stop();await start();
 expect(await get()).toEqual(data);
 await page.setViewportSize({width:390,height:844});
 await page.reload();
 await expect(group.locator('.queue-card')).toHaveCount(2);
 await group.getByRole('button',{name:'Edit Rubric review'}).click();
 await dialog.getByLabel('Name',{exact:true}).fill('Draft name');
 await dialog.getByLabel('Choose workstream').selectOption('');await answerPrompt(page,false);
 await expect(dialog.getByLabel('Name',{exact:true})).toHaveValue('Draft name');
 await expect(dialog.getByLabel('Choose workstream')).toHaveValue(data.groups[0].id);
 await dialog.getByText('Remove group').click();await answerPrompt(page,true);
 await expect(group).toHaveCount(0);
 await expect(cards(page)).toHaveCount(2);
 expect((await get()).groups).toEqual([]);
 expect(f.writes.filter(path=>path!='/api/v1/agents/workstreams')).toEqual([]);
});
