import {test,expect} from '@playwright/test';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn,execFileSync,type ChildProcess} from 'node:child_process';
import {createServer} from 'node:net';
let dir:string,base:string,backend:ChildProcess;
test.beforeAll(async()=>{
 test.setTimeout(120000);
 execFileSync('cargo',['build','--offline','--example','workflow_output'],{cwd:resolve('..')});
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
const replay=JSON.parse(readFileSync('tests/fixtures/pr-watch.json','utf8'));

const now=Date.UTC(2026,11,15,15,5,18);
const schedule='00000000-0000-4000-8000-000000000001';
const title='Hourly PR watch';
const active={schedule,title,started:now/1000-18,step:'Checking reviews',step_index:2,sequence:1,
 phase:'running',last:'Quiet',complete:1,total:2,workflow:{id:replay[1].workflow.id,digest:[]}};
const agents=['Docs review','Build checks','Release notes'].map((window_name,i)=>({
 id:'fixture'+i,session:'$1',session_name:'work',window:'@'+i,pane:'%'+i,window_name,
 project:'/fixture',agent:'pi',prompt:'',context:'',status:'live',attention:{instance:'worker'+i},
 activity:{state:i===1?'working':'ready',source:'pi_bridge',observed_at:now/1000}
}));
for(const [width,height] of [[1920,2160],[3840,2160],[390,844]]){
 test('Read-only workflow, receipt, synchronized fades '+width,async({page})=>{
  test.setTimeout(60000);
  await page.setViewportSize({width,height});
  await page.clock.install({time:now});
  let run:any=structuredClone(active),calls=0,outputs=0,extra=false;
  const mutations:string[]=[];
  page.on('request',req=>{if(req.method()!=='GET')mutations.push(req.url())});
  await page.route('**/api/v1/queue',route=>{
   calls++;
   return route.fulfill({json:{checked_at:now/1000,workflow_runs:[run],hosts:[{id:'fixture',name:'Studio',connection_revision:'fixture',items:agents}]}});
  });
  const folder=mkdtempSync(join(dir,'capture-'));
  const outFile=join(folder,active.workflow.id+'.output.json');
  const saved=()=>JSON.parse(readFileSync(outFile,'utf8'));
  const captureProcess=spawn(resolve('../target/debug/examples/workflow_output'),[folder,active.workflow.id]);
  const append=(stream:string,text:string)=>captureProcess.stdin.write(JSON.stringify({stream,text})+'\n');
  const lines=[
   {stream:'stdout',text:'[snapshot]  Loaded 2 targets'},
   {stream:'stdout',text:'[normalize]  sample-a   ·   1 of 2'},
   {stream:'stderr',text:'[checks]  Review changed since the previous run'},
  ];
  for(const line of lines)append(line.stream,line.text+'\n');
  await expect.poll(()=>{try{return saved().lines.length}catch{return 0}}).toBe(3);
  await page.route('**/api/v1/schedules/*/runs/*/output',route=>{
   expect(route.request().url()).toContain(schedule+'/runs/'+active.workflow.id+'/output');
   if(!extra){outputs++;return route.fulfill({json:saved()})}
   outputs++;
   return route.fulfill({json:{id:active.workflow.id,lines:[...lines,
    {stream:'stdout',text:'<a href="https://example.invalid/">sample-a</a>'},
    {stream:'stderr',text:'Authorization: Bearer PRIVATE_CANARY'},
    ...Array.from({length:410},()=>({stream:'stdout',text:'abc '.repeat(30)}))],sealed:false,truncated:false}});
  });
  const capture=async(name:string)=>page.screenshot({path:resolve('../.local/0269/'+name+'-'+width+'.png')});
  await page.goto(base+'/#/queue');
  const card=page.locator('.workflow-card'),symbol=page.locator('.workflow-symbol');
  await expect(card).toContainText('1 / 2 targets');
  await expect(card).toContainText('Last run · Quiet');
  await expect(page.locator('.queue-card')).toHaveCount(3);
  expect(outputs).toBe(0);
  await capture('agents');
  await card.click();
  const view=page.locator('.workflow-view'),log=view.getByRole('log');
  await expect(log.locator('.stderr')).toContainText('Review changed');
  await expect(page.locator('#queue-pane .agent-composer:visible,#queue-pane .queue-details-button:visible')).toHaveCount(0);
  await expect(view.locator('input,textarea,a,[contenteditable],.agent-approval')).toHaveCount(0);
  await expect(view.getByRole('button')).toHaveCount(1);
  append('stderr','Authoriz');
  append('stderr','ation: Bearer PRIVATE_CANARY\n');
  append('stdout','[normalize]  sample-b   ·   merged\n');
  await expect.poll(()=>saved().lines.length).toBe(5);
  expect(readFileSync(outFile,'utf8')).not.toContain('PRIVATE_CANARY');
  await page.clock.fastForward(1000);
  await expect(log).toContainText('sample-b');
  await expect(log).toContainText('[redacted]');
  await capture('output');
  extra=true;
  await page.clock.fastForward(1000);
  await expect(log).toContainText('Output capped');
  await expect(log).toContainText('[redacted]');
  await expect(log).not.toContainText('PRIVATE_CANARY');
  await expect(log.locator('a')).toHaveCount(0);
  await expect(log).toContainText('<a href=');
  expect(await log.locator('div').count()).toBeLessThan(280);
  await view.getByText('Close').click();
  extra=false;
  await page.locator('#show-command').click();
  await expect(symbol).toBeVisible();
  await expect(symbol.locator('circle')).toHaveCount(6);
  const lit=()=>symbol.locator('circle[fill=white]').getAttribute('transform');
  expect(await lit()).toBe('rotate(120)');
  const widthPx=await symbol.locator('svg').evaluate(e=>e.getBoundingClientRect().width);
  expect(widthPx).toBeGreaterThanOrEqual(24);
  await page.waitForTimeout(250);
  await capture('orbit');
  async function refresh(){
   const before=calls;
   if(width===390&&run.ended==null)await page.clock.fastForward(6100);
   else await page.locator('.cmd-bar').getByText('Refresh',{exact:true}).evaluate((button:HTMLButtonElement)=>button.click());
   await expect.poll(()=>calls).toBeGreaterThan(before);
  }
  run={...run,sequence:2,complete:2};
  await refresh();
  await expect(card).toContainText('2 / 2 targets');
  expect(await lit()).toBe('rotate(120)');
  run={...run,sequence:3,step:'Publish',step_index:3};
  await refresh();
  await expect.poll(lit).toBe('rotate(180)');
  await symbol.focus();await page.keyboard.press('Enter');
  await expect(view).toBeVisible();
  await expect(view.locator('textarea,input')).toHaveCount(0);
  await view.getByText('Close').click();
  await page.clock.pauseAt(new Date(now+60000));
  const ended=await page.evaluate(()=>Date.now()/1000);
  append('stdout','[publish]  2/2 targets complete\n');
  captureProcess.stdin.end();
  await expect.poll(()=>saved().sealed).toBeTruthy();
  run={...run,...replay[1],sequence:4,ended};
  await refresh();
  await expect(card).toContainText('Exception');
  await page.clock.fastForward(29500);
  await expect(symbol).toHaveCSS('opacity','1');
  await page.clock.fastForward(1750);
  const opacity=await symbol.evaluate(e=>Number(getComputedStyle(e).opacity));
  expect(opacity).toBeCloseTo(.5,1);
  expect(await card.evaluate(e=>Number(getComputedStyle(e).opacity))).toEqual(opacity);
  await page.clock.fastForward(1400);
  await expect(symbol).toHaveCount(0);
  await expect(card).toHaveCount(0);
  run={...run,...replay[0],sequence:5,ended:await page.evaluate(()=>Date.now()/1000)};
  await refresh();
  await expect(card).toContainText('Quiet');
  await page.clock.fastForward(1250);
  expect(await symbol.evaluate(e=>Number(getComputedStyle(e).opacity))).toBeCloseTo(.5,1);
  await page.clock.fastForward(1500);
  await expect(card).toHaveCount(0);
  await expect(symbol).toHaveCount(0);
  await page.clock.resume();
  await page.route('**/api/v1/schedules',r=>r.fulfill({json:[{id:schedule,title,latest_run:run,timing:{kind:'cron',expression:'5 * * * *',timezone:'America/New_York'}}]}));
  await page.route('**/api/v1/schedules/*/runs',r=>r.fulfill({json:[{...replay[1],started:active.started,ended}]}));
  if(width===390)await page.getByRole('button',{name:'Workspaces',exact:true}).click();
  await page.locator('#show-schedules').click();
  await page.getByRole('button',{name:'Run history'}).click();
  await page.locator('.schedule-history').getByRole('button',{name:'Console & digest'}).click();
  await expect(view).toContainText('review edited');
  await expect(log).toContainText('Review changed');
  await expect(log).toContainText('2/2 targets complete');
  await expect(log).not.toContainText('PRIVATE_CANARY');
  await capture('receipt');
  expect(mutations.filter(m=>/agent|approval|schedule|wake|decision/.test(m))).toEqual([]);
 });
}

for(const width of [1440,390]){
 test('mixed schedule kinds and read-only watch details '+width,async({page})=>{
  await page.setViewportSize({width,height:width===390?844:900});
  const timing={kind:'cron',expression:'5 * * * *',timezone:'America/New_York'};
  const targets=Object.fromEntries(Array.from({length:9},(_,i)=>['pr-'+(100+i),200+i]));
  const execution={kind:'workflow',fallback:'fallback',profile:'pr-watch',revision:1,notify:'exceptions',targets};
  const digest=Object.entries(targets).map(([target,ticket],i)=>({target,ticket,
   changes:i===1?['head_changed']:[],exceptions:i===0?['changes_requested']:[],gaps:i===2?['reviews']:[],
   current:{state:'open',checks:'passed',head:'f3aaca89',review_decision:i?'review_required':'changes_requested'},
   source:'https://github.com/example/sample/pull/100',activity:i?[]:[{key:'review/42/100',author:'demo',gist:'Review · approved · f3aaca8',at:active.started-500}],
   reviewers:{demo:{latest:{verdict:'approved',head:'f3aaca89'}}}}));
  const run={...active,phase:'partial',due:active.started,ended:active.started+10,workflow:{...active.workflow,digest}};
  const fallback={id:'fallback',title,timing,enabled:false,provider:'pi',model:'GLM',host:'workstation',prompt:'Check the watched pull requests and report changes.',latest_run:{phase:'finished',close_status:'closed',due:active.started-3600}};
  await page.route('**/api/v1/schedules',r=>r.fulfill({json:[fallback,{id:schedule,title,timing,execution,enabled:true,host:'workstation',next_at:active.started+3600,latest_run:run}]}));
  await page.route('**/api/v1/schedules/*/runs/*/output',r=>r.fulfill({json:{id:run.workflow.id,lines:[{stream:'stdout',text:'9 targets checked · 1 incomplete review history'}],sealed:true}}));
  await page.goto(base+'/#/schedules');
  const rows=page.locator('.schedule-row'),wf=rows.first();
  await expect(wf).toContainText('Markov');
  await expect(wf).toContainText('9 targets');
  await expect(wf).toContainText('1 exception · 1 coverage gap · 1 routine');
  await expect(wf.getByRole('button',{name:/Pause|Run now|Retire|Open agent/})).toHaveCount(0);
  await expect(rows.last()).toContainText('Agent · pi');
  await expect(rows.last()).toContainText('Paused fallback');
  await expect(rows.last().getByText('Run now…')).toHaveCount(0);
  await rows.last().getByText('Edit',{exact:true}).click();
  const fallbackEditor=page.getByRole('dialog',{name:'Schedule editor'});
  await expect(fallbackEditor.getByLabel('Enabled',{exact:false})).toBeDisabled();
  await expect(fallbackEditor.getByLabel('Machine')).toBeDisabled();
  await expect(fallbackEditor.getByLabel('Prompt for each new agent')).toHaveValue(fallback.prompt);
  await fallbackEditor.getByText('Cancel').click();
  expect(await page.locator('#schedules-pane').evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
  const snap=(name:string)=>page.screenshot({path:resolve('../.local/0280/'+name+'-'+width+'.png')});
  await snap('list');
  await wf.getByText('Watch list').click();
  await expect(wf).toContainText('pr-108 · CC-208');
  await wf.getByRole('button',{name:'Console & digest'}).click();
  const view=page.locator('.workflow-view:visible');
  await expect(view).toContainText('demo · Review · approved');
  await expect(view.getByRole('link',{name:'View review'})).toHaveAttribute('href','https://github.com/example/sample/pull/100#pullrequestreview-42');
  await view.locator('summary').first().click();
  await expect(view).toContainText('demo · approved @ f3aaca89');
  await snap('digest');
 });
}
