import {answerPrompt} from './ui-prompt';
import {test,expect} from '@playwright/test';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {spawn,type ChildProcess} from 'node:child_process';import {createServer} from 'node:net';import {randomUUID} from 'node:crypto';
let dir:string,base:string,backend:ChildProcess;const tickets:any[]=[];
async function api(path:string,body?:unknown){const response=await fetch(base+'/api/v1/'+path,body?{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify(body)}:{});expect(response.ok).toBe(true);return response.json();}
test.beforeAll(async()=>{
 dir=mkdtempSync(join(tmpdir(),'cc-ticket-layout-'));const port=await new Promise<number>(r=>{const s=createServer();s.listen(0,'127.0.0.1',()=>{const p=(s.address() as {port:number}).port;s.close(()=>r(p));});});base=`http://127.0.0.1:${port}`;
 writeFileSync(join(dir,'config.toml'),`[[hosts]]\nid="fixture"\nname="Fixture workstation"\nsocket=${JSON.stringify(join(dir,'unused-tmux.sock'))}\n`);
 backend=spawn(resolve(process.env.CC_BINARY||'../target/release/command-center'),['--listen',`127.0.0.1:${port}`,'--config',join(dir,'config.toml'),'--web-dir',resolve(process.env.CC_WEB_DIR||'dist-next')],{stdio:'pipe'});
 await expect.poll(async()=>{try{return(await fetch(base+'/api/v1/health')).status;}catch{return 0;}}).toBe(200);
 const host=(await api('hosts'))[0];
 for(let i=0;i<26;i++)tickets.push(await api('board/tickets',{id:randomUUID(),title:`Fixture ${String(i+1).padStart(2,'0')}: ${['Improve runtime event handling','Review shared ownership and next steps','Validate cross-machine workflow','Resolve the upstream review feedback','Document remaining implementation work'][i%5]}`,description:`## Intent\n\nMake the workflow easy to understand and validate. This ticket records intent, completed findings, and future work.\n\n## Completed findings\n\n- Reviewed current behavior.\n- Identified the remaining validation.\n\n## Next steps\n\n1. Implement the reviewed change.\n2. Run focused validation.\n\n### Execution evidence\n\nPID: 12345 (synthetic). Directory: /workspace/synthetic/project.\n\n${'Additional review context and supporting evidence. '.repeat(18)}`,status:['backlog','ready','in_progress','blocked','done'][i%5],priority:i%4===0?'high':'normal',context:{host:'fixture',endpoint:null,path:'/workspace/synthetic/project/with/a/long/location',session:'$0',session_name:'development',window:'@1',window_number:4,window_name:'project',pane:'%2',provider:i%2?'pi':'codex',model:'model-fixture',conversation:'synthetic-session'},host_revision:host.connection_revision,checklist:[{id:'review',text:'Confirm validation and remaining work',done:false}]}));
});
test.afterAll(()=>{backend?.kill('SIGTERM');if(dir)rmSync(dir,{recursive:true,force:true});});

test('compact cards, sortable list, spacious details and safe sequential ticket browsing',async({page})=>{
 let sockets=0;page.on('websocket',()=>sockets++);await page.goto(base+'/#/board');await expect(page.locator('.ticket-card')).toHaveCount(26);
 await expect(page.locator('.ticket-card select')).toHaveCount(0);expect((await page.locator('.ticket-card').allTextContents()).join(' ')).not.toContain('/workspace/synthetic');
 expect(await page.locator('.ticket-card').first().evaluate(el=>el.getBoundingClientRect().height)).toBeLessThan(160);
 await page.screenshot({path:'../test-results/tickets-board-after.png'});
 await page.getByRole('button',{name:'List view',exact:true}).click();await expect(page.getByRole('table',{name:'Tickets',exact:true})).toBeVisible();await expect(page.locator('.ticket-table tbody tr')).toHaveCount(26);
 await page.getByLabel('Sort tickets',{exact:true}).selectOption('number');await expect(page.locator('.ticket-table tbody tr').first()).toContainText('CC-1');await page.screenshot({path:'../test-results/tickets-list-after.png'});
 await page.getByLabel('Board column',{exact:true}).selectOption('blocked');await expect(page.locator('.ticket-table tbody tr')).toHaveCount(5);await page.getByLabel('Filter tickets',{exact:true}).fill('Fixture 04');await expect(page.locator('.ticket-table tbody tr')).toHaveCount(1);
 await page.getByLabel('Filter tickets',{exact:true}).fill('');await page.getByLabel('Board column',{exact:true}).selectOption('');
 await page.locator('.ticket-list-title').first().click();const dialog=page.getByRole('dialog',{name:'Ticket',exact:true});await expect(dialog).toBeVisible();const bounds=await dialog.boundingBox();expect(bounds!.width).toBeGreaterThan(1440*.9);expect(bounds!.height).toBeGreaterThan(900*.9);
 await expect(dialog.locator('.ticket-markdown h2').first()).toHaveText('Intent');await expect(dialog.getByLabel('Ticket Markdown description',{exact:true})).toBeHidden();await expect(dialog.getByLabel('Directory',{exact:true})).toHaveValue('/workspace/synthetic/project/with/a/long/location');
 await expect(dialog.getByRole('button',{name:'Previous ticket',exact:true})).toBeDisabled();await dialog.getByRole('button',{name:'Next ticket',exact:true}).click();await expect(dialog.getByLabel('Ticket title',{exact:true})).toHaveValue(tickets[1].title);
 const edited='Keep this unsaved draft';await dialog.getByLabel('Ticket title',{exact:true}).fill(edited);await dialog.getByRole('button',{name:'Next ticket',exact:true}).click();await answerPrompt(page,false);await expect(dialog.getByLabel('Ticket title',{exact:true})).toHaveValue(edited);
 await dialog.getByRole('button',{name:'Next ticket',exact:true}).click();await answerPrompt(page,true);await expect(dialog.getByLabel('Ticket title',{exact:true})).toHaveValue(tickets[2].title);expect((await api('board/tickets/'+tickets[1].id)).title).toBe(tickets[1].title);
 await dialog.getByRole('button',{name:'Edit Markdown',exact:true}).click();await expect(dialog.getByLabel('Ticket Markdown description',{exact:true})).toBeVisible();await dialog.getByRole('button',{name:'Preview Markdown',exact:true}).click();await expect(dialog.locator('.ticket-markdown h2').first()).toHaveText('Intent');await page.screenshot({path:'../test-results/ticket-detail-after.png'});
 await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();await page.reload();await expect(page.getByRole('button',{name:'List view',exact:true})).toHaveAttribute('aria-pressed','true');expect(sockets).toBe(0);
});

test('phone list and full-screen detail scroll naturally and keep terminal traffic absent',async({browser})=>{
 const page=await browser.newPage({viewport:{width:393,height:852},isMobile:true,hasTouch:true});let sockets=0;page.on('websocket',()=>sockets++);
 try{
  await page.goto(base+'/#/board');await page.getByRole('button',{name:'List view',exact:true}).click();await expect(page.locator('.ticket-table tbody tr')).toHaveCount(26);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);expect((await page.getByLabel('Board column',{exact:true}).boundingBox())!.width).toBeGreaterThan(150);expect((await page.getByLabel('Sort tickets',{exact:true}).boundingBox())!.width).toBeGreaterThan(150);await page.screenshot({path:'../test-results/tickets-list-phone.png'});
  await page.locator('.ticket-list-title').first().click();const dialog=page.getByRole('dialog',{name:'Ticket',exact:true});const box=await dialog.boundingBox();expect(box!.width).toBe(393);expect(box!.height).toBe(852);
  const layout=dialog.locator('.ticket-detail-layout');expect(await layout.evaluate(el=>el.scrollHeight>el.clientHeight)).toBe(true);await layout.evaluate(el=>{el.scrollTop=150;});expect(await layout.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);await layout.evaluate(el=>{el.scrollTop=0;});await expect(dialog.getByRole('button',{name:'Close dialog',exact:true})).toBeInViewport();await page.screenshot({path:'../test-results/ticket-detail-phone.png'});
  await page.setViewportSize({width:852,height:393});await expect(dialog).toBeVisible();expect(await dialog.evaluate(el=>el.scrollWidth<=innerWidth)).toBe(true);await expect(dialog.getByRole('button',{name:'Close dialog',exact:true})).toBeInViewport();expect(sockets).toBe(0);
 }finally{await page.close();}
});

test('editing a draft while the next ticket loads cannot discard the newer draft',async({page})=>{
 await page.goto(base+'/#/board');await page.getByRole('button',{name:'List view',exact:true}).click();await page.getByLabel('Sort tickets',{exact:true}).selectOption('number');await page.locator('.ticket-list-title').first().click();const dialog=page.getByRole('dialog',{name:'Ticket',exact:true});
 let release!:()=>void;const gate=new Promise<void>(r=>{release=r;});
 await page.route('**/board/tickets/'+tickets[1].id,async route=>{await gate;await route.continue();});
 const requested=page.waitForRequest(r=>r.url().endsWith('/board/tickets/'+tickets[1].id));await dialog.getByRole('button',{name:'Next ticket',exact:true}).click();await requested;
 await dialog.getByLabel('Ticket title',{exact:true}).fill('New edit while waiting');const returned=page.waitForResponse(r=>r.url().endsWith('/board/tickets/'+tickets[1].id));release();await returned;
 await expect(dialog.getByLabel('Ticket title',{exact:true})).toHaveValue('New edit while waiting');expect((await api('board/tickets/'+tickets[0].id)).title).toBe(tickets[0].title);
});

test('saving a ticket outside the active filter updates browsing controls without closing detail',async({page})=>{
 await page.goto(base+'/#/board');await page.getByRole('button',{name:'List view',exact:true}).click();await page.getByLabel('Board column',{exact:true}).selectOption('backlog');await page.getByLabel('Sort tickets',{exact:true}).selectOption('number');await page.locator('.ticket-list-title').first().click();const dialog=page.getByRole('dialog',{name:'Ticket',exact:true});
 await dialog.getByLabel('Ticket status',{exact:true}).selectOption('done');await dialog.getByRole('button',{name:'Save ticket',exact:true}).click();await expect(dialog).toContainText('Saved');await expect(dialog.locator('.ticket-detail-position')).toHaveText('Outside filters');await expect(dialog.getByRole('button',{name:'Next ticket',exact:true})).toBeDisabled();await expect(dialog.getByRole('button',{name:'Previous ticket',exact:true})).toBeDisabled();await expect(dialog.getByLabel('Ticket title',{exact:true})).toHaveValue(tickets[0].title);
});

test('late machine discovery replaces opaque Board IDs with display names',async({page})=>{
 let release!:()=>void;const ready=new Promise<void>(r=>{release=r;});
 await page.route('**/api/v1/hosts',async route=>{await ready;await route.continue();});
 try{
  await page.goto(base+'/#/board');const footer=page.locator('.ticket-card-footer').first();await expect(footer).toContainText('fixture');release();await expect(footer).toContainText('Fixture workstation');
 }finally{release();}
});

for(const width of [1440,393])test(`Review column, editor and list filter at ${width}px`,async({page})=>{
 await page.setViewportSize({width,height:850});let sockets=0;page.on('websocket',()=>sockets++);
 await page.goto(base+'/#/board');await page.getByRole('button',{name:'Board view',exact:true}).click();
 await expect(page.locator('.board-lane')).toHaveCount(6);
 const ticket=await api('board/tickets',{id:randomUUID(),title:`Review fixture ${width}`,description:'Awaiting human review',status:'in_progress',priority:'normal',context:{},checklist:[]});
 await page.getByRole('button',{name:'Refresh board',exact:true}).click();
 await page.getByRole('button',{name:ticket.title,exact:true}).click();const dialog=page.getByRole('dialog',{name:'Ticket',exact:true});
 await dialog.getByLabel('Ticket status',{exact:true}).selectOption('review');await dialog.getByRole('button',{name:'Save ticket',exact:true}).click();await expect(dialog).toContainText('Saved');
 await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();
 await expect(page.locator('.board-lane[data-status=review]')).toContainText(ticket.title);
 await page.getByRole('button',{name:'List view',exact:true}).click();await page.getByLabel('Board column',{exact:true}).selectOption('review');
 await expect(page.locator('.ticket-table tbody')).toContainText(ticket.title);await expect(page.locator('.ticket-status').first()).toHaveText('Review');
 await page.reload();await page.getByLabel('Board column',{exact:true}).selectOption('review');await expect(page.locator('.ticket-table tbody')).toContainText(ticket.title);
 expect(sockets).toBe(0);expect((await api('board/tickets/'+ticket.id)).runs).toEqual([]);
});

for(const width of [1440,393])test(`multiple upstream references round-trip with safe links and legacy updates at ${width}px`,async({page})=>{
 const ticket=await api('board/tickets',{id:randomUUID(),title:`Upstream fixture ${width}`,description:'External references',status:'backlog',priority:'normal',context:{},checklist:[]});
 await page.setViewportSize({width,height:852});await page.goto(base+'/#/board');await page.getByRole('button',{name:'List view',exact:true}).click();await page.getByLabel('Filter tickets',{exact:true}).fill(`Upstream fixture ${width}`);await page.locator('.ticket-list-title').click();const dialog=page.getByRole('dialog',{name:'Ticket',exact:true});
 await dialog.getByRole('button',{name:'Add upstream ticket',exact:true}).click();await dialog.getByLabel('Upstream ticket 1',{exact:true}).fill('RHAIRFE-123');await dialog.getByLabel('Upstream URL 1',{exact:true}).fill('https://issues.example.com/browse/RHAIRFE-123');
 await dialog.getByRole('button',{name:'Add upstream ticket',exact:true}).click();await dialog.getByLabel('Upstream ticket 2',{exact:true}).fill('org/repo#42');await dialog.getByLabel('Upstream URL 2',{exact:true}).fill('https://github.com/org/repo/issues/42');
 await dialog.getByRole('button',{name:'Save ticket',exact:true}).click();await expect(dialog).toContainText('Saved');let saved=await api('board/tickets/'+ticket.id);expect(saved.upstream).toHaveLength(2);await expect(dialog.locator('.ticket-upstream a').first()).toHaveAttribute('rel','noopener noreferrer');
 await dialog.getByRole('button',{name:'Remove upstream ticket 2',exact:true}).click();await dialog.getByLabel('Upstream URL 1',{exact:true}).fill('');await dialog.getByRole('button',{name:'Save ticket',exact:true}).click();await expect(dialog).toContainText('Saved');saved=await api('board/tickets/'+ticket.id);expect(saved.upstream).toEqual([{label:'RHAIRFE-123',url:''}]);
 const legacy={...saved,host_revision:null};delete legacy.upstream;delete legacy.number;delete legacy.runs;delete legacy.created_at;delete legacy.updated_at;
 const updated=await api('board/tickets',legacy);expect(updated.upstream).toEqual(saved.upstream);
 const stale=await fetch(base+'/api/v1/board/tickets',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({...legacy,upstream:[]})});expect(stale.status).toBe(409);
 for(const upstream of [[{label:'unsafe',url:'javascript:alert(1)'}],Array.from({length:21},()=>({label:'overflow',url:''}))]){const invalid=await fetch(base+'/api/v1/board/tickets',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({...legacy,revision:updated.revision,upstream})});expect(invalid.status).toBe(400);}
 const cleared=await api('board/tickets',{...legacy,revision:updated.revision,upstream:[]});expect(cleared.upstream).toEqual([]);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('released runs show verified evidence without a live agent action',async({page})=>{
 const t=tickets[0];
 const common={host:'fixture',project:'/workspace/project',provider:'pi',model:'fixture-model',prompt:'Reviewed handoff',released:true};
 await page.route('**/board/tickets/'+t.id,r=>r.fulfill({json:{...t,runs:[
  {...common,id:'legacy-launch',created_at:1,result:{found:false,conversation:'legacy-session'}},
  {...common,id:'verified-launch',created_at:2,result:{found:false,verified_conversation:{session:'verified-pi-session',candidate_id:'a'.repeat(64)},recorded_target:{session:'$1',window:'@2',pane:'%3'}}}
 ]}}));
 await page.goto(base+'/#/board');await page.getByRole('button',{name:'List view',exact:true}).click();
 await page.getByLabel('Sort tickets',{exact:true}).selectOption('number');
 await page.locator('.ticket-list-title').first().click();
 const history=page.locator('.ticket-run-history'),runs=history.locator(':scope > details');
 await expect(runs).toHaveCount(2);
 await runs.first().locator(':scope > summary').click();
 await expect(runs.first()).toContainText('Verified original session: verified-pi-session');
 await expect(runs.first()).toContainText('Recorded tmux target: $1 · @2 · %3');
 await expect(runs.first().getByRole('button')).toHaveCount(0);
 await runs.last().locator(':scope > summary').click();
 await expect(runs.last()).toContainText('Recorded session (not independently verified): legacy-session');
});

for(const width of [1440,390,320])test('ticket header dismissal preserves ticket state at '+width,async({page})=>{
 await page.setViewportSize({width,height:844});
 await page.goto(base+'/#/board');
 await page.getByRole('button',{name:'List view',exact:true}).click();
 await page.getByLabel('Sort tickets',{exact:true}).selectOption('number');
 const open=page.locator('.ticket-list-title').first();
 const before=await api('board/tickets/'+tickets[0].id);
 await open.click();
 const dialog=page.getByRole('dialog',{name:'Ticket',exact:true});
 const close=dialog.getByRole('button',{name:'Close dialog',exact:true});
 await expect(close).toHaveAttribute('title','Close dialog');
 await expect(dialog.locator('.ticket-actions')).not.toContainText('Close');
 const box=(await close.boundingBox())!,bounds=(await dialog.boundingBox())!;
 expect(bounds.x+bounds.width-box.x-box.width).toBeLessThan(30);
 expect(box.y-bounds.y).toBeLessThan(24);
 await dialog.getByLabel('Ticket title',{exact:true}).fill('Unsaved draft');
 await close.click();await answerPrompt(page,false);
 await expect(dialog.getByLabel('Ticket title',{exact:true})).toHaveValue('Unsaved draft');
 await close.focus();await page.keyboard.press('Enter');await answerPrompt(page,true);
 await expect(dialog).toBeHidden();
 await open.click();await expect(dialog).toBeVisible();await page.keyboard.press('Escape');await expect(dialog).toBeHidden();
 expect(await api('board/tickets/'+tickets[0].id)).toEqual(before);
});

test('Done cards preserve live activity and history without inferring state from an old launch',async({page})=>{
 const cases=['old','working','attention','unknown','disconnected','exited','released','open'];
 const rows=cases.map((id,index)=>{
  const run={id:'launch-'+id,host:'fixture',project:'/fixture',provider:'pi',result:{running:id!=='exited',exited:id==='exited'},released:id==='released',created_at:1700000000};
  return {...tickets[index],id,title:id,status:id==='open'?'ready':'done',run,runs:[run]};
 });
 const writes:string[]=[];
 await page.route('**/api/v1/board/**',r=>{
  const path=new URL(r.request().url()).pathname;
  if(r.request().method()!=='GET')writes.push(path);
  if(path.endsWith('/activity'))return r.fulfill({json:{items:{
   working:{state:'working'},attention:{state:'approval',needs_attention:true},
   unknown:{state:'unknown'},disconnected:{state:'disconnected'},released:{state:'ready'}
  }}});
  if(path.endsWith('/tickets'))return r.fulfill({json:{tickets:rows}});
  return r.fulfill({json:rows[0]});
 });
 await page.goto(base+'/#/board');
 const card=(id:string)=>page.locator('[data-ticket-id="'+id+'"]');
 await expect(card('working').locator('.ticket-agent-state')).toHaveText('working');
 await expect(card('attention').locator('.ticket-agent-state')).toHaveText('Needs attention');
 await expect(card('open')).toContainText('Agent launched · status unknown');
 for(const id of ['old','unknown','disconnected','exited','released']){
  await expect(card(id)).toBeVisible();
  await expect(card(id).locator('.ticket-agent-state')).toHaveCount(0);
 }
 await card('old').locator('.ticket-card-title').click();
 const history=page.locator('.ticket-run-history');
 await expect(history).toContainText('Running at last check');
 await history.locator('summary').filter({hasText:'Running at last check'}).click();
 await expect(history.getByText('Launch ID: launch-old')).toBeVisible();
 expect(writes).toEqual([]);
});
