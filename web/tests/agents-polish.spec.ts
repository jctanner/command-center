import {refreshQueue,openQueueFilters} from './queue-controls';
import {test,expect} from '@playwright/test';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {spawn,type ChildProcess} from 'node:child_process';import {createServer} from 'node:net';
let dir:string,base:string,backend:ChildProcess;
test.beforeAll(async()=>{dir=mkdtempSync(join(tmpdir(),'cc-polish-'));writeFileSync(join(dir,'config.toml'),'hosts=[]\n');const s=createServer();const port=await new Promise<number>(r=>s.listen(0,'127.0.0.1',()=>r((s.address()as {port:number}).port)));await new Promise<void>(r=>s.close(()=>r()));base=`http://127.0.0.1:${port}`;backend=spawn(resolve(process.env.CC_BINARY||'../target/release/command-center'),['--listen',base.slice(7),'--config',join(dir,'config.toml'),'--web-dir',resolve(process.env.CC_WEB_DIR||'dist-next')],{stdio:'ignore'});await expect.poll(async()=>{try{return(await fetch(base+'/api/v1/health')).status}catch{return 0}}).toBe(200);});
test.afterAll(async()=>{if(backend?.exitCode===null){const exited=new Promise<void>(r=>backend.once('exit',()=>r()));backend.kill('SIGTERM');await exited;}if(dir)rmSync(dir,{recursive:true,force:true});});
const metric=(instance:string,conversation:string,used=142000,window:number|null=400000,observed=20)=>({source:'codex_native_usage',provider:'codex',conversation,instance,association:'process',complete:true,limited:false,session:{input:1400000,output:20000,cached_input:1200000,cache_write:null,reasoning_output:10000,total:1420000},input_includes_cache:true,context:{used,window,reported_at:null},observed_at:observed,note:'Native reported usage'});
async function fixture(page:any){
 const host={id:'fixture',name:'North',connection_revision:'endpoint',remote:false};let reads=0,older=false,project=false;const writes:string[]=[];let sockets=0;
 const items=Array.from({length:18},(_,i)=>({id:'agent'+i,session:'$0',session_name:'session',window:'@'+i,window_name:'worker'+i,pane:'%'+i,project:'/projects/'+(i===1?'special':'project'+i),agent:'codex',prompt:'Live agent',context:'',status:'live',activity:{state:'working',source:'fixture',observed_at:1},card:{revision:1,name:i===0?'Primary development':i===1?'Packaging search target':'Worker '+i,notes:'',pinned:i===0,color:i===0?'#3377ff':''},attention:{key:'key'+i,instance:'process'+i,needs_attention:false},token_metrics:metric('process'+i,'thread'+i,100000,400000,10)}));
 const receipts=[{id:'own',host:'fixture',session:'$0',window:'@0',pane:'%0',instance:'process0',text:'Own process receipt',status:'queued',revision:1,created_at:1,updated_at:1},{id:'other',host:'fixture',session:'$0',window:'@1',pane:'%1',instance:'process1',text:'Other agent receipt',status:'queued',revision:1,created_at:2,updated_at:2},{id:'old',host:'fixture',session:'$0',window:'@0',pane:'%0',instance:'old-process',text:'Previous process receipt',status:'uncertain',revision:1,created_at:3,updated_at:3}];
 const state={pendingComplete:false,longHistory:false};
 const activities=()=>Array.from({length:6},(_,i)=>({id:'activity'+i,position:10+i,order:0,kind:i%2?'thinking':'tool',title:i%2?'Thinking':'exec',status:i%2?'recorded':'completed',text:'Safe event '+i,output:i%2?'':'<img src=x onerror=alert(1)>'})).concat([{id:'pending',position:state.longHistory?16:30,order:0,kind:'tool',title:'Pending tool',status:state.pendingComplete?'completed':'pending',text:''},{id:'error',position:31,order:0,kind:'tool',title:'Failed tool',status:'error',text:''},{id:'background',position:32,order:0,kind:'tool',title:'Background tool',status:'background',text:''}]);
 await page.route('**/api/v1/events/hosts',r=>r.fulfill({contentType:'text/event-stream',body:'event: hosts\ndata: '+JSON.stringify({hosts:[host]})+'\n\n'}));await page.route('**/api/v1/hosts',r=>r.fulfill({json:[host]}));await page.route('**/api/v1/hosts/*/inventory',r=>r.fulfill({json:{sessions:[]}}));await page.route('**/api/v1/queue',r=>r.fulfill({json:{checked_at:Date.now()/1000,hosts:[{...host,items}]}}));await page.route('**/api/v1/agents/outbox',r=>r.fulfill({json:{entries:receipts}}));
 await page.route('**/agents/conversation?*',r=>{reads++;const q=new URL(r.request().url()).searchParams;const i=Number(q.get('pane')!.slice(1));project=q.get('conversation')==='project-history';older=q.has('before');return r.fulfill({json:{instance:'process'+i,provider:'codex',project:items[i].project,context:'',selected:project?'project-history':'thread'+i,association:project?'project':'process',conversations:[{id:'thread'+i,session:'thread'+i,linked:true},{id:'project-history',session:'project-history',linked:false}],messages:older?[{id:'1',role:'assistant',text:'Earlier reply',timestamp:''}]:[{id:'2',role:'user',text:'Fixture request',timestamp:''},...(state.longHistory?[{id:'18',role:'assistant',text:'Anchor paragraph\n\n'+('Reading position stays stable.\n\n'.repeat(60)),timestamp:''}]:[]),{id:'100',role:'assistant',text:'Latest reply remains readable',timestamp:''}],activities:older?[{id:'earlier',position:5,order:0,kind:'tool',title:'Earlier tool',status:'completed',text:''}]:activities(),older_cursor:older?undefined:2,token_metrics:{...metric('process'+i,project?'project-history':'thread'+i,project?250000:142000,project?null:400000),association:project?'project':'process'},send_available:true,message_token:'fixture',attention:false}});});
 page.on('request',r=>{if(r.method()!=='GET')writes.push(r.url());});page.on('websocket',()=>sockets++);await page.goto(base+'/#/queue');return{items,receipts,state,reads:()=>reads,writes,sockets:()=>sockets};
}
for(const width of [1440,1280,393])test(`finished activity groups without hiding pending/error/background at ${width}`,async({page})=>{
 await page.setViewportSize({width,height:900});const f=await fixture(page);await page.locator('.queue-card').first().click();const history=page.getByLabel('Conversation messages',{exact:true}),group=history.locator('.agent-activity-run');await expect(group).toHaveCount(1);await expect(group.locator(':scope > summary')).toHaveText('3 completed tool calls · 3 thinking entries');await expect(group.locator('.agent-activity').first()).toBeHidden();for(const id of ['pending','error','background'])await expect(history.locator(`[data-activity-id="${id}"]`)).toBeVisible();await group.locator(':scope > summary').click();await group.locator('.agent-activity').first().locator('summary').click();await expect(group.locator('.agent-activity').first().locator('pre').last()).toContainText('<img');await expect(history.locator('img')).toHaveCount(0);
 const input=page.getByRole('textbox',{name:'Message to agent',exact:true});await input.fill('Keep my draft');await group.locator('.agent-activity').first().locator('summary').focus();const before=f.reads();await expect.poll(f.reads,{timeout:10000}).toBeGreaterThan(before);await expect(group).toHaveAttribute('open','');await expect(group.locator('.agent-activity').first().locator('summary')).toBeFocused();await expect(input).toHaveValue('Keep my draft');await page.getByRole('button',{name:'Load older messages',exact:true}).click();await expect(history).toContainText('Earlier reply');await expect(group).toHaveAttribute('open','');expect(f.sockets()).toBe(0);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:`../test-results/agents-polish-${width}.png`});
});
test('selected process counters synchronize but project history never transfers to live card',async({page})=>{
 const f=await fixture(page);const card=page.locator('.queue-card').first();await card.click();await expect(card).toContainText('Context 142k / 400k (36%)');await expect(page.locator('.agent-token-detail')).toBeHidden();await expect(page.locator('.agent-token-detail')).toContainText('Context 142k / 400k (36%)');await refreshQueue(page);await expect(card).toContainText('Context 142k');await page.getByRole('button',{name:'Details',exact:true}).click();await expect(page.getByRole('dialog',{name:'Agent details',exact:true}).locator('.agent-token-detail')).toBeVisible();await page.getByLabel('Conversation history',{exact:true}).selectOption('project-history');await expect(page.locator('.agent-token-detail')).toContainText('Selected history · Context 250k');await expect(card).not.toContainText('250k');await expect(page.locator('.agent-token-detail meter')).toBeHidden();expect(f.sockets()).toBe(0);
});
test('search composes filters, preserves draft/selection and owns only its own shortcuts',async({page})=>{
 const f=await fixture(page);await page.locator('.queue-card').first().click();const input=page.getByRole('textbox',{name:'Message to agent',exact:true}),search=page.getByRole('searchbox',{name:'Search agents'});await input.fill('draft');await input.press('/');await expect(input).toHaveValue('draft/');await page.locator('.queue-chat-header').click();await page.keyboard.press('/');await expect(search).toBeFocused();await search.fill('north special');await expect(page.locator('.queue-card')).toHaveCount(1);await expect(page.locator('.queue-card')).toContainText('Packaging search target');await expect(page.locator('.queue-chat-header')).toContainText('Primary development');await expect(input).toHaveValue('draft/');await search.press('ArrowDown');await expect(page.locator('.queue-card')).toBeFocused();await page.keyboard.press('Enter');await expect(page.locator('.queue-chat-header')).toContainText('Packaging search target');await search.fill('no matches');await expect(page.locator('.queue-card')).toHaveCount(0);await search.press('Escape');await expect(page.locator('.queue-card')).toHaveCount(18);const filters=await openQueueFilters(page);await page.getByLabel('Agent status',{exact:true}).selectOption('ready');await filters.getByRole('button',{name:'Done',exact:true}).click();await search.fill('packaging');await expect(page.locator('.queue-card')).toHaveCount(0);expect(f.sockets()).toBe(0);
});
test('agent outbox freezes an exact process scope and never offers global bulk mutations',async({page})=>{
 const f=await fixture(page);await page.locator('.queue-card').first().click();await page.getByRole('button',{name:'Details',exact:true}).click();await page.getByRole('button',{name:'Agent outbox',exact:true}).click();const scoped=page.getByRole('dialog',{name:'Agent outbox',exact:true});await expect(scoped).toContainText('Own process receipt');await expect(scoped).not.toContainText('Other agent receipt');await expect(scoped).not.toContainText('Previous process receipt');await expect(scoped.getByRole('button',{name:'Cancel all queued',exact:true})).toBeHidden();await scoped.locator('button').filter({hasText:'Cancel all queued'}).evaluate((b:HTMLButtonElement)=>b.click());expect(f.writes).toEqual([]);await scoped.getByRole('button',{name:'Close outbox'}).click();await page.getByRole('button',{name:'Close details'}).click();await openQueueFilters(page);await page.getByRole('button',{name:'All outboxes',exact:true}).click();const all=page.getByRole('dialog',{name:'All outboxes',exact:true});await expect(all).toContainText('Own process receipt');await expect(all).toContainText('Previous process receipt');await expect(all).toContainText('Other agent receipt');await expect(all.getByRole('button',{name:'Cancel all queued',exact:true})).toBeVisible();expect(f.sockets()).toBe(0);
});
test('replacement processes and newly linked conversations cannot inherit detail counters',async({page})=>{
 const f=await fixture(page);await page.locator('.queue-card').first().click();const card=page.locator('.queue-card').first(),panel=page.locator('.agent-token-detail');await expect(card).toContainText('142k');
 (f.items[0].attention as any).history_id='new-thread';f.items[0].token_metrics=metric('process0','new-thread',5000,400000,40);await refreshQueue(page);await expect(card).toContainText('Context 5k');await expect(panel).toContainText('Usage unreported');await expect(card).not.toContainText('142k');
 f.items[0].attention.instance='replacement';f.items[0].token_metrics=metric('replacement','replacement-thread',7000,400000,50);await refreshQueue(page);await expect(card).toContainText('Context 7k');await expect(panel).toContainText('Context 7k');await expect(panel).not.toContainText('142k');
});
test('unknown card metrics are not backfilled from an older detail observation',async({page})=>{
 const f=await fixture(page);await page.locator('.queue-card').first().click();await expect(page.locator('.queue-card').first()).toContainText('142k');(f.items[0] as any).token_metrics=null;await refreshQueue(page);await expect(page.locator('.queue-card').first()).toContainText('Usage unreported');
});

test('a focused pending tool keeps keyboard focus when it joins a finished activity run',async({page})=>{
 const f=await fixture(page);await page.locator('.queue-card').first().click();const pending=page.locator('[data-activity-id="pending"]');await pending.locator('summary').focus();f.state.pendingComplete=true;const before=f.reads();await expect.poll(f.reads,{timeout:10000}).toBeGreaterThan(before);await expect(pending).toHaveAttribute('data-status','completed');await expect(pending.locator('summary')).toBeFocused();await expect(pending.locator('..')).toHaveAttribute('open','');
});
test('folding newly completed activity above a reading position preserves the visible message anchor',async({page})=>{
 const f=await fixture(page);await page.locator('.queue-card').first().click();f.state.longHistory=true;await refreshQueue(page);const message=page.locator('[data-message-id="18"]'),history=page.getByLabel('Conversation messages',{exact:true});await expect(message).toContainText('Anchor paragraph');await history.evaluate(el=>el.scrollTop=350);const before=(await message.boundingBox())!.y;f.state.pendingComplete=true;await refreshQueue(page);await expect(page.locator('[data-activity-id="pending"]')).toHaveAttribute('data-status','completed');expect(Math.abs((await message.boundingBox())!.y-before)).toBeLessThan(2);
});
for(const [width,height] of [[393,852],[852,393],[1280,768]])test(`search toolbar and composer stay within ${width}x${height}`,async({page})=>{
 await page.setViewportSize({width,height});const f=await fixture(page),search=page.getByRole('searchbox',{name:'Search agents'});await expect(search).toBeVisible();const bounds=await search.boundingBox();expect(bounds!.x).toBeGreaterThanOrEqual(0);expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(width);if(width>900){const controls=page.locator('.queue-heading>button,.queue-heading>.queue-search');const sizes=await controls.evaluateAll(es=>es.map(e=>e.getBoundingClientRect().height));expect(Math.max(...sizes)-Math.min(...sizes)).toBeLessThanOrEqual(2);}
 await search.fill('primary');await page.locator('.queue-card').click();const composer=page.getByRole('textbox',{name:'Message to agent',exact:true});await expect(composer).toBeVisible();const rect=await composer.boundingBox();expect(rect!.y+rect!.height).toBeLessThanOrEqual(height);expect(await page.getByLabel('Conversation messages',{exact:true}).evaluate(el=>el.clientHeight)).toBeGreaterThan(90);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);expect(f.sockets()).toBe(0);
});

for(const [width,height]of [[1440,900],[1366,768],[393,852],[852,393]])test(`primary toolbar, modal filters and chat tab preserve draft at ${width}x${height}`,async({page})=>{
 await page.setViewportSize({width,height});const f=await fixture(page);await page.locator('.queue-card').first().click();const input=page.getByRole('textbox',{name:'Message to agent',exact:true});await input.fill('Keep the chat draft');await expect(page.locator('.queue-heading>button')).toHaveText(['Start agent','Needs You','Filters']);await expect(page.getByRole('button',{name:'All outboxes',exact:true})).toBeHidden();
 if(width>900){await expect(page.locator('.queue-chat-tabbar .queue-chat-header')).toBeVisible();await expect(page.locator('.queue-detail .queue-chat-header')).toHaveCount(0);const header=await page.locator('.queue-chat-tabbar').boundingBox(),detail=await page.locator('.queue-detail').boundingBox();expect(Math.abs(header!.x-detail!.x)).toBeLessThan(2);expect(Math.abs(header!.width-detail!.width)).toBeLessThan(2);expect(Math.abs(header!.y+header!.height-detail!.y)).toBeLessThan(2);}
 else{await expect(page.locator('.queue-detail .queue-chat-header')).toBeVisible();await expect(page.locator('.queue-chat-tabbar')).toBeHidden();await page.getByRole('button',{name:'← Agents',exact:true}).click();}
 await page.getByRole('searchbox',{name:'Search agents'}).fill('primary');const filters=await openQueueFilters(page);await expect(filters.getByLabel('Agent status')).toBeFocused();await filters.getByLabel('Queue machine').selectOption('fixture');await filters.getByLabel('Queue project').selectOption(JSON.stringify(['fixture','/projects/project0']));await filters.getByLabel('Agent status').selectOption('working');await expect(page.locator('.queue-filter-trigger')).toHaveText('Filters (3)');await filters.getByRole('button',{name:'Clear filters'}).click();await expect(page.locator('.queue-filter-trigger')).toHaveText('Filters');await page.keyboard.press('Escape');await expect(filters).toBeHidden();await expect(page.locator('.queue-filter-trigger')).toBeFocused();await expect(page.getByRole('searchbox',{name:'Search agents'})).toHaveValue('primary');if(width<=900)await page.locator('.queue-card').first().click();await expect(input).toHaveValue('Keep the chat draft');
 if(width>900){await page.locator('.queue-card').first().click();await page.setViewportSize({width:393,height:852});await expect(page.locator('.queue-detail .queue-chat-header')).toBeVisible();await expect(input).toHaveValue('Keep the chat draft');await page.setViewportSize({width,height});await expect(page.locator('.queue-chat-tabbar .queue-chat-header')).toBeVisible();await expect(page.locator('.queue-chat-header')).toHaveCount(1);}
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);expect(f.sockets()).toBe(0);await page.screenshot({path:`../test-results/agent-toolbar-tab-${width}x${height}.png`});
});

test('filter modal never acknowledges replies hidden behind it',async({page})=>{const f=await fixture(page);await page.locator('.queue-card').first().click();await expect(page.getByLabel('Conversation messages',{exact:true})).toBeVisible();const filters=await openQueueFilters(page);await page.route('**/agents/conversation?*',r=>r.fulfill({json:{instance:'process0',provider:'codex',project:'/projects/project0',selected:'thread0',association:'process',conversations:[],messages:[{id:'new',role:'assistant',text:'Unread while filters are open',timestamp:''}],send_available:false,attention:false,read_state:{key:'key0',instance:'process0',revision:2,finished:false,new_approval:false,unread_reply:true,conversation:'thread0',reply_cursor:'new'}}}));await filters.getByRole('button',{name:'Refresh queue',exact:true}).click();await expect(page.getByLabel('Conversation messages',{exact:true})).toContainText('Unread while filters are open');expect(f.writes.filter(p=>p.includes('/attention/read'))).toEqual([]);await filters.getByRole('button',{name:'Done',exact:true}).click();});

for(const width of [1440,1280])test(`chat tab survives cross-provider selections and polling at ${width}px`,async({page})=>{
 await page.setViewportSize({width,height:900});const f=await fixture(page);Object.assign(f.items[1],{agent:'claude',acp:{broker:'switch-broker',instance:'broker-instance',endpoint:'fixture'}});f.items[1].card.name='ACP coordinator fixture';f.items[2].agent='pi';f.items[2].card.name='Native pi fixture';
 const snapshot={instance:'broker-instance',card_instance:'process1',provider:'claude',state:'ready',sequence:1,session_id:'acp-thread',messages:[{id:'reply',role:'assistant',text:'ACP conversation fixture'}],tools:[],permissions:[],receipts:[],read_state:f.items[1].attention,activity:{state:'ready',source:'acp_broker',reason:'Fixture ready',observed_at:Math.floor(Date.now()/1000)}};
 await page.route('**/acp/switch-broker?*',r=>r.fulfill({json:snapshot}));await page.route('**/acp/switch-broker/events?*',r=>r.fulfill({contentType:'text/event-stream',body:'event: snapshot\ndata: '+JSON.stringify(snapshot)+'\n\n'}));await refreshQueue(page);
 const native=page.getByRole('textbox',{name:'Message to agent',exact:true}),acp=page.getByRole('textbox',{name:'Message to ACP agent',exact:true});
 async function select(id:string,title:string){await page.locator(`[data-agent-id="${id}"]`).click();await expect(page.locator('.queue-chat-tabbar>.queue-chat-header')).toBeVisible();await expect(page.locator('.queue-chat-tabbar h2')).toHaveText(title);await expect(page.locator('.queue-chat-header')).toHaveCount(1);await expect(page.locator('.queue-chat-header .agent-state')).toHaveCount(0);await refreshQueue(page);await expect(page.locator('.queue-chat-tabbar h2')).toHaveText(title);}
 await select('agent0','Primary development');await native.fill('Native draft stays native');await select('agent1','ACP coordinator fixture');const metrics=page.locator('.acp-integrated-chat .agent-token-detail');await expect(metrics).toBeHidden();await page.getByRole('button',{name:'Details',exact:true}).click();await expect(page.getByRole('dialog',{name:'Agent details',exact:true}).locator('.agent-token-detail')).toBeVisible();await page.getByRole('button',{name:'Close details',exact:true}).click();await expect(metrics).toBeHidden();await acp.fill('ACP draft stays ACP');await select('agent2','Native pi fixture');await native.fill('Pi draft stays Pi');await select('agent1','ACP coordinator fixture');await expect(acp).toHaveValue('ACP draft stays ACP');await select('agent0','Primary development');await expect(native).toHaveValue('Native draft stays native');
 await page.setViewportSize({width:393,height:852});await expect(page.locator('.queue-detail>.queue-chat-header')).toBeVisible();await expect(native).toHaveValue('Native draft stays native');await page.getByRole('button',{name:'← Agents',exact:true}).click();await page.locator('[data-agent-id="agent1"]').click();await expect(page.locator('.acp-integrated-chat>.queue-chat-header')).toBeVisible();await expect(acp).toHaveValue('ACP draft stays ACP');await page.setViewportSize({width,height:900});await expect(page.locator('.queue-chat-tabbar h2')).toHaveText('ACP coordinator fixture');await select('agent2','Native pi fixture');await expect(native).toHaveValue('Pi draft stays Pi');expect(f.sockets()).toBe(0);expect(f.writes).toEqual([]);await page.screenshot({path:`../test-results/chat-tab-cross-provider-${width}.png`});
});

for(const width of [1440,393])test(`runtime occupies existing context row without changing card dimensions at ${width}px`,async({page})=>{
 await page.setViewportSize({width,height:852});const f=await fixture(page),card=page.locator('[data-agent-id="agent0"]');
 const before=await card.boundingBox();
 for(const [seconds,label]of [[null,'—'],[0,'0m'],[2520,'42m'],[11520,'3h12m'],[187200,'2d4h']] as const){
  (f.items[0] as any).runtime_seconds=seconds;await refreshQueue(page);await expect(card.locator('.queue-card-runtime')).toHaveText(label);
  const box=await card.boundingBox();expect(box!.width).toBe(before!.width);expect(box!.height).toBe(before!.height);
  const meter=await card.locator('.agent-context-bar').boundingBox(),runtime=await card.locator('.queue-card-runtime').boundingBox();expect(Math.abs(meter!.y+meter!.height/2-runtime!.y-runtime!.height/2)).toBeLessThan(2);expect(runtime!.x).toBeGreaterThan(meter!.x);expect(runtime!.x+runtime!.width).toBeLessThan(meter!.x+meter!.width);const track=await card.locator('.agent-token-metrics').boundingBox();expect(Math.abs(meter!.width-track!.width)).toBeLessThan(1);
 }
 expect(f.sockets()).toBe(0);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.screenshot({path:`../test-results/agent-card-runtime-${width}.png`});
});

for(const width of [1440,393])test(`reported model shares card metadata without growing the card at ${width}px`,async({page})=>{
 await page.setViewportSize({width,height:852});const f=await fixture(page),card=page.locator('[data-agent-id="agent0"]'),row=card.locator('.queue-card-context');await expect(card).toBeVisible();const before=await card.boundingBox();
 (f.items[0].token_metrics as any).model='reported-model-with-a-very-long-name';await refreshQueue(page);await expect(row).toContainText('codex / reported-model-with-a-very-long-name');await expect(row).toHaveAttribute('title',/reported-model-with-a-very-long-name/);
 const after=await card.boundingBox();expect(after!.width).toBe(before!.width);expect(after!.height).toBe(before!.height);
 (f.items[0].token_metrics as any).association='project';await refreshQueue(page);await expect(row).not.toContainText('reported-model');
 (f.items[0].token_metrics as any).model=null;await refreshQueue(page);await expect(row).not.toContainText(' / ');expect(f.sockets()).toBe(0);
});

for(const [width,height] of [[1440,900],[390,844],[844,390]])test.describe('filter feedback '+width,()=>{
 test.use({viewport:{width,height},hasTouch:width<900,isMobile:width<900});
 test('counts matching agents, retains search and exposes each status once',async({page})=>{
  await fixture(page);
  await expect(page.locator('.queue-card')).toHaveCount(18);
  const search=page.getByRole('searchbox',{name:'Search agents'});
  await search.fill('primary');
  const filters=await openQueueFilters(page);
  const summary=filters.getByRole('status');
  const reset=filters.getByRole('button',{name:'Clear filters'});
  const done=filters.getByRole('button',{name:'Done'});
  const status=filters.getByLabel('Agent status');
  await expect(summary).toContainText('1 of 18 agents');
  await expect(summary).toContainText('primary');
  await expect(reset).toBeDisabled();
  await expect(filters.getByRole('button',{name:/^(All agents|Needs attention)$/})).toHaveCount(0);
  await status.selectOption('needs_attention');
  await expect(summary).toContainText('0 of 18 agents');
  await expect(reset).toBeEnabled();
  await expect(done).toBeInViewport({ratio:1});
  await expect(reset).toBeInViewport({ratio:1});
  await filters.getByText('Workstreams',{exact:true}).scrollIntoViewIfNeeded();
  expect(await filters.locator('.ui-body').evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1);
  await reset.click();
  await expect(status).toBeFocused();
  await expect(summary).toContainText('1 of 18 agents');
  await done.click();
  await expect(search).toHaveValue('primary');
  await expect(page.locator('.queue-card')).toHaveCount(1);
  await expect(page.locator('.queue-filter-trigger')).toBeFocused();
 });
});

test('chat scrollbar appears on scroll and hides without changing the reading position',async({page})=>{
 const f=await fixture(page);
 f.state.longHistory=true;
 await page.locator('.queue-card').first().click();
 const history=page.getByLabel('Conversation messages',{exact:true});
 await expect(history).toContainText('Anchor paragraph');
 await expect(history).not.toHaveClass(/chat-scrolling/);
 const idle=await history.evaluate(el=>getComputedStyle(el).scrollbarColor);
 const width=await history.evaluate(el=>el.clientWidth);
 await history.focus();await history.press('Home');
 await expect.poll(()=>history.evaluate(el=>el.scrollTop)).toBe(0);
 await history.press('PageDown');
 await expect(history).toHaveClass(/chat-scrolling/);
 await expect(history).not.toHaveCSS('scrollbar-color',idle);
 expect(await history.evaluate(el=>el.clientWidth)).toBe(width);
 await expect(history).toHaveCSS('scrollbar-color',idle);
 expect(await history.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
 expect(await history.evaluate(el=>el.clientWidth)).toBe(width);
});
