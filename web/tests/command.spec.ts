import {answerPrompt} from './ui-prompt';
import {test,expect} from '@playwright/test';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn,execFileSync,type ChildProcess} from 'node:child_process';
import {createServer} from 'node:net';
import {randomUUID} from 'node:crypto';

let dir:string,base:string,backend:ChildProcess;
function cli(...args:string[]){return JSON.parse(execFileSync('python3',[resolve('../coordinator/tools/cc_decisions.py'),'--url',base,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));}
test.beforeAll(async()=>{
 dir=mkdtempSync(join(tmpdir(),'cc-command-'));const config=join(dir,'config.toml');writeFileSync(config,'hosts = []\n');
 const server=createServer();const port=await new Promise<number>(r=>server.listen(0,'127.0.0.1',()=>r((server.address() as {port:number}).port)));await new Promise<void>(r=>server.close(()=>r()));
 base='http://127.0.0.1:'+port;
 backend=spawn(resolve(process.env.CC_BINARY||'../target/debug/command-center'),['--listen',base.slice(7),'--config',config,'--web-dir',resolve(process.env.CC_WEB_DIR||'dist-next')],{stdio:'ignore'});
 await expect.poll(async()=>{try{return (await fetch(base+'/api/v1/health')).status}catch{return 0}}).toBe(200);
});
test.afterAll(async()=>{
 if(backend&&backend.exitCode===null){const done=new Promise<void>(r=>backend.once('exit',()=>r()));backend.kill('SIGTERM');await done;}
 if(dir)rmSync(dir,{force:true,recursive:true});
});

function save(data:object){
 const file=join(dir,'write.json');writeFileSync(file,JSON.stringify({actor:'coordinator.pi',...data}),{mode:0o600});
 return cli('save','--input',file);
}
test('Command keeps human choices across coordinator changes without sending agent input',async({page})=>{
 const id=randomUUID();
 const brief={kind:'review',about:'The Command Center demo shows new users how to run their first agent.',if_deferred:'The demo stays unpublished.',consequences:['Viewers may miss the final command.','Viewers see every step but spend longer watching.','Recording pauses for your notes.'],references:[{title:'CC-186 · Narrated demo',url:'https://example.org/demo'}],request:'Prepare a narrated demo that is easy to follow.',recommended_index:0,comparison:[{label:'Duration',values:['45 sec','90 sec','TBD']},{label:'Final frame',values:['3 seconds','8 seconds','Custom']}],question:'Which cut should we use for the narrated demo?',context:'The 45-second cut keeps the walkthrough moving. The longer version gives viewers time to read the terminal output.',source:'CC-186 · Demo review · cuts A and B',options:['A · Short cut','B · Full walkthrough','Request edits'],recommendation:'Keep the short cut and hold the final frame for three seconds.'};
 save({id,topic:'demo.cut',revision:0,action:'create',brief});
 const mutations:string[]=[];
 page.on('request',r=>{if(r.method()==='POST')mutations.push(new URL(r.url()).pathname)});
 await page.goto(base+'/#/command');
 const pane=page.locator('#command-pane');
 const open=async()=>{
  await pane.getByRole('button',{name:'Toggle decisions'}).click();
  await pane.locator('.cmd-cards button').filter({hasText:brief.question}).click();
 };
 await open();
 await expect(pane.getByText('45 sec')).toBeVisible();
 const detail=pane.locator('.cmd-brief');
 await expect(detail.locator('.cmd-about')).toHaveText(brief.about);
 await expect(detail.locator('.cmd-wait')).toContainText(brief.if_deferred);
 await expect(detail.getByText(brief.consequences[0])).toBeVisible();
 await expect(detail.getByText(brief.source)).toBeHidden();
 await detail.getByText('Original request and sources').click();
 await expect(detail.getByText(brief.source)).toBeVisible();
 await expect(detail.getByRole('link')).toHaveAttribute('href',brief.references[0].url);
 await expect(pane.locator('.cmd-options [aria-pressed=true]')).toHaveCount(0);
 await expect(pane.getByRole('heading',{name:brief.question})).toBeVisible();
 await expect(page.locator('#memory-pane')).toBeHidden();
 await pane.getByText(brief.options[0],{exact:true}).click();
 const input=pane.getByRole('textbox');
 await expect(input).toHaveValue(brief.options[0]);
 await page.screenshot({path:'/tmp/cc-command-desktop.png'});
 await page.keyboard.press('Escape');
 await page.locator('#show-memory').click();
 await page.locator('#show-command').click();
 await open();
 await expect(input).toHaveValue(brief.options[0]);
 await page.setViewportSize({width:393,height:852});
 await page.screenshot({path:'/tmp/cc-command-phone.png'});
 expect(await pane.evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
 await pane.getByText('More',{exact:true}).click();
 await pane.getByText('Tomorrow',{exact:true}).click();
 await expect(pane.locator('dialog.cmd-panel')).toBeHidden();
 await pane.getByText('Later',{exact:true}).click();
 await pane.locator('.cmd-cards button').first().click();
 await pane.getByText('Reopen now').click();
 await input.fill('Keep A with the extra hold');
 await pane.getByText('Record answer',{exact:true}).click();
 await expect(pane.locator('dialog.cmd-panel')).toBeHidden();
 await pane.getByText('In progress',{exact:true}).click();
 await pane.locator('.cmd-cards button').first().click();
 await expect(pane.getByText('Keep A with the extra hold')).toBeVisible();
 const [d]=cli('list');expect(d.status).toBe('answered');
 expect(d.revision).toBe(4);
 expect(mutations.filter(p=>p.includes('/decisions'))).toHaveLength(3);
 expect(mutations.some(p=>/outbox|message|approval/.test(p))).toBe(false);
 save({id,actor:'coordinator.claude',revision:4,action:'apply',evidence:'Updated cut verified'});
 await page.reload();await pane.locator('.cmd-tabs').getByText('Decisions').click();await pane.getByText('Done',{exact:true}).click();await pane.locator('.cmd-cards button').first().click();
 await expect(pane.getByText('Updated cut verified')).toBeVisible();
 expect(cli('history',id)).toHaveLength(5);
 await expect(pane.getByRole('textbox')).toHaveCount(0);
});
for(const action of ['apply','supersede']){
 test('Command clears the matching follow-up notice on automatic '+action+' refresh',async({page})=>{
  const id=randomUUID();
  const brief={kind:'decision',about:'The example project needs a release for new users.',if_deferred:'The release waits.',consequences:['Prepare the release.','Keep the current version.'],question:'Prepare this release?',context:'Ready to review',source:'Example',options:['Yes','No'],recommendation:'Yes'};
  save({id,topic:'notice.'+action,revision:0,action:'create',brief});
  await page.clock.install();
  await page.goto(base+'/#/command');
  const pane=page.locator('#command-pane'),notice=pane.locator(':scope > .cmd-status');
  await pane.getByRole('button',{name:'Toggle decisions'}).click();
  await pane.locator('.cmd-cards button').filter({hasText:brief.question}).click();
  await pane.locator('.cmd-options').getByText('Yes',{exact:true}).click();
  await pane.getByText('Record answer',{exact:true}).click();
  await expect(notice).toContainText('Answer recorded');
  const poll=async()=>{
   const updated=page.waitForResponse(r=>r.url()===base+'/api/v1/decisions'&&r.request().method()==='GET');
   await page.clock.fastForward(12000);
   await updated;
  };
  await poll();
  await expect(notice).toContainText('Answer recorded');
  save({id,revision:2,action,evidence:'Release reviewed'});
  await poll();
  await expect(notice).toBeEmpty();
 });
}

test('confirmed answers advance in inbox order, wrap to saved drafts and close only at the end',async({page})=>{
 for(const name of ['alpha','beta','gamma']){
  save({id:randomUUID(),topic:'advance.'+name,revision:0,action:'create',brief:{kind:'decision',about:'The example project needs a release for new users.',if_deferred:'The release waits.',consequences:['Prepare the release.','Keep the current version.'],question:'Choose '+name+'?',context:'Ready to review',source:'Example',options:['Yes','No'],recommendation:'Yes'}});
 }
 await page.goto(base+'/#/command');
 const panel=page.locator('dialog.cmd-panel'),cards=panel.locator('.cmd-cards button');
 const input=panel.getByRole('textbox'),record=panel.getByText('Record answer',{exact:true});
 await page.getByRole('button',{name:'Toggle decisions'}).click();
 await expect(cards).toHaveCount(3);
 const questions=await cards.locator('span').allTextContents();
 await cards.first().click();
 await input.fill('Draft for first');
 await panel.getByText('All decisions',{exact:true}).click();
 await cards.nth(1).click();
 await input.fill('Second answer');
 await page.route('**/api/v1/decisions',r=>r.request().method()==='POST'?r.fulfill({status:400}):r.continue(),{times:1});
 await record.click();
 await expect(panel.getByText(/Check your answer/)).toBeVisible();
 await expect(input).toHaveValue('Second answer');
 await expect(panel.getByRole('heading')).toHaveText(questions[1]);
 await panel.evaluate(d=>d.addEventListener('close',()=>d.setAttribute('data-closed','yes')));
 await record.click();
 await expect(panel.getByRole('heading')).toHaveText(questions[2]);
 await expect(panel.getByRole('heading')).toBeFocused();
 await expect(input).toHaveValue('');
 await expect(record).toBeDisabled();
 await page.setViewportSize({width:393,height:852});
 await panel.getByText('Write your own answer').click();
 await input.fill('Third answer');
 await record.click();
 await expect(panel.getByRole('heading')).toHaveText(questions[0]);
 await expect(input).toHaveValue('Draft for first');
 await expect(panel).not.toHaveAttribute('data-closed','yes');
 await record.click();
 await expect(panel).toBeHidden();
 await expect(page.locator('.cmd-caught')).toBeVisible();
});

test('a revised proposal cannot silently consume a stale draft',async({page})=>{
 const id=randomUUID();
 const brief={kind:'decision',about:'The example project needs a release for new users.',if_deferred:'The release waits.',consequences:['Prepare the release.','Keep the current version.'],question:'Which version?',context:'Two versions',source:'Example',options:['A','B'],recommendation:'A'};
 save({id,topic:'version',revision:0,action:'create',brief});
 await page.goto(base+'/#/command');
 const pane=page.locator('#command-pane');
 await pane.getByRole('button',{name:'Toggle decisions'}).click();
 await pane.locator('.cmd-cards button').filter({hasText:brief.question}).click();
 await pane.getByRole('textbox').fill('Go with B');
 save({id,revision:1,action:'revise',brief:{...brief,question:'Pick a fallback?'}});
 await pane.getByText('Record answer').click();
 await expect(pane.getByRole('heading',{name:'Pick a fallback?'})).toBeVisible();
 await expect(pane.getByRole('textbox')).toHaveValue('');
 await expect(pane.getByText('Go with B',{exact:true})).toBeVisible();
 await pane.getByText('Use draft for revised question').click();
 await expect(pane.getByRole('textbox')).toHaveValue('Go with B');
 expect(cli('history',id)).toHaveLength(2);
});

test('Command hosts native and ACP chats, keeps worker drafts and refuses replacement targets',async({page})=>{
 await page.route('**/schedules/watch/runs?launch_id=run',route=>route.fulfill({json:[{launch_id:'run',final_reply:{cursor:'reply',text:'Saved <script>report</script>'}}]}));
 const at=Date.now()/1000,errors:string[]=[];
 page.on('pageerror',e=>errors.push(e.message));
 const id=randomUUID();
 const brief={kind:'decision',about:'The example project needs a release for new users.',if_deferred:'The release waits.',consequences:['Prepare the release.','Keep the current version.'],question:'Which release should we prepare?',context:'The new release includes performance improvements.',source:'CC-101 · release checklist',options:['Stable','Preview'],recommendation:'Start with a preview to validate the upgrade.'};
 save({id,topic:'release',revision:0,action:'create',brief});
 const item=(name:string,n:number)=>({id:'item'+n,session:'$0',session_name:'work',window:'@'+n,window_name:name,pane:'%'+n,project:'/fixture',agent:'pi',prompt:'Live agent',context:'',status:'live',attention:{instance:'process-'+n},activity:{state:'ready',source:'pi_bridge',observed_at:at}});
 const worker=item('Worker',1),pi=item('CC-coordinator.pi',2);
 const claude={...item('CC-coordinator.claude',3),agent:'claude',acp:{broker:'broker',instance:'broker-instance'}};
 worker.activity.state='working';
 let items=[worker,pi,claude,...['Design','CC-178','Audio'].map((name,i)=>{
  const agent=item(name,i+4);agent.activity.state=i?'working':'approval';return agent;
 })];
 await page.route('**/api/v1/queue',r=>r.fulfill({json:{checked_at:at,hosts:[{id:'fixture',name:'Machine',connection_revision:'rev',items}]}}));
 await page.route('**/agents/conversation?*',r=>{
  const n=new URL(r.request().url()).searchParams.get('pane')?.slice(1);
  return r.fulfill({json:{instance:items.find(item=>item.pane==='%'+n)?.attention.instance,provider:'pi',project:'/fixture',context:'',conversations:[],messages:[{id:'message'+n,role:'assistant',text:n==='2'?'I reviewed the release checklist.':'Worker conversation',timestamp:'2026-12-14T12:00:00Z'}],association:'none',send_available:true,message_token:'token-'+n,attention:false}});
 });
 await page.route('**/acp/broker?*',r=>r.fulfill({json:{state:'ready',instance:'broker-instance',messages:[...Array.from({length:45},(_,i)=>({id:'a'+i,role:'assistant',text:'Claude report '+i})),
 {id:'human',role:'user',text:'Command Center wake test'},
 {id:'from',role:'user',text:'Review that file',origin:{sender:{name:'CC-coordinator.pi',host:'local',instance:'abcd'}}},
 {id:'batch',role:'user',text:'Command Center wake test',origin:{wake:{acknowledged:true,events:[{kind:'worker.reply',worker:'CC-73',schedule_id:'watch',scheduled_launch:'run',reply_cursor:'reply'},{kind:'approval.requested',worker:'CC-139'},{kind:'decision.answered',decision:'release.cut'}]}}}],tools:[],receipts:[],permissions:[],activity:claude.activity,read_state:claude.attention}}));
 // Keep the stream pending. EOF correctly disconnects the selected coordinator.
 await page.route('**/acp/broker/events?*',()=>{});
 const sends:{token:string;text:string}[]=[];
 await page.route('**/hosts/fixture/agents/message',r=>{
  sends.push(r.request().postDataJSON());
  return r.fulfill({json:{}});
 });
 await page.goto(base+'/#/queue');
 await page.locator('.queue-card').filter({hasText:'Worker'}).click();
 const composer=page.locator('.agent-composer textarea');
 await composer.fill('Private worker draft');
 await page.locator('#show-command').click();
 const pane=page.locator('#command-pane'),select=pane.getByLabel('Coordinator',{exact:true});
 await expect(pane.locator('.agent-composer')).toBeVisible();
 await expect(pane.locator('.agent-history')).toContainText('I reviewed');
 await expect(composer).toHaveValue('');
 await expect(pane.locator('.cmd-butterfly')).toHaveCount(5);
 await expect(pane.locator('.cmd-butterfly[data-waiting=true]')).toHaveCount(1);
 await expect(pane.locator('canvas')).toBeVisible();
 await page.screenshot({path:'/tmp/cc222-orbit.png'});
 const refresh=pane.locator('.cmd-bar').getByText('Refresh',{exact:true});
 const incoming=(topic:string)=>save({id:randomUUID(),topic,revision:0,action:'create',brief:{...brief,question:topic}});
 incoming('incoming');
 await pane.getByLabel('More Command controls').click();await refresh.click();
 await expect(pane.locator('.cmd-brief h2')).toHaveText('incoming');
 await expect(pane.locator('.cmd-brief')).toBeVisible();
 await page.keyboard.press('Escape');
 await composer.fill('Draft in progress');
 incoming('deferred');
 await pane.getByLabel('More Command controls').click();await refresh.click();
 await expect(pane.locator('.cmd-cards')).toContainText('deferred');
 await expect(pane.locator('.cmd-panel')).toBeHidden();
 await expect(composer).toHaveValue('Draft in progress');
 await composer.fill('');
 await pane.getByLabel('More Command controls').click();await pane.getByRole('button',{name:'Full chat history',exact:true}).click();
 await expect(pane.locator('canvas')).toBeHidden();
 await pane.getByLabel('More Command controls').click();await pane.getByRole('button',{name:'Show Gordon',exact:true}).click();
 await pane.getByRole('button',{name:'Toggle decisions'}).click();
 await pane.locator('.cmd-cards button').filter({hasText:brief.question}).click();
 await expect(pane.getByText(brief.recommendation)).toBeVisible();
 await page.screenshot({path:'/tmp/cc219-desktop.png'});
 await pane.getByText('Discuss',{exact:true}).click();
 await expect(composer).toHaveValue(new RegExp(id));
 await select.selectOption({label:'CC-coordinator.claude · Machine'});
 await expect(pane.locator('.agent-history')).toContainText('Claude report');
 await expect(pane.locator('canvas')).toBeVisible();
 await expect(composer).toHaveValue('');
 const scrollback=pane.locator('.agent-history');
 await expect(scrollback.locator('.agent-message.assistant').first()).toHaveCSS('border-left-width','0px');
 await scrollback.evaluate(el=>el.scrollTop=100);
 await expect(scrollback).toHaveClass(/chat-scrolling/);
 await expect(scrollback).not.toHaveClass(/chat-scrolling/);
 for(const [width,height,min,max] of [[1440,900,180,255],[3840,2160,565,680],[2560,1440,350,450],[393,852,340,700]]){
  await page.setViewportSize({width,height});
  const wake=scrollback.locator('[data-message-id=batch]');
  await expect(wake.locator(':scope > details > summary')).toContainText('3 events · CC-73 replied, CC-139 needs approval, release.cut answered · Acknowledged');
  await expect(scrollback.locator('.agent-message.user[data-message-id=human]')).toHaveCount(1);
  await expect(scrollback.locator('[data-message-id=from] summary')).toContainText('CC-coordinator.pi');
  await expect(wake.locator('details>div')).toBeHidden();
  await wake.locator(':scope > details > summary').click();await expect(wake.locator('details>div')).toHaveText('Command Center wake test');
  const report=wake.locator('.schedule-report');
  await report.locator('summary').click();
  await expect(report.locator('pre')).toHaveText('Saved <script>report</script>');
  await report.locator('summary').click();
  await wake.locator(':scope > details > summary').click();
  expect(await wake.evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
  const visible=await scrollback.evaluate(el=>el.clientHeight);
  expect(visible).toBeGreaterThanOrEqual(min);
  expect(visible).toBeLessThanOrEqual(max);
  await expect(composer).toBeInViewport();
  await expect(pane.locator('canvas')).toBeInViewport();
 }
 await page.setViewportSize({width:1440,height:900});
 await select.selectOption({label:'CC-coordinator.pi · Machine'});
 await expect(composer).toHaveValue(new RegExp(id));
 const workerSwarm=pane.getByRole('button',{name:'Worker · Machine · Working'});
 await expect(workerSwarm.locator('svg')).toHaveCount(3); // Unknown context plus two for work.
 await workerSwarm.focus();
 await expect(pane.locator('.cmd-hover')).toContainText('Machine · pi · working');
 await workerSwarm.press('Enter');
 const preview=page.getByRole('dialog',{name:'Agent preview'});
 await expect(preview).toContainText('No verified live conversation');
 await expect(preview.getByRole('textbox')).toHaveCount(0);
 await preview.getByText('Open agent').click();
 await expect(page.locator('#queue-pane .queue-card.selected')).toContainText('Worker');
 await expect(composer).toHaveValue('Private worker draft');
 await expect(page.locator('#queue-pane .cmd-orbit')).toHaveCount(0);
 await page.locator('#show-command').click();
 await expect(composer).toHaveValue(new RegExp(id));
 await page.setViewportSize({width:393,height:852});
 await expect(page.locator('.cmd-tabs')).toBeVisible();
 await expect(composer).toBeInViewport();
 const box=await composer.boundingBox();
 expect(box!.y+box!.height).toBeGreaterThan(735);
 await page.screenshot({path:'/tmp/cc219-phone.png'});
 await pane.locator('.cmd-tabs').getByText('Decisions').click();
 await pane.locator('.cmd-cards button').filter({hasText:brief.question}).click();
 await expect(pane.getByText(brief.recommendation)).toBeVisible();
 await pane.getByText('Discuss',{exact:true}).click();
 await expect(pane.getByRole('status').filter({hasText:'current chat draft'})).toBeVisible();
 await expect(composer).toHaveValue(new RegExp(id));
 expect(sends).toHaveLength(0);
 await composer.press('Enter');
 await expect.poll(()=>sends.length).toBe(1);
 expect(sends[0].token).toBe('token-2');
 expect(sends[0].text).toContain(id);
 await page.reload();
 await expect(pane.locator('.agent-history')).toContainText('I reviewed');
 items=[worker,{...pi,attention:{instance:'replacement'}},claude];
 await page.reload();
 await expect(select).toContainText('Coordinator unavailable');
 await expect(composer).toBeHidden();
 // A sole coordinator discovered after a stale preference needs no picker interaction.
 await page.setViewportSize({width:1440,height:900});
 items=[worker,{...pi,attention:{instance:'discovered'}}];
 await pane.getByLabel('More Command controls').click();await refresh.click();
 await expect(select).toHaveValue(/discovered/);
 await expect(composer).toBeEnabled();
 await composer.fill('Keep on original process');
 items=[worker,{...pi,attention:{instance:'replacement'}}];
 await pane.getByLabel('More Command controls').click();await refresh.click();
 await expect(select).toHaveValue(/replacement/);
 await expect(composer).toHaveValue('');
 await expect(composer).toBeEnabled();
 items=[worker,claude];
 await pane.getByLabel('More Command controls').click();await refresh.click();
 await expect(pane.locator('.agent-history')).toContainText('Claude report');
 await expect(composer).toHaveValue('');
 items=[worker,pi,claude];
 await page.reload();
 await expect(select).toHaveValue(/broker-instance/);
 expect(sends).toHaveLength(1);
 expect(errors).toEqual([]);
});

test('Gordon keeps butterflies through idle and partial scans, sizes by context and spreads across 4K',async({page})=>{
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.setViewportSize({width:3840,height:2160});
 const agent=(name:string,i:number)=>({id:'id'+i,session:'$0',session_name:'work',window:'@'+i,window_name:name,pane:'%'+i,
  project:'/fixture',agent:'pi',prompt:'Live agent',context:'',status:'live',attention:{instance:'instance'+i},
  runtime_seconds:i?86400:0,token_metrics:{context:{used:i*10,window:100}},
  activity:{state:i===0?'working':i===4?'approval':'ready',source:'pi_bridge',observed_at:Date.now()/1000}});
 const workers=['Atlas','Lyra','Musicamp','Beacon','Nova','CC-178','Audio','Design','Orion','Demo','Vega'].map(agent);
 const host={id:'fixture',name:'Machine',connection_revision:'rev',limited:false,items:workers};
 await page.route('**/api/v1/queue',r=>r.fulfill({json:{checked_at:Date.now()/1000,hosts:[host]}}));
 await page.goto(base+'/#/command');
 const pane=page.locator('#command-pane'),all=pane.locator('.cmd-butterfly');
 await expect(all).toHaveCount(11);
 const atlas=pane.locator('[data-name=Atlas]'),vega=pane.locator('[data-name=Vega]');
 // Atlas is working at 0%. The remaining fixtures increase in 10% steps.
 await expect.poll(()=>all.evaluateAll(bs=>bs.map(b=>b.querySelectorAll('svg').length))).toEqual([3,1,2,2,3,3,4,4,5,5,5]);
 const core=pane.locator('[data-name=Nova] .swarm-core');
 await expect(core).toBeVisible();
 const styles=()=>core.evaluate(c=>c.style.transform);
 const still=await styles();
 await page.waitForTimeout(150);
 expect(await styles()).toBe(still);
 expect(await vega.locator('svg').evaluateAll(nodes=>new Set(nodes.map(n=>n.style.color)).size)).toBe(2);
 await expect(pane.locator('[data-hue=orange]')).toHaveCount(5);
 await expect(pane.locator('[data-hue=blue]')).toHaveCount(6);
 const offset=()=>atlas.evaluate(b=>Math.abs(b.getBoundingClientRect().x+21-innerWidth/2));
 const young=await offset();
 const refresh=pane.locator('.cmd-bar').getByText('Refresh',{exact:true});
 workers[0].activity.state='ready';workers[0].runtime_seconds=86400;
 workers[0].token_metrics.context.used=75;
 await pane.getByLabel('More Command controls').click();await refresh.click();
 await expect(atlas).toHaveAttribute('data-state','ready');
 await expect(atlas.locator('svg')).toHaveCount(4);
 expect(await offset()).toBeGreaterThan(young+400);
 expect(await offset()).toBeGreaterThan(1000);
 const center=await offset();
 workers[0].token_metrics.context.used=80;
 workers[0].activity.state='working';
 await pane.getByLabel('More Command controls').click();await refresh.click();
 await expect(atlas.locator('svg')).toHaveCount(7);
 expect(await offset()).toBeCloseTo(center);
 await page.screenshot({path:'/tmp/cc228-wide.png'});
 const centers=()=>all.evaluateAll(bs=>bs.map(b=>{
  const m=new DOMMatrix(getComputedStyle(b).transform);
  return {x:m.e,y:m.f};
 }));
 const start=await centers();
 await page.emulateMedia({reducedMotion:'no-preference'});
 await expect.poll(styles).not.toBe(still);
 // Signed swept areas distinguish clockwise and counterclockwise motion.
 await expect.poll(async()=>{
  const areas=(await centers()).map(({x,y},i)=>start[i].x*y-start[i].y*x);
  return Math.min(...areas)<-1&&Math.max(...areas)>1;
 }).toBe(true);
 await pane.getByLabel('More Command controls').click();await pane.locator('.cmd-bar').getByText('Pause animation',{exact:true}).click();
 const paused=await centers();
 workers[3].activity.state='working';
 await pane.getByLabel('More Command controls').click();await refresh.click();
 await expect(all.nth(3)).toHaveAttribute('data-state','working');
 expect(await centers()).toEqual(paused);
 await pane.getByLabel('More Command controls').click();await pane.locator('.cmd-bar').getByText('Resume animation',{exact:true}).click();
 host.limited=true;host.items=workers.slice(1);
 await pane.getByLabel('More Command controls').click();await refresh.click();
 await expect(atlas).toBeDisabled();
 await expect(atlas.locator('svg')).toHaveCount(5);
 const pose=()=>atlas.evaluate(el=>[el.style.transform,el.innerHTML]);
 const frozen=await pose();
 const pulse=await styles();
 await expect.poll(styles).not.toBe(pulse);
 expect(await pose()).toEqual(frozen);
 await expect(all).toHaveCount(11);
 host.limited=false;
 await pane.getByLabel('More Command controls').click();await refresh.click();
 await expect(atlas).toHaveCount(0);
 await expect(all).toHaveCount(10);
 await page.setViewportSize({width:393,height:852});
 await expect(vega).toBeInViewport();
 await page.screenshot({path:'/tmp/cc228-phone.png'});
});

test('only a shared CC ticket synchronizes paths while each swarm keeps its own target',async({page})=>{
 // Repeatable tilt so the shared pair starts on opposite sides of the eye.
 await page.addInitScript(()=>{Math.random=()=>.5});
 const items=[41,41,42].map((ticket_number,i)=>({
  ticket_number,id:'agent'+i,session:'$0',session_name:'work',window:'@'+i,window_name:'CC-41 helper '+i,pane:'%'+i,
  project:'/same',agent:'pi',prompt:'Live agent',context:'',status:'live',attention:{instance:'agent'+i},
  runtime_seconds:i*86400,activity:{state:'ready',source:'pi_bridge',observed_at:Date.now()/1000}
 }));
 await page.route('**/api/v1/queue',r=>r.fulfill({json:{checked_at:Date.now()/1000,hosts:[{id:'fixture',name:'Machine',connection_revision:'rev',items}]}}));
 await page.goto(base+'/#/command');
 const pair=page.locator('.cmd-butterfly[title*="Shared orbit CC-41"]');
 await expect(pair).toHaveCount(2);
 const positions=()=>pair.evaluateAll(bs=>bs.map(b=>{
  const m=new DOMMatrix(getComputedStyle(b).transform);
  return [m.e,m.f];
 }));
 const depths=await pair.evaluateAll(bs=>bs.map(b=>{
  const cluster=getComputedStyle(b.querySelector('.swarm-cluster')!);
  return {order:Number(getComputedStyle(b).zIndex),scale:new DOMMatrix(cluster.transform).a,
   brightness:parseFloat(cluster.filter.slice('brightness('.length))};
 }));
 const [far,near]=depths.sort((a,b)=>a.order-b.order);
 const eyeOrder=await page.locator('.cmd-field canvas').evaluate(c=>Number(getComputedStyle(c).zIndex));
 expect(near.order).toBeGreaterThan(eyeOrder);
 expect(far.order).toBeLessThan(eyeOrder);
 expect(near.scale).toBeGreaterThan(far.scale);
 expect(near.brightness).toBeGreaterThan(far.brightness);
 const first=await positions();
 await expect.poll(positions).not.toEqual(first);
 for(const [a,b] of [first,await positions()]){
  expect(a[0]+b[0]).toBeCloseTo(0,1);
  expect(a[1]+b[1]).toBeCloseTo(0,1);
 }
 items[1].ticket_number=43;
 await page.getByLabel('More Command controls').click();await page.locator('.cmd-bar').getByText('Refresh',{exact:true}).click();
 await expect(pair).toHaveCount(0);
 await expect(page.locator('.cmd-butterfly')).toHaveCount(3);
});

test('Gordon streams only new signals between the selected coordinator and exact worker',async({page})=>{
 const owner='a'.repeat(64),instance='b'.repeat(64);
 const agent=(name:string,id:string,n:number)=>({id,session:'$0',window:'@'+n,window_name:name,pane:'%'+n,agent:'pi',status:'live',project:'/fixture',attention:{instance:id},activity:{state:'ready',source:'pi_bridge'}});
 const host={id:'local',name:'Machine',connection_revision:'rev',items:[agent('CC-coordinator.pi',owner,1),agent('Worker',instance,2)]};
 await page.route('**/api/v1/queue',r=>r.fulfill({json:{hosts:[host]}}));
 await page.route('**/agents/conversation?*',r=>r.fulfill({json:{instance:owner,provider:'pi',conversations:[],messages:[],association:'none'}}));
 const emit=(phases:string[],sender=owner,worker=instance)=>execFileSync('python3',['-c',`
import sqlite3,sys,json,uuid
with sqlite3.connect(sys.argv[1]) as c:
    key=str(uuid.uuid4())
    for phase in sys.argv[4:]:
        c.execute("insert into command_events(transport,host,instance,message,phase,sender) values ('native','local',?,?,?,?)",(sys.argv[3],key,phase,json.dumps(dict(host='local',instance=sys.argv[2]))))
`,join(dir,'config.board.sqlite3'),sender,worker,...phases]);
 emit(['send']);
 const connect=async()=>{
  const opened=page.waitForResponse(r=>r.url().endsWith('/command/events')&&r.status()===200);
  await page.goto(base+'/#/command');await opened;
  await expect(page.locator('.cmd-butterfly')).toHaveCount(1);
 };
 await connect();
 const layer=page.locator('.cmd-signals');
 emit(['send'],'c'.repeat(64));emit(['send'],owner,'old');
 await page.waitForTimeout(890);
 await expect(layer.locator('g')).toHaveCount(0);
 emit(['send','received','reply']);
 for(const phase of ['send','received','reply']){
  const g=layer.locator('g[data-phase='+phase+']');
  await expect(g).toHaveCount(1);
  await expect(g.locator('circle')).toBeVisible();
  if(phase==='send')await page.screenshot({path:'/tmp/cc232-send.png'});
 }
 emit(['send','failed']);
 await expect(layer.locator('[data-failed=true]')).toHaveCount(1);
 await page.reload();
 await expect(page.locator('.cmd-butterfly')).toHaveCount(1);
 await page.waitForTimeout(900);
 await expect(layer.locator('g')).toHaveCount(0);
});

test('Command wake controls require selection, show pending review and keep pause independent of motion',async({page})=>{
 const coord={key:'a'.repeat(64),host:'fixture',name:'CC-coordinator.claude',pane:'%1',instance:'aa11',conversation:'chat',coordinator:true,transport:'acp',supported:true};
 const worker={...coord,key:'b'.repeat(64),name:'Demo worker',pane:'%2',instance:'bb22',coordinator:false};
 const policy={owner:null as typeof coord|null,paused:false,reason:'',revision:0,workers:[] as {worker:typeof worker}[]};
 const sent:unknown[]=[];
 await page.route('**/api/v1/command/wakes/targets',r=>r.fulfill({json:[coord,worker]}));
 await page.route('**/api/v1/command/wakes',r=>{
  if(r.request().method()==='POST'){
   const body=r.request().postDataJSON();sent.push(body);
   if(body.action==='configure'){policy.owner=coord;policy.workers=[{worker}]}
   policy.paused=body.action==='pause';policy.revision++;
  }
  const pending=policy.owner?[{seq:1,kind:'worker.completed',at:1234567890,details:{worker,summary:'<script>cut ready</script>'}}]:[];
  return r.fulfill({json:{policy,pending,count:pending.length,last_wake:policy.owner?1234567890:null,history:[]}});
 });
 await page.goto(base+'/#/command');
 const assertToolbar=async()=>{
  await expect(page.locator("html")).not.toHaveClass(/compact-client/);
  const sizes=await page.locator('.cmd-bar button:visible').evaluateAll(buttons=>buttons.slice(0,4).map(b=>{
   const style=getComputedStyle(b);
   return [b.getBoundingClientRect().height,style.padding,style.fontSize];
  }));
  expect(sizes).toHaveLength(4);
  expect(sizes[0][0]).toBe(36);
  expect(sizes[3]).toEqual(sizes[0]);
  expect(await page.locator('.cmd-bar select').evaluate(s=>s.clientWidth)).toBeGreaterThanOrEqual(118);
  expect(await page.locator('.cmd-bar').evaluate(bar=>bar.scrollWidth<=bar.clientWidth)).toBe(true);
 };
 const wakeButton=page.getByRole('button',{name:/Wakes · Off · 0 pending/});
 await expect(wakeButton).toBeVisible();
 await assertToolbar();
 await wakeButton.click();
 const modal=page.getByRole('dialog',{name:'Coordinator wakes'});
 await expect(modal.getByText('Enable wakes')).toBeDisabled();
 await modal.getByLabel('Designated coordinator').selectOption(coord.key);
 await modal.getByRole('checkbox',{name:/Demo worker/}).check();
 await modal.getByText('Enable wakes').click();
 await expect(modal.getByText('<script>cut ready</script>')).toBeVisible();
 await expect(modal.getByText('Update and enable')).toBeDisabled();
 await page.setViewportSize({width:360,height:800});
 await modal.getByText('Pause wakes').click();
 await expect(modal.getByText('Resume wakes')).toBeVisible();
 expect(await modal.evaluate(d=>d.scrollWidth<=d.clientWidth)).toBe(true);
 await page.screenshot({path:'/tmp/cc233-wakes-phone.png'});
 await modal.getByText('Close',{exact:true}).click();
 await page.getByRole('button',{name:'Command options'}).click();
 await expect(page.locator('.cmd-wake-toggle')).toHaveText('Wakes paused · 1');
 await expect(page.locator('.cmd-wake-toggle')).toHaveAccessibleName('Wakes · Paused · 1 pending');
 await expect(page.locator('.cmd-wake-toggle')).toHaveAttribute('title',/Paused · 1 selected .*Last wake/);
 await expect(page.locator('.cmd-bar')).not.toContainText('Last wake');
 await expect(page.locator('.cmd-wake-toggle')).toBeInViewport();
 await page.setViewportSize({width:1920,height:2160});
 await expect(page.locator('.cmd-bar')).not.toContainText('Last wake');
 await assertToolbar();
 await page.goto(base+'/#/settings');
 await page.getByRole('button',{name:'Coordinator',exact:true}).click();
 const settings=page.locator('.coordinator-settings');
 await expect(settings.getByLabel('Designated coordinator')).toHaveValue(coord.key);
 await expect(settings.getByRole('checkbox',{name:/Demo worker/})).toBeChecked();
 await expect(settings.getByText(/1 pending · Last wake/)).toBeVisible();
 await expect(settings.getByText('Wake history')).toBeVisible();
 await expect(settings.getByText('<script>cut ready</script>')).toBeVisible();
 await expect(settings.getByText('Update and enable')).toBeDisabled();
 await expect(settings.getByRole('button',{name:'Resume wakes'})).toBeVisible();
 expect(await settings.evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
 await settings.getByText('Resume wakes').click();
 await expect(settings.getByText('Pause wakes')).toBeVisible();
 await page.getByRole('button',{name:'Machines',exact:true}).click();
 await expect(settings).toBeHidden();
 expect(sent).toEqual([{action:'configure',owner:coord.key,workers:[worker.key],revision:0},{action:'pause',revision:1},{action:'resume',revision:2}]);
});

test('a human answer enters only the opted-in wake inbox and stays pending while paused',async({request})=>{
 const url=base+'/api/v1/command/wakes';
 const get=async()=>await (await request.get(url)).json();
 const post=(data:object)=>request.post(url,{headers:{Origin:base},data});
 expect((await get()).policy.owner).toBeNull();
 expect((await post({action:'configure',revision:0,owner:'stale',workers:[]})).status()).toBe(409);
 const policy={revision:1,owner:{key:'fixture',host:'local',instance:'fixture',pane:'%1',name:'CC-coordinator',conversation:'fixture'},paused:true,reason:'',workers:[]};
 execFileSync('python3',['-c',`import sqlite3,sys
with sqlite3.connect(sys.argv[1]) as db: db.execute('insert into wake_policy values(1,?)',[sys.argv[2]])`,join(dir,'config.board.sqlite3'),JSON.stringify(policy)]);
 const id=randomUUID();
 save({id,topic:'wake.test',revision:0,action:'create',brief:{kind:'review',about:'The example project needs a release for new users.',if_deferred:'The release waits.',consequences:['Prepare the release.','Keep the current version.'],question:'Ready?',context:'Fixture',source:'Demo',options:['Yes','No'],recommendation:'Yes'}});
 const answer={actor:'human',action:'answer',id,revision:1,answer:'Yes'};
 const send=()=>request.post(base+'/api/v1/decisions',{headers:{Origin:base},data:answer});
 expect((await send()).status()).toBe(200);
 expect((await send()).status()).toBe(409);
 const s=await get();
 expect(s.pending).toHaveLength(1);
 expect(s.pending[0]).toMatchObject({kind:'decision.answered',details:{decision:id,revision:2},batch:null});
 expect(s.last_wake).toBeNull();
 expect((await post({revision:1,action:'resume'})).status()).toBe(409);
 expect((await post({revision:1,action:'dismiss',events:[s.pending[0].seq]})).ok()).toBeTruthy();
 expect((await get()).count).toBe(0);
 expect((await post({revision:2,action:'disable'})).ok()).toBeTruthy();
});

test('thin briefs fail before publication and on direct writes, including revise',async({request})=>{
 const id=randomUUID(),topic='context.validation';
 const brief={kind:'decision',question:'Update the shared copy?',context:'Two edits conflict.',options:['Update'],source:'Example',recommendation:'Wait for review.'};
 const create={id,topic,revision:0,action:'create',brief};
 expect(()=>save(create)).toThrow(/brief.about/);
 const write=(body:object)=>request.post(base+'/api/v1/decisions',{headers:{Origin:base},data:{actor:'test',...body}});
 expect((await write(create)).status()).toBe(400);
 const full={...brief,about:'The installer needs a fix for offline users.',if_deferred:'Offline installations remain blocked.',consequences:['Replace the shared copy after checking for new edits.']};
 expect((await write({...create,brief:full})).ok()).toBe(true);
 expect((await write({id,revision:1,action:'revise',brief:{...full,consequences:[]}})).status()).toBe(400);
 expect(cli('history',id)).toHaveLength(1);
});

test('Settings lets a human designate a supported live coordinator and review audit events',async({page})=>{
 const owner={key:'c'.repeat(64),name:'CC-coordinator.pi',host:'local',pane:'%99',instance:'test-1',conversation:'abc',transport:'native',coordinator:true,supported:true};
 const old={...owner,key:'d'.repeat(64),name:'CC-coordinator.claude',supported:false,transport:'acp'};
 const worker={...owner,key:'e'.repeat(64),name:'Worker',coordinator:false,instance:'test-2'};
 const writes:unknown[]=[];
 await page.route('**/api/v1/command/wakes/targets',r=>r.fulfill({json:[owner,old,worker]}));
 await page.route('**/api/v1/command/wakes',r=>{
  if(r.request().method()==='POST')writes.push(r.request().postDataJSON());
  const active=writes.length>0;
  return r.fulfill({json:{policy:{revision:writes.length,owner:active?owner:null,workers:active?[{worker}]:[],paused:false},count:0,pending:[],last_wake:null,history:active?[{id:'sample',status:'enabled',target:owner,at:1234567890,count:0}]:[]}});
 });
 await page.goto(base+'/#/settings');
 await page.getByRole('button',{name:'Coordinator',exact:true}).click();
 const section=page.locator('.coordinator-settings');
 await expect(section.getByText(/needs an updated broker/)).toBeVisible();
 await expect(section.locator('option[value="'+old.key+'"]')).toHaveJSProperty('disabled',true);
 await section.getByLabel('Designated coordinator').selectOption(owner.key);
 await section.getByRole('checkbox',{name:/Worker/}).check();
 expect(writes).toEqual([]);
 await section.getByRole('button',{name:'Enable wakes'}).click();
 await expect(section.locator('article')).toContainText('enabled');
 expect(writes).toEqual([{action:'configure',owner:owner.key,workers:[worker.key],revision:0}]);
});

test('Watch all agents covers new workers, preserves manual drafts and labels watched cards and swarms',async({page})=>{
 const owner={key:'a'.repeat(64),name:'CC-coordinator',host:'local',pane:'%99',instance:'coordinator',conversation:'abc',transport:'native',coordinator:true,supported:true};
 const worker={...owner,key:'b'.repeat(64),name:'Studio',coordinator:false,instance:'studio',pane:'%1'};
 const other={...worker,key:'c'.repeat(64),instance:'other',name:'Other',pane:'%2'};
 const policy={owner,revision:3,paused:false,workers:[{worker}],watch_all:false};
 const targets=[owner,worker,other],writes:unknown[]=[];
 await page.route('**/api/v1/command/wakes/targets',r=>r.fulfill({json:targets}));
 await page.route('**/api/v1/command/wakes',r=>{
  if(r.request().method()==='POST'){
   const body=r.request().postDataJSON();writes.push(body);if(body.action==='set_muted')item.wake_watch=body.muted?'muted':'watched';
   else policy.watch_all=body.watch_all;
   item.wake_control.revision=++policy.revision;
  }
  return r.fulfill({json:{policy,pending:[],count:0,last_wake:null,history:[]}});
 });
 const item={id:'worker',session:'$1',session_name:'work',window:'@1',window_name:'Studio',pane:'%1',project:'/fixture',agent:'pi',prompt:'Live agent',context:'',status:'live',attention:{instance:'studio'},wake_watch:'watched',wake_control:{worker:worker.key,revision:3},activity:{state:'ready',source:'pi_bridge',observed_at:Date.now()/1000}};
 await page.route('**/api/v1/queue',r=>r.fulfill({json:{checked_at:Date.now()/1000,hosts:[{id:'local',name:'Machine',connection_revision:'rev',items:[item]}]}}));
 await page.goto(base+'/#/settings');
 await page.locator('#settings-coordinator-tab').click();
 const settings=page.locator('.coordinator-settings'),all=settings.getByLabel('Watch all agents'),second=settings.getByLabel(/Other/);
 await expect(second).not.toBeChecked();
 await all.check();await expect(second).toBeChecked();await expect(second).toBeDisabled();
 await all.uncheck();await expect(second).not.toBeChecked();await second.check();
 await all.check();await all.uncheck();await expect(second).toBeChecked();await all.check();
 expect(writes).toEqual([]);
 await settings.getByText('Update and enable').click();
 await expect(settings.getByText(/2 linked workers/)).toBeVisible();
 expect(writes).toEqual([{action:'configure',owner:owner.key,workers:[],watch_all:true,revision:3}]);
 targets.push({...worker,name:'Future',instance:'new',key:'f'.repeat(64)});
 await page.goto(base+'/#/command');
 await expect(page.locator('.cmd-butterfly[data-name=Studio]')).toHaveAttribute('aria-label',/Watched by coordinator/);
 await page.locator('.cmd-wake-toggle').click();
 await expect(page.locator('dialog.cmd-wakes').getByLabel(/Future/)).toBeChecked();
 await page.keyboard.press('Escape');
 await page.goto(base+'/#/queue');
 await expect(page.locator('.queue-card').getByRole('img',{name:'Watched by coordinator'})).toBeVisible();
 const card=page.locator('.queue-card');
 await card.click({button:'right'});
 await page.getByRole('menuitem',{name:'Stop coordinator notifications'}).click();
 await expect(card.getByRole('img',{name:'Coordinator notifications muted'})).toBeVisible();
 expect(writes[1]).toEqual({action:'set_muted',revision:4,worker:worker.key,muted:true});
 await page.setViewportSize({width:390,height:840});
 await expect(card.getByRole('img',{name:'Coordinator notifications muted'})).toBeVisible();
 await card.click({button:'right'});
 await page.getByRole('menuitem',{name:'Resume coordinator notifications'}).click();
 await expect.poll(()=>writes[2]).toEqual({action:'set_muted',revision:5,worker:worker.key,muted:false});
 await expect(page.locator('.queue-card').getByRole('img',{name:'Watched by coordinator'})).toBeVisible();
});

test('worker cap shows local eligibility and can change independently of watches',async({page})=>{
 const owner={key:'a'.repeat(64),host:'local',name:'CC-coordinator',pane:'%1',instance:'aa11',conversation:'chat',coordinator:true,transport:'native',supported:true};
 const writes:unknown[]=[];
 let cap=12;
 const next=await page.evaluate(()=>new Date(2026,11,15,14,35).getTime()/1000);
 await page.route('**/api/v1/command/wakes/targets',r=>r.fulfill({json:[owner]}));
 await page.route('**/api/v1/command/wakes',r=>{
  if(r.request().method()==='POST'){
   const body=r.request().postDataJSON();writes.push(body);cap=body.hourly_cap??cap;
  }
  return r.fulfill({json:{policy:{owner,workers:[],watch_all:true,paused:false,revision:4+writes.length,reason:cap===12?'Hourly cap reached':''},count:2,pending:[],last_wake:null,history:[],hourly_cap:cap,worker_attempts:12,cap_reached:cap===12,next_wake_at:next,batch_seconds:30,worker_batch_seconds:90}});
 });
 await page.goto(base+'/#/command');
 const toggle=page.locator('.cmd-wake-toggle');
 await expect(toggle).toHaveAttribute('title',/cap reached · 2 waiting · Next wake eligible at 14:35/);
 await expect(toggle).toHaveText('Wakes · 2');
 await page.goto(base+'/#/settings');
 await page.getByRole('button',{name:'Coordinator',exact:true}).click();
 const settings=page.locator('.coordinator-settings');
 const input=settings.getByRole('spinbutton',{name:'Worker wakes per hour'});
 await expect(input).toHaveValue('12');
 const save=settings.getByRole('button',{name:'Save limit'});
 for(const value of ['0','61','2.5']){
  await input.fill(value);
  await expect(save).toBeDisabled();
 }
 await input.fill('20');
 await save.click();
 await expect(settings.getByText(/12 of 20 attempts/)).toBeVisible();
 const batch=settings.getByLabel('Worker batch (seconds)');
 await batch.fill('14');await expect(settings.getByText('Save batch')).toBeDisabled();
 await batch.fill('15');await settings.getByText('Save batch').click();
 await expect.poll(()=>writes).toEqual([{action:'set_limit',revision:4,hourly_cap:20},{action:'set_batch',revision:5,worker_batch_seconds:15}]);
});

test('watched live approvals use native and ACP guards, never coordinator decisions',async({page})=>{
 const item={id:'worker',ticket_number:73,session:'$1',session_name:'work',window:'@89',window_name:'Worker',pane:'%1',project:'/fixture',agent:'claude',prompt:'Run this command?',context:'',status:'attention',attention:{instance:'studio'},wake_watch:'watched',activity:{state:'approval',source:'terminal_prompt',transition:'prompt1',observed_at:Date.now()/1000}};
 const acp={...item,id:'acp',wake_watch:'muted',pane:'%3',window_name:'Broker',activity:{...item.activity,source:'acp_broker',transition:'cursor'},acp:{instance:'broker-start',broker:'broker',conversation:'session'}};
 const pi={...item,id:'pi',agent:'pi',window_name:'Pi input',pane:'%4',activity:{...item.activity,source:'pi_bridge'}};
 const posts:any[]=[];
 let items=[item,acp,pi,{...item,id:'other',window_name:'Private',wake_watch:''}];
 await page.route('**/api/v1/queue',r=>r.fulfill({json:{checked_at:Date.now()/1000,hosts:[{id:'local',name:'Machine',connection_revision:'rev',items}]}}));
 await page.route('**/api/v1/hosts/local/agents/conversation?*',r=>{
  const isPi=new URL(r.request().url()).searchParams.get('pane')==='%4';
  return r.fulfill({json:{instance:'studio',activity:isPi?pi.activity:item.activity,approval:isPi?null:{id:'prompt1',token:'guard',title:'Run command?',context:'git push origin feature\n<em>untrusted</em>',choices:[{id:'1',label:'Yes, once'},{id:'2',label:'No'}]}}});
 });
 await page.route('**/api/v1/hosts/local/agents/approval',r=>{
  posts.push(r.request().postDataJSON());items=items.filter(i=>i.id!=='worker');
  return r.fulfill({status:409,json:{error:'Prompt changed'}});
 });
 await page.route('**/api/v1/hosts/local/acp/broker*',r=>{
  if(r.request().method()==='POST'){
   const b=r.request().postDataJSON();posts.push(b);items=items.filter(i=>i.id!=='acp');
   return r.fulfill({json:{state:'completed',id:b.id}});
  }
  return r.fulfill({json:{instance:'broker-start',session_id:'session',state:'approval',activity:acp.activity,permissions:[{id:'permission',revision:'v1',tool:{path:'/tmp/test'},title:'Edit file',options:[{optionId:'deny',kind:'reject_once',name:'Deny'}]}]}});
 });
 await page.route('**/api/v1/decisions',r=>{
  if(r.request().method()==='POST')posts.push('decision');
  return r.fulfill({json:[]});
 });
 await page.goto(base+'/#/command');
 const toggle=page.locator('.cmd-bar .cmd-blocked');
 await expect(toggle).toContainText('3 blocked');
 await toggle.click();
 const inbox=page.locator('.cmd-approvals');
 await expect(inbox).not.toContainText('Private');
 await inbox.getByRole('button',{name:/Worker.*CC-73/}).click();
 await expect(inbox.locator('pre')).toContainText('git push origin feature');
 await expect(inbox.locator('em')).toHaveCount(0);
 expect(posts).toEqual([]);
 await inbox.getByText('Yes, once').click();
 await expect(inbox).not.toContainText('Worker · CC-73');
 expect(posts).toEqual([{token:'guard',choice:'1'}]);
 await page.setViewportSize({width:390,height:840});
 await inbox.getByRole('button',{name:/Broker/}).click();
 await expect(inbox.locator('pre')).toContainText('/tmp/test');
 expect(await inbox.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
 await inbox.getByText('Deny (reject_once)').click();
 await expect(inbox).not.toContainText('Broker');
 expect(posts[1]).toEqual({action:'permission',permission:'permission',revision:'v1',option:'deny',instance:'broker-start',connection_revision:'rev',id:expect.any(String)});
 await inbox.getByRole('button',{name:/Pi input/}).click();
 await expect(inbox).toContainText('No verified choices');
 items=[];
 await page.keyboard.press('Escape');
 await page.setViewportSize({width:1920,height:1080});
 await page.getByLabel('More Command controls').click();await page.locator('.cmd-bar').getByText('Refresh').click();
 await expect(toggle).toHaveCount(0);
 expect(posts).toHaveLength(2);
});

test('Capacity groups only labelled accounts and ignores old or reset readings',async({page})=>{
 const at=Math.floor(Date.now()/1000),writes:unknown[]=[];
 const source=(machine:string,used:number,age:number,reset=600)=>({machine,key:machine,revision:4,alias:'Home',provider:'claude',agents:[{name:'worker-'+machine,state:'ready',transport:'ACP'}],windows:[{pool:'five_hour',minutes:300,at:at-age,resets_at:at+reset,used_percent:used}]});
 await page.route('**/api/v1/command/capacity',r=>{
  if(r.request().method()==='POST'){writes.push(r.request().postDataJSON());return r.fulfill({json:{saved:true}})}
  return r.fulfill({json:{at,sources:[source('alpha',96,155),source('beta',88,30),{...source('old',100,3601),alias:''},{...source('reset',100,59,-3),alias:''}]}});
 });
 await page.goto(base+'/#/command');
 for(const width of [1440,390]){
  await page.setViewportSize({width,height:846});
  const button=page.getByRole('button',{name:'Capacity · 12%'});
  await expect(button).toHaveAttribute('data-level','critical');await button.click();
  const panel=page.getByRole('dialog',{name:'Provider capacity'});
  await expect(panel.locator('article')).toHaveCount(3);await expect(panel.getByText('5h · Unknown · stale')).toHaveCount(2);
  await expect(panel.getByText('worker-beta · ready')).toBeVisible();
  expect(await panel.evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
  await panel.getByText('Close').click();
 }
 await page.goto(base+'/#/settings');await page.locator('#settings-providers-tab').click();
 await page.getByLabel('Claude · beta').fill('Shared');await page.locator('.provider-settings form').nth(1).getByText('Save').click();
 await expect(page.locator('.provider-settings')).toContainText('Saved');
 expect(writes).toEqual([{key:'beta',revision:4,alias:'Shared'}]);
});

test('scheduled windows share a group and an orbit while preserving individual attention targets',async({page})=>{
 const item=(n:number,state:string)=>({session:'$'+n,session_name:'s'+n,window:'@'+n,pane:'%'+n,id:'a'+n,project:'/test',window_name:'Watch',agent:'pi',status:'live',context:'',prompt:'',activity:{state,source:'pi_bridge',observed_at:Date.now()/1000},attention:{instance:'run-'+n},schedule:{id:'same',title:'Hourly watcher',due:100*n,launch:'launch'+n}});
 const peer={...item(4,'ready'),schedule:undefined};
 await page.route('**/api/v1/queue',r=>r.fulfill({json:{hosts:[{id:'fixture',name:'Fixture',connection_revision:'rev',items:[item(1,'approval'),item(2,'ready'),item(3,'working'),peer]}]}}));
 await page.route('**/agents/conversation?*',r=>r.fulfill({json:{messages:[],conversations:[],context:'',association:'none',provider:'pi'}}));
 await page.goto(base+'/#/queue');
 const button=page.locator('.queue-schedule');
 await expect(button).toContainText('Hourly watcher · 3 runs');
 await expect(page.locator('.queue-card')).toHaveCount(2);
 await button.click();await expect(page.locator('.queue-card')).toHaveCount(4);
 await expect(page.locator('[data-agent-id=a1]')).toBeVisible();
 await page.goto(base+'/#/command');
 await expect(page.locator('.cmd-butterfly')).toHaveCount(2);
 const group=page.locator('.cmd-butterfly[data-name="3 runs · Hourly watcher"]');
 await expect(group).toHaveAttribute('data-waiting','true');
 await group.click();await page.locator('.cmd-preview').getByText('Open agent').click();await expect(page.locator('.queue-card.selected')).toHaveAttribute('data-agent-id','a1');
});

test('capacity strip beside Gordon keeps the input centered and collapses on phones',async({page})=>{
 const at=Math.floor(Date.now()/1000);
 const source=(provider:string,limits:number[][])=>({provider,key:provider,alias:'',machine:'Fixture',agents:[{name:'Worker',model:provider==='pi/example'?'example/glm-5':'test',state:'ready'}],windows:limits.map(([minutes,left,age=0])=>({pool:provider,minutes,at:at-age,used_percent:100-left,resets_at:at+4500}))});
 const sources=[source('claude',[[300,28],[10080,92]]),source('codex',[[10080,82]]),source('pi/example',[]),source('pi/unknown',[])];
 await page.route('**/api/v1/command/capacity',r=>r.fulfill({json:{at,sources}}));
 const items=['CC-coordinator.pi','CC-73','Review','Research','Build','Docs'].map((name,n)=>({session:'$0',window:'@'+n,pane:'%'+n,id:'item'+n,project:'/fixture',window_name:name,agent:'pi',status:'live',context:'',prompt:'',activity:{state:n===2?'working':'ready',source:'pi_bridge',observed_at:at},attention:{instance:'fixture-'+n}}));
 await page.route('**/api/v1/queue',r=>r.fulfill({json:{hosts:[{id:'fixture',name:'Machine',connection_revision:'rev',items}]}}));
 await page.route('**/agents/conversation?*',r=>r.fulfill({json:{instance:'fixture-0',provider:'pi',context:'',conversations:[],messages:[{id:'1',role:'assistant',text:'I reviewed the release checklist. The build passed and the preview is ready.'}],association:'process',selected:'fixture',send_available:true,message_token:'test'}}));
 await page.route('**/api/v1/decisions',r=>r.fulfill({json:[]}));
 await page.goto(base+'/#/command');
 const input=page.locator('#command-pane .composer-input');
 await expect(input).toBeVisible();
 for(const width of [901,960,1067,1099,1100,1280,1450,1471]){
  await page.setViewportSize({width,height:1333});
  const cells=page.locator('.capacity-cell:visible');
  await expect(cells).toHaveCount(3);
  const box=(await input.boundingBox())!;
  const strip=(await page.locator('.capacity-strip').boundingBox())!;
  expect(strip.x+strip.width+14).toBeLessThanOrEqual(box.x);
  expect(strip.width).toBeLessThanOrEqual(238);
  if(width===1471)expect(box.width).toBe(800);
  expect(box.width).toBeGreaterThan(440);
  const tracks=await cells.locator('.capacity-track').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().toJSON()));
  for(const [index,bar] of tracks.entries()){
   expect(bar.width).toBeGreaterThan(45);
   if(index)expect(bar.y).toBeGreaterThan(tracks[index-1].bottom);
  }
  const weekly=cells.nth(1);
  expect(await weekly.locator('b').evaluate(b=>getComputedStyle(b,'::after').content)).not.toContain('remaining');
  await weekly.hover();
  const tooltip=page.getByRole('tooltip');
  await expect(tooltip).toContainText('Claude wk · 92% remaining');
  await expect(tooltip).toContainText(/Resets .*in 1h 15m/);
  const tip=(await tooltip.boundingBox())!;
  expect(tip.y+tip.height).toBeLessThan(strip.y);
  await input.hover();
  await expect(tooltip).toHaveCount(0);
 }
 for(const [width,height] of [[1920,1080],[393,852]]){
  await page.setViewportSize({width,height});
  await page.waitForTimeout(450);
  const box=(await input.boundingBox())!;
  const strip=page.locator('.capacity-strip'),cells=strip.locator('.capacity-cell:visible');
  await expect(cells).toHaveCount(width===1920?3:1);
  const bounds=(await strip.boundingBox())!;
  if(width===1920){
   expect(bounds.x+bounds.width).toBeLessThanOrEqual(box.x);
   expect(Math.abs(bounds.y+bounds.height-box.y-box.height)).toBeLessThan(8);
  }else expect(bounds.y).toBeLessThan(60);
  expect(await strip.evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1);
  const tight=cells.filter({hasText:'Claude 5h'});
  await expect(tight).toHaveAttribute('data-level','watch');
  await expect(tight).toHaveAttribute('aria-label',/in 75m/);
  await expect(tight.locator('.capacity-track span')).toHaveAttribute('style',/28%/);
  if(width===1920){
   expect(box.width).toBe(800);expect(box.x).toBe(560);expect(box.y).toBe(1010);
   const tracks=await cells.locator('.capacity-track').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().toJSON()));
   for(const [i,track] of tracks.entries()){
    expect(track.x).toBe(tracks[0].x);
    expect(track.width).toBeGreaterThan(90);
    if(i)expect(track.y).toBeGreaterThan(tracks[i-1].bottom);
   }
   await expect(cells).toHaveText(['Claude 5h28%','Claude wk92%','Codex wk82%']);
  }else expect(box.width).toBeGreaterThan(275);
  await page.setViewportSize({width,height:width===1920?2160:height});
  await page.getByRole('button',{name:'Pulse',exact:true}).click();
  const pulse=page.locator('.pulse');
  await expect(pulse.locator('canvas')).toHaveCount(5);
  await expect(cells).toHaveCount(width===1920?3:1);
  await expect(strip).toBeInViewport();
  await expect(strip).toHaveCount(1);
  const meter=(await strip.boundingBox())!,composer=(await input.boundingBox())!;
  if(width===1920)expect(meter.x+meter.width).toBeLessThanOrEqual(composer.x);
  else await expect(input).toBeHidden();
  await strip.click({timeout:3000});
  await expect(page.getByRole('dialog',{name:'Provider capacity'})).toBeVisible();
  await page.keyboard.press('Escape');
  const full=pulse.getByRole('button',{name:/Full history/}),close=pulse.getByText('Close',{exact:true});
  if(width===1920)expect(Math.abs((await full.boundingBox())!.y-(await close.boundingBox())!.y)).toBeLessThan(3);
  await full.click();
  await expect(page.locator('.timeline canvas')).toHaveCount(6);
  await page.keyboard.press('Escape');
  if(width===1920)await close.click();else await page.locator('.cmd-tabs').getByText('Chat').click();
  await page.setViewportSize({width,height});
  if(process.env.CAP_SHOT){
   console.log(width,box);
   await page.screenshot({path:resolve('../test-results/capacity-'+process.env.CAP_SHOT+'-'+width+'.png')});
  }
 }
 await page.locator('.capacity-strip').click();
 const panel=page.getByRole('dialog',{name:'Provider capacity'});
 await expect(panel).toContainText('pi/GLM: no allowance data');
 await expect(panel).toContainText('Pi: no allowance data');
 await page.keyboard.press('Escape');
 await page.goto(base+'/#/agents');
 await expect(page.locator('#queue-pane .capacity-strip')).toHaveCount(0);
});

test('allowance bar and percentage share the same three colors on desktop and phone',async({page})=>{
 const at=Math.floor(Date.now()/1000);
 let left=85;
 await page.route('**/api/v1/command/capacity',r=>r.fulfill({json:{at,sources:[{
  provider:'claude',machine:'Fixture',agents:[],windows:[{pool:'five_hour',minutes:300,at,used_percent:100-left,resets_at:at+3600}]
 }]}}));
 await page.goto(base+'/#/command');
 const strip=page.locator('.capacity-strip');
 for(const [value,band,hue] of [[85,'normal','green'],[31,'normal','green'],[30,'watch','orange'],[16,'watch','orange'],[15,'critical','red'],[5,'critical','red']] as const){
  left=value;
  await strip.click();
  await expect(page.locator('.quota-window')).toHaveText(new RegExp(value+'% left'));
  await page.keyboard.press('Escape');
  for(const width of [1471,390]){
   await page.setViewportSize({width,height:width===390?844:1506});
   const cell=strip.locator('.capacity-cell:visible');
   await expect(cell).toHaveAttribute('data-level',band);
   // A refresh replaces the cells. Resolve the theme color on their stable parent.
   const color=await strip.evaluate((el,hue)=>{
    const probe=document.createElement('span');
    probe.style.color='var(--cc-wb-'+hue+')';
    el.append(probe);
    const value=getComputedStyle(probe).color;
    probe.remove();
    return value;
   },hue);
   await expect(cell.locator('b')).toHaveCSS('color',color);
   await expect(cell.locator('.capacity-track span')).toHaveCSS('background-color',color);
  }
 }
});

test('capacity strip keeps stale windows unknown and prioritizes critical fresh readings',async({page})=>{
 const at=Math.floor(Date.now()/1000);
 const windows=[[240,5,10],[10080,15,10],[300,0,3601]].map(([minutes,left,age])=>({pool:'codex',minutes,used_percent:100-left,at:at-age,resets_at:null}));
 await page.route('**/api/v1/command/capacity',r=>r.fulfill({json:{at,sources:[{provider:'codex',machine:'Fixture',agents:[],windows}]}}));
 await page.setViewportSize({width:1920,height:1080});
 await page.goto(base+'/#/command');
 const strip=page.getByRole('button',{name:'Capacity · 5%'});
 await expect(strip.locator('[data-level=unknown]')).toHaveText('Codex 5h—');
 await expect(strip.locator('[data-level=unknown] .capacity-track')).toHaveCSS('background-image',/repeating-linear-gradient/);
 await expect(strip.locator('[data-level=critical]')).toHaveText(['Codex 4h5%','Codex wk15%']);
 await page.setViewportSize({width:390,height:844});
 await expect(strip.locator('.capacity-cell:visible')).toHaveText(['Codex 4h5%']);
});

test('capacity panel stays accessible with no reported windows',async({page})=>{
 const sources=[{provider:'pi/unknown',machine:'Fixture',agents:[],windows:[]}];
 await page.route('**/api/v1/command/capacity',r=>r.fulfill({json:{at:100,sources}}));
 await page.goto(base+'/#/command');
 const button=page.getByRole('button',{name:'Capacity · no allowance data'});
 await button.click();
 await expect(page.getByRole('dialog',{name:'Provider capacity'})).toContainText('Pi: no allowance data');
 await expect(button.locator('.capacity-track')).toHaveCount(0);
});

test('weekly headroom outlives a short idle gap but never its reset or age limit',async({page})=>{
 const at=1797360530;
 const source=(provider:string,minutes:number,age:number,reset=1797691607)=>({
  key:provider,provider,machine:'Fixture',agents:[],
  windows:[{pool:provider,minutes,used_percent:20,at:at-age,resets_at:reset}]
 });
 const sources=[source('codex',10080,1937),source('claude',300,82)];
 await page.route('**/api/v1/command/capacity',r=>r.fulfill({json:{at,sources}}));
 await page.setViewportSize({width:1920,height:1080});
 await page.goto(base+'/#/command');
 const cells=page.locator('.capacity-cell:visible'),weekly=cells.filter({hasText:'Codex wk'});
 await expect(cells).toHaveText(['Claude 5h80%','Codex wk80%']);
 await expect(weekly).toHaveAttribute('aria-label',/observed 32m ago/);
 const refresh=async()=>{
  await page.locator('.capacity-strip').click();
  await page.keyboard.press('Escape');
 };
 sources[0]=source('codex',10080,60480);
 await refresh();
 await expect(weekly).toHaveAttribute('aria-label',/observed 16h 48m ago/);
 await expect(weekly).toHaveText('Codex wk80%');
 sources[0]=source('codex',10080,60481);
 await refresh();
 await expect(weekly).toHaveText('Codex wk—');
 sources[0]=source('codex',10080,5,at);
 await refresh();
 await expect(weekly).toHaveAttribute('aria-label',/stale.*observed 0m ago/);
});

test('Pulse and clock open synchronized numeric history on desktop and mobile',async({page,request})=>{
 const api=base+'/api/v1/',id=randomUUID(),path=api+'board/tickets/'+id;
 const post=(url:string,data:object)=>request.post(url,{headers:{Origin:base},data});
 let t=await (await post(api+'board/tickets',{id,title:'Private title',description:'',priority:'normal',status:'review',checklist:[],context:{}})).json();
 for(const status of ['done','backlog']){
  const res=await post(path+'/move',{status,revision:t.revision});expect(res.ok()).toBeTruthy();t=await res.json();
 }
 expect((await (await request.get(path+'/history')).json()).events.map((x:any)=>x.to)).toEqual(['review','done','backlog']);
 const report=await (await request.get(api+'command/telemetry')).json();
 expect(JSON.stringify(report)).not.toContain('Private title');
 expect(report.buckets.at(-1).reopened).toBeGreaterThan(0);
 expect(report.buckets.at(-1).counts[0]).toBeGreaterThan(0);
 expect((await request.get(api+'command/telemetry?range=invalid')).status()).toBe(400);
 await page.setViewportSize({width:1920,height:2160});
 await page.goto(base+'/#/command');
 const pulse=page.locator('.pulse'),timeline=page.locator('.timeline');
 await page.getByRole('button',{name:'Pulse',exact:true}).click();
 await expect(pulse.locator('canvas')).toHaveCount(5);
 await expect(pulse.locator('.capacity-strip')).toHaveCount(0);
 await expect(pulse.getByText('Lowest allowance left')).toBeVisible();
 await pulse.locator('.pulse-head').getByRole('button',{name:/Full history/}).click();
 await expect(timeline.locator('canvas')).toHaveCount(6);
 await expect(timeline.locator('.pulse-details')).toContainText('Review → Done');
 await timeline.getByLabel('Time range').selectOption('7d');
 await expect(timeline.locator('input')).toHaveAttribute('max','167');
 await timeline.locator('input').press('ArrowLeft');
 await expect(timeline.locator('input')).toHaveValue('166');
 await expect(timeline.locator('.pulse-cursor')).toHaveCount(6);
 await page.keyboard.press('Escape');
 await pulse.getByText('Close',{exact:true}).click();
 await expect(page.locator('.cmd-main .capacity-strip')).toHaveCount(1);
 await page.locator('#header-clock').press('Enter');
 await expect(timeline).toBeVisible();
 await page.setViewportSize({width:390,height:844});
 await expect(timeline.locator('canvas')).toHaveCount(6);
 expect(await timeline.evaluate(n=>n.scrollWidth-n.clientWidth)).toBeLessThan(2);
 await timeline.getByText('Close',{exact:true}).click();
 await page.getByRole('button',{name:'Pulse',exact:true}).click();
 await expect(pulse.locator('canvas')).toHaveCount(5);
 expect(await pulse.evaluate(n=>n.scrollWidth-n.clientWidth)).toBeLessThan(2);
});

test('Timeline rescales active flow and separates a measured zero from missing counters',async({page})=>{
 await page.route('**/command/telemetry?*',async route=>{
  const data=await (await route.fetch()).json();
  const b=data.buckets.at(-1);
  b.counts=[14,3,14,0,1,171];
  b.usage={minutes:1,live:2,working:2,missing_hosts:0,measured:1,
   active:[1,0,1,0,0,0,0,0],tokens:Array(8).fill(0),measured_working:[0,0,1,0,0,0,0,0],
   resets:[[],[],[],[]],quota:[null,null,null,null]};
  await route.fulfill({json:data});
 });
 await page.goto(base+'/#/command');
 await page.locator('#header-clock').click();
 const dialog=page.locator('.timeline'),plot=dialog.locator('.pulse-plot').last();
 await expect(dialog.locator('.pulse-health')).toContainText('Collecting since');
 await expect(dialog.getByText('Open (backup) · right axis')).toBeVisible();
 await expect(dialog.locator('.pulse-side')).toContainText('Incomplete token coverage for Claude · Opus.');
 await expect(dialog.locator('.pulse-model').filter({hasText:'Claude'})).toContainText('1 min / —');
 await expect(dialog.locator('.pulse-model').filter({hasText:'pi · GLM'})).toContainText('1 min / 0');
 const done=plot.getByText('Done',{exact:true});
 await expect(done).toBeHidden();
 const pixels=()=>plot.locator('canvas').evaluate(n=>(n as HTMLCanvasElement).toDataURL());
 const active=await pixels();
 await plot.getByText('Show Done').click();
 await expect(done).toBeVisible();
 expect(await pixels()).not.toBe(active);
 await plot.getByText('Hide Done').click();
 await expect(done).toBeHidden();
 expect(await pixels()).toBe(active);
});

test('Pulse preserves the Command input rectangle across scaled desktops and phone',async({page})=>{
 const at=Math.floor(Date.now()/1000);
 const item={session:'$0',window:'@1',pane:'%1',id:'target',project:'/fixture',window_name:'CC-coordinator.pi',agent:'pi',status:'live',context:'',prompt:'',activity:{state:'ready',source:'pi_bridge',observed_at:at},attention:{instance:'coordinator'}};
 await page.route('**/api/v1/queue',r=>r.fulfill({json:{hosts:[{id:'fixture',name:'Machine',connection_revision:'rev',items:[item]}]}}));
 await page.route('**/agents/conversation?*',r=>r.fulfill({json:{instance:'coordinator',provider:'pi',context:'',conversations:[],messages:Array.from({length:80},(_,i)=>({id:String(i),role:'assistant',text:'A long discussion. '.repeat(24)})),association:'process',selected:'fixture',send_available:true,message_token:'test'}}));
 let release!:()=>void;
 const ready=new Promise<void>(resolve=>{release=resolve});
 await page.route('**/api/v1/command/capacity',async r=>{
  await ready;
  await r.fulfill({json:{at,sources:[{provider:'claude',key:'test',alias:'',machine:'Machine',agents:[],windows:[300,10080].map(minutes=>({pool:'claude',minutes,at,used_percent:42,resets_at:at+4500}))}]}});
 });
 await page.goto(base+'/#/command');
 const input=page.locator('.cmd-main .composer-input'),panel=page.locator('.pulse'),toggle=page.getByRole('button',{name:'Pulse',exact:true});
 await expect(input).toBeVisible();
 const checkEdges=async(width:number)=>{
  const transcript=(await page.locator('.cmd-main .agent-history').boundingBox())!;
  const composer=(await input.boundingBox())!;
  expect(Math.abs(transcript.x-composer.x),'left edge at '+width).toBeLessThan(1);
  expect(Math.abs(transcript.x+transcript.width-composer.x-composer.width),'right edge at '+width).toBeLessThan(1);
  if(width>=1100){
   const orbit=(await page.locator('.cmd-orbit').boundingBox())!;
   expect(Math.abs(orbit.x+orbit.width/2-composer.x-composer.width/2),'orb center at '+width).toBeLessThan(1);
  }
 };
 for(const width of [1920,3840,3072,2560,1890,1820,1707,1536,1440,1280,1100,1024,390]){
  await page.setViewportSize({width,height:width===390?844:Math.round(width*(width>1920 ? 0.5625 : 1.125))});
  await checkEdges(width);
  if(width===1536||width===390)await input.locator('textarea').fill('A multiline draft\n'.repeat(6));
  if(width===390)await input.locator('textarea').blur();
  const before=await input.boundingBox();
  await toggle.click();
  await expect(panel.locator('canvas')).toHaveCount(5);
  if(width===390){
   await expect(input).toBeHidden();
   await page.locator('.cmd-tabs').getByText('Chat').click();
   await expect(input.locator('textarea')).toHaveValue('A multiline draft\n'.repeat(6));
   await checkEdges(width);
   continue;
  }
  expect(await input.boundingBox(),String(width)).toEqual(before);
  await checkEdges(width);
  if(width===1920){
   release();
   await expect(page.locator('.capacity-cell:visible')).toHaveCount(2);
   expect(await input.boundingBox()).toEqual(before);
  }
  const box=(await panel.boundingBox())!;
  expect(before!.x+before!.width<=box.x||before!.y>=box.y+box.height,String(width)).toBe(true);
  await toggle.click();
  expect(await input.boundingBox()).toEqual(before);
  await checkEdges(width);
 }
});

test.describe('touch navigation',()=>{
 test.use({hasTouch:true});
for(const [width,height] of [[390,844],[430,932],[844,390]])test('mobile Command tabs and decisions at '+width,async({page})=>{
 await page.setViewportSize({width,height});
 const at=Math.floor(Date.now()/1000);
 const item=(name:string,n:number)=>({id:'item'+n,session:'$0',session_name:'work',window:'@'+n,window_name:name,pane:'%'+n,project:'/fixture',agent:'pi',prompt:'Live agent',context:'',status:'live',attention:{instance:'process-'+n},activity:{state:n>5?'working':'ready',source:'pi_bridge',observed_at:at}});
 const gordon={...item('CC-coordinator.claude',0),agent:'claude',acp:{broker:'broker',instance:'broker-instance'}};
 const items=[gordon,...Array.from({length:8},(_,i)=>item('Worker '+i,i+1))];
 await page.route('**/api/v1/queue',r=>r.fulfill({json:{checked_at:at,hosts:[{id:'fixture',name:'Machine',connection_revision:'rev',items}]}}));
 await page.route('**/acp/broker/events?*',()=>{});
 await page.route('**/acp/broker?*',r=>r.fulfill({json:{state:'ready',instance:'broker-instance',messages:[
  {role:'assistant',text:'The first cut runs 90 seconds. I’ll ask for a shorter version to compare.'},
  {role:'user',text:'What changed since lunch?'},
  {role:'assistant',text:'The shorter cut is ready. It keeps the walkthrough and drops the setup. There are two previews to compare.'},
  {role:'user',text:'Which would you pick?'},
  {role:'assistant',text:'Cut A. It gets to the product in five seconds. Save the longer setup for the docs.'}
 ].map((m,i)=>({...m,id:'m'+i})),tools:[],receipts:[],permissions:[],activity:gordon.activity,read_state:gordon.attention}}));
 await page.route('**/command/capacity',r=>r.fulfill({json:{at,sources:[{provider:'claude',key:'test',alias:'',machine:'Machine',agents:[],windows:[{pool:'claude',minutes:300,at,used_percent:72,resets_at:at+4500}]}]}}));
 const images=['Cut A · 0:45','Cut B · 1:30'].map((title,i)=>({title,alt:title,snapshot:{sha256:String(i).repeat(64),width:320,height:180}}));
 const decisions=['Which cut should we use for the demo?','Should the hourly report pause on weekends?'].map((question,i)=>({
  id:randomUUID(),actor:'Gordon',revision:1,status:'open',updated_at:at-240,brief:{question,kind:'review',about:i?'Weekend runs have been quiet for a month.':'The short cut gets straight to the product. The longer one shows the setup first.',context:'Both options are ready.',source:'Review',options:i?['Pause','Keep running']:['Lead with the walkthrough','Include the setup'],recommendation:i?'Pause':'Cut A for the homepage.',recommended_index:0,images:i?[]:images}
 }));
 await page.route('**/decisions/*/images/*',r=>r.fulfill({contentType:'image/svg+xml',body:`<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#17415c"/><text x="20" y="55" fill="#9ce6ff" font-size="18">STUDIO</text><text x="20" y="112" fill="white" font-size="30">${r.request().url().includes('00000000')?'Quick tour':'Getting started'}</text></svg>`}));
 const posts:string[]=[];
 await page.route('**/api/v1/decisions',r=>{
  if(r.request().method()==='GET')return r.fulfill({json:decisions});
  const {id,answer}=r.request().postDataJSON();posts.push(answer);
  const d=decisions.find(v=>v.id===id)!;Object.assign(d,{answer,status:'answered',revision:2});
  return r.fulfill({json:d});
 });
 const shot=async(name:string)=>{
  await page.waitForTimeout(300);
  if(process.env.MOBILE_SHOTS)await page.screenshot({path:resolve(process.env.MOBILE_SHOTS,width+'-'+name+'.png')});
  expect(await page.locator('#command-pane').evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
 };
 await page.goto(base+'/#/command');
 const nav=page.locator('.cmd-tabs'),tab=(name:string)=>nav.getByRole('button',{name,exact:true});
 const review=page.locator('.cmd-panel'),composer=page.getByLabel('Message to ACP agent');
 await expect(tab('Decisions')).toHaveAttribute('aria-pressed','true');
 await expect(page.locator('.cmd-cards')).toBeVisible();
 await expect(page.locator('.cmd-butterfly')).toHaveCount(8);
 if(width<height)await expect(page.locator('.cmd-field')).toHaveCSS('height','66px');
 await shot('inbox');
 await page.getByRole('button',{name:/Enlarge Cut A/}).click();
 await expect(page.locator('.decision-lightbox')).toBeVisible();await page.keyboard.press('Escape');
 await page.getByText(decisions[0].brief.question,{exact:true}).first().click();
 await expect(review).toBeVisible();
 await review.getByText('Lead with the walkthrough').click();
 await shot('review');
 expect(posts).toEqual([]);
 await review.getByText('Record answer').click();
 await expect(review.getByRole('heading')).toHaveText(decisions[1].brief.question);
 await review.locator('.cmd-options').getByText('Pause',{exact:true}).click();await review.getByText('Record answer').click();
 await expect(page.getByText('You’re caught up')).toBeVisible();
 expect(posts).toEqual(['Lead with the walkthrough','Pause']);await shot('empty');
 await page.reload();
 await expect(tab('Chat')).toHaveAttribute('aria-pressed','true');
 await expect(composer).toBeVisible();
 await expect.poll(async()=> (await page.locator('.cmd-main .agent-history').boundingBox())!.height).toBeGreaterThan(width>height?155:400);
 await shot('chat');
 await composer.fill('Could we cut the setup?');
 await expect(nav).toBeHidden();
 await page.evaluate(h=>{
  Object.defineProperty(visualViewport,'height',{configurable:true,value:h});
  visualViewport!.dispatchEvent(new Event('resize'));
 },Math.round(height*.61));
 await expect(composer).toBeInViewport();
 await expect.poll(async()=>{const box=(await composer.boundingBox())!;return box.y+box.height}).toBeLessThan(height*.61+1);
 await shot('typing');
 await composer.blur();
 await page.evaluate(()=>{
  Reflect.deleteProperty(visualViewport!,'height');
  visualViewport!.dispatchEvent(new Event('resize'));
 });
 await tab('Gordon').click();await expect(page.locator('.cmd-field')).toBeVisible();
 await shot('orbit');
 await tab('Pulse').click();await expect(page.locator('.pulse')).toBeVisible();await expect(composer).toBeHidden();
 await tab('Chat').click();await expect(composer).toHaveValue('Could we cut the setup?');
 // Newly arrived reviews must badge the tab without stealing a draft.
 decisions[0].status='open';decisions[0].revision++;
 await page.getByRole('button',{name:'Command options'}).click();
 await page.locator('.cmd-bar').getByText('Refresh',{exact:true}).click();
 await expect(tab('Decisions').locator('small')).toHaveText('1');
 await expect(tab('Chat')).toHaveAttribute('aria-pressed','true');
 await expect(composer).toHaveValue('Could we cut the setup?');
 await composer.focus();
 if(width<height){
  await page.locator('.cmd-typing-badge').tap({timeout:2500});
  await expect(tab('Decisions')).toHaveAttribute('aria-pressed','true',{timeout:1500});
  await tab('Chat').click();
  await composer.focus();
 }
 const sent:string[]=[];
 await page.route('**/acp/broker',r=>{
  if(r.request().method()!=='POST')return r.fallback();
  const body=r.request().postDataJSON();sent.push(body.text);
  return r.fulfill({json:{id:body.id,state:'submitted'}});
 });
 await page.locator('.cmd-main').getByRole('button',{name:'Send message',exact:true}).tap({timeout:2500});
 await expect.poll(()=>sent,{timeout:1500}).toEqual(['Could we cut the setup?']);
 await composer.blur();
 await page.getByRole('button',{name:'Workspaces',exact:true}).click();
 await expect(page.locator('#show-queue')).toBeVisible();
});
});

test('delayed decision warning is visible outside the Wakes menu on desktop and phone',async({page})=>{
 const warning='Decision still queued. Check coordinator availability in Wakes.';
 await page.route('**/api/v1/command/wakes',r=>r.fulfill({json:{policy:{owner:null,paused:false,workers:[]},decision_warning:warning,count:1,pending:[],history:[]}}));
 for(const [width,height] of [[1920,1080],[390,844]]){
  await page.setViewportSize({width,height});
  await page.goto(base+'/#/command');
  const banner=page.getByRole('button',{name:warning});
  await expect(banner).toBeInViewport();
  await banner.click();
  await expect(page.getByRole('dialog',{name:'Coordinator wakes'}).getByText(warning)).toBeVisible();
  await page.keyboard.press('Escape');
 }
});

test('routing preview loads only on expansion and never changes policy',async({page})=>{
 let reads=0,writes=0;
 await page.route('**/api/v1/command/wakes',r=>{
  if(r.request().method()!=='GET')writes++;
  return r.fulfill({json:{policy:{owner:null,paused:false,workers:[]},count:0,pending:[],history:[]}});
 });
 await page.route('**/api/v1/command/wakes/routing',r=>{
  reads++;
  return r.fulfill({json:{events:[{worker:'Fixture',would_route:'digest',at:123,nearby_actions:['coordinator_send']}]}});
 });
 await page.goto(base+'/#/command');
 await page.locator('.cmd-wake-toggle').click();
 expect(reads).toBe(0);
 await page.getByText('Routing preview · delivery unchanged').click();
 await expect(page.getByText('Fixture · Progress')).toBeVisible();
 await expect(page.getByText(/Check possible follow-up/)).toBeVisible();
 expect(reads).toBe(1);expect(writes).toBe(0);
});

for(const [width,height,scale] of [[3840,2160,1],[2560,1440,1.5],[1920,1080,1],[390,844,1],[430,932,1]]){
 test('decision reading height and actions '+width,async({browser})=>{
  const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:scale});
  try {
   const question='Which cut should we publish?';
   const d={id:randomUUID(),actor:'Gordon',topic:'demo.review',status:'open',revision:1,updated_at:Math.floor(Date.now()/1000),
    brief:{kind:'decision',about:'The demo shows contributors how to start a project.',question,
     context:Array.from({length:28},(_,i)=>'Step '+(i+1)+' shows the project in a different environment.').join('\n'),
     recommendation:'Use the short cut.',source:'Review notes',options:['Short cut','Long cut'],consequences:['One minute','Three minutes'],if_deferred:'No publishing.'}};
   await page.route('**/api/v1/decisions',r=>r.fulfill({json:[d]}));
   await page.goto(base+'/#/command');
   if(width>720)await page.getByRole('button',{name:'Toggle decisions'}).click();
   await page.locator('.cmd-cards button').filter({hasText:question}).click();
   const panel=page.locator('.cmd-panel'),brief=panel.locator('.cmd-brief');
   await expect(panel.getByRole('button',{name:'Close dialog',exact:true})).toBeInViewport();
   const record=brief.getByText('Record answer',{exact:true});
   await expect(record).toBeInViewport({ratio:1});
   await page.waitForTimeout(300);
   if(height===2160)expect(await brief.evaluate(e=>e.scrollHeight-e.clientHeight)).toBeLessThan(2);
   await brief.locator('.cmd-about').evaluate(e=>e.textContent='More context.\n'.repeat(180));
   await expect(record).toBeInViewport({ratio:1});
   const box=(await panel.boundingBox())!;
   expect(box.height).toBeGreaterThan(height*.88);
   expect(box.height).toBeLessThanOrEqual(height*(width>720?.91:1));
   expect(await panel.evaluate(e=>e.scrollHeight-e.clientHeight)).toBeLessThan(2);
   await brief.evaluate(e=>e.scrollTop=e.scrollHeight/2);
   expect(await brief.evaluate(e=>e.scrollTop)).toBeGreaterThan(0);
   await expect(record).toBeInViewport({ratio:1});
   await brief.getByText('Short cut',{exact:true}).click();
   await expect(record).toBeEnabled();
   await expect(record).toBeInViewport({ratio:1});
  }finally{await page.context().close();}
 });
}

for(const surface of ['command','settings'])test('stale wake owner requires inbox review and explicit ACP rebind in '+surface,async({page})=>{
 const old={key:'a'.repeat(64),host:'local',name:'CC-coordinator',pane:'%24',instance:'original',conversation:'old',coordinator:true,supported:true,transport:'acp'};
 const current={...old,key:'b'.repeat(64),pane:'%2',instance:'replacement',conversation:'new'};
 const policy={owner:old,paused:true,watch_all:true,revision:7,workers:[],reason:''};
 const writes:any[]=[];
 const pending=[{seq:88,kind:'decision.answered',at:1234567890,details:{decision:'Example',revision:1}}];
 let replaced=surface==='command';
 await page.route('**/api/v1/command/wakes/targets',r=>r.fulfill({json:[replaced?current:old]}));
 await page.route('**/api/v1/command/wakes',r=>{
  if(r.request().method()==='POST'){
   const body=r.request().postDataJSON();writes.push(body);
   if(body.action==='resume'){
    replaced=true;
    return r.fulfill({status:409,json:{error:'Original coordinator unavailable. Review and rebind explicitly.'}});
   }
   if(body.action==='dismiss')pending.length=0;
   if(body.action==='configure'){policy.owner=current;policy.paused=false;}
   policy.revision++;
  }
  return r.fulfill({json:{policy,pending,count:pending.length,last_wake:null,history:[]}});
 });
 await page.goto(base+'/#/'+surface);
 const panel=page.locator(surface==='command'?'dialog.cmd-wakes':'.coordinator-settings');
 if(surface==='command'){
  await page.locator('.cmd-wake-toggle').click();
  await page.setViewportSize({width:393,height:830});
 }else{
  await page.locator('#settings-coordinator-tab').click();
  await panel.getByRole('button',{name:'Resume wakes'}).click();
  await expect(panel.getByRole('status')).toContainText('Original coordinator unavailable');
 }
 await expect(panel.getByText('The saved coordinator is unavailable.')).toBeVisible();
 await expect(panel.getByRole('button',{name:'Resume wakes'})).toHaveCount(0);
 const save=panel.getByRole('button',{name:'Update and enable'});
 await expect(save).toBeDisabled();
 const dismiss=panel.getByRole('button',{name:'Dismiss displayed items'});
 await expect(dismiss).toBeInViewport();
 const expected=surface==='command'?[]:[{action:'resume',revision:7}];
 expect(writes).toEqual(expected);
 await dismiss.click();await answerPrompt(page,true);
 await expect(dismiss).toHaveCount(0);
 const select=panel.getByLabel('Designated coordinator');
 await expect(select).toHaveValue('');
 await expect(select).toBeInViewport();
 await expect(save).toBeDisabled();
 await select.selectOption(current.key);
 await save.click();
 await expect(panel.getByRole('button',{name:'Pause wakes'})).toBeVisible();
 expect(writes).toEqual([...expected,{action:'dismiss',revision:7,events:[88]},{action:'configure',revision:8,owner:current.key,watch_all:true,workers:[]}]);
});

test('Gordon keeps the split local and previews verified worker messages without writes',async({page})=>{
 await page.setViewportSize({width:1536,height:864});
 await page.emulateMedia({reducedMotion:'reduce'});
 const items=['CC-coordinator','Studio','Review'].map((name,i)=>({
  id:'item'+i,session:'$0',session_name:'work',window:'@'+i,window_name:name,pane:'%'+i,project:'/fixture',
  agent:i===2?'claude':'pi',status:'live',attention:{instance:'p'+i,history_id:'thread'+i},
  activity:{state:'ready',source:'pi_bridge'},acp:i===2?{broker:'worker',instance:'b2',conversation:'thread2'}:undefined
 }));
 const writes:string[]=[];
 let stale=false,reads=0;
 await page.route('**/api/v1/queue',r=>r.fulfill({json:{hosts:[{id:'fixture',name:'Machine',connection_revision:'rev',items}]}}));
 await page.route('**/agents/conversation?*',r=>{
  const i=new URL(r.request().url()).searchParams.get('pane')!.slice(1);
  if(i==='1')reads++;
  return r.fulfill({json:{provider:'pi',instance:'p'+i,conversations:[],association:'process',selected:'thread'+i,
   messages:[{id:'1',role:'assistant',text:'Preview <img src=x> '+i}],send_available:true,message_token:'fixture'}});
 });
 await page.route('**/acp/worker?*',r=>r.fulfill({json:{instance:'b2',session_id:stale?'changed':'thread2',messages:[{role:'assistant',text:'Review report'}]}}));
 await page.goto(base+'/#/command');
 const area=page.locator('.agent-composer textarea'),history=page.locator('.cmd-main .agent-history');
 await expect(area).toHaveAttribute('placeholder','Message Gordon…');
 const height=()=>history.evaluate(el=>el.clientHeight);
 const ambient=await height();
 await area.fill('Keep this draft');
 await page.getByRole('button',{name:'Conversation',exact:true}).click();
 const conversation=await height();
 expect(conversation).toBeGreaterThan(ambient+100);
 await page.getByRole('button',{name:'Focus',exact:true}).click();
 expect(await height()).toBeGreaterThan(conversation+60);
 const split=page.getByRole('separator',{name:'Resize Gordon and conversation'});
 const box=(await split.boundingBox())!;
 await page.mouse.move(box.x+10,box.y+10);await page.mouse.down();
 await page.mouse.move(box.x+10,box.y+130);await page.mouse.up();
 const dragged=Number(await split.getAttribute('aria-valuenow'));expect(dragged).toBeGreaterThan(20);
 await split.press('ArrowUp');await expect(split).toHaveAttribute('aria-valuenow',String(dragged-4));
 await expect(area).toHaveValue('Keep this draft');
 await page.reload();await expect(split).toHaveAttribute('aria-valuenow',String(dragged-4));
 await expect(area).toBeVisible();
 page.on('request',r=>{if(r.method()!=='GET')writes.push(r.method())});
 const studio=page.locator('.cmd-butterfly[data-name=Studio]'),review=page.locator('.cmd-butterfly[data-name=Review]');
 await studio.hover();await expect(page.locator('.cmd-hover')).toContainText('Studio');expect(reads).toBe(0);
 await studio.click();
 const preview=page.getByRole('dialog',{name:'Agent preview'});
 await expect(preview).toContainText('Preview <img src=x> 1');
 await expect(preview.locator('img,textarea')).toHaveCount(0);
 await page.keyboard.press('Escape');
 await review.click();await expect(preview).toContainText('Review report');
 await page.keyboard.press('Escape');
 stale=true;await review.click();await expect(preview).toContainText('No verified live conversation');
 await expect(preview).not.toContainText('Review report');
 await page.keyboard.press('Escape');
 expect(writes).toEqual([]);
 await page.getByLabel('Toggle decisions').click();
 await page.getByText('Live prompts',{exact:true}).click();
 await expect(page.getByRole('dialog',{name:'Needs You'})).toBeVisible();
});

test('a paused answer stays in the Wakes indicator and explains the pending delivery',async({page})=>{
 await page.setViewportSize({width:1066,height:1333});
 await page.route('**/api/v1/command/wakes',r=>r.fulfill({json:{
  policy:{owner:{name:'Coordinator',host:'fixture',pane:'%1',instance:'fixture'},paused:true,workers:[]},
  count:9,decision_warning:'Decision waiting. Coordinator wakes are paused.',pending:[],history:[]
 }}));
 await page.route('**/api/v1/command/wakes/targets',r=>r.fulfill({json:[]}));
 await page.goto(base+'/#/command');
 const wakes=page.locator('.cmd-wake-toggle');
 await expect(wakes).toHaveText('Wakes paused · 9');
 await expect(page.locator('.cmd-decision-warning')).toBeHidden();
 await wakes.click();
 await expect(page.getByRole('dialog',{name:'Coordinator wakes'})).toContainText('You answered a decision.');
 await page.keyboard.press('Escape');
 await page.setViewportSize({width:390,height:844});
 await expect(page.locator('.cmd-decision-warning')).toHaveText('Answer queued · Wakes paused');
 await expect(page.locator('.cmd-decision-warning')).toBeInViewport();
});
