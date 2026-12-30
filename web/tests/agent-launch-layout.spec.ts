import {test,expect} from '@playwright/test';
import {mkdtempSync,writeFileSync,rmSync}from'node:fs';import{tmpdir}from'node:os';import{join,resolve}from'node:path';import{spawn,type ChildProcess}from'node:child_process';import{createServer}from'node:net';
let base:string,dir:string,backend:ChildProcess;const project='/home/developer/workspace/organization/long-project-name/feature-worktree';
test.beforeAll(async()=>{dir=mkdtempSync(join(tmpdir(),'cc-launch-layout-'));writeFileSync(join(dir,'config'),'hosts = []\n');const server=createServer();const port=await new Promise<number>(r=>server.listen(0,'127.0.0.1',()=>r((server.address()as any).port)));await new Promise<void>(r=>server.close(()=>r()));base=`http://127.0.0.1:${port}`;backend=spawn(resolve(process.env.CC_BINARY||'../target/debug/command-center'),['--listen',base.slice(7),'--config',join(dir,'config'),'--web-dir',resolve(process.env.CC_WEB_DIR||'dist-next')],{stdio:'ignore'});await expect.poll(async()=>{try{return(await fetch(base+'/api/v1/health')).status}catch{return 0;}}).toBe(200);});
test.afterAll(async()=>{if(backend&&backend.exitCode===null){const exit=new Promise<void>(r=>backend.once('exit',()=>r()));backend.kill('SIGTERM');await exit;}rmSync(dir,{recursive:true,force:true});});
async function open(page:any){const writes:string[]=[],prepares:any[]=[];page.on('request',(r:any)=>{if(r.method()!=='GET')writes.push(r.url());});await page.route('**/api/v1/events/hosts',r=>r.fulfill({contentType:'text/event-stream',body:'event: hosts\ndata: {"hosts":[{"id":"local","name":"Laptop","connection_revision":"connection"}]}\n\n'}));await page.route('**/api/v1/hosts',r=>r.fulfill({json:[{id:'local',name:'Laptop',connection_revision:'connection'}]}));await page.route('**/api/v1/queue',r=>r.fulfill({json:{hosts:[],checked_at:Date.now()/1000}}));await page.route('**/api/v1/agents/outbox',r=>r.fulfill({json:{entries:[]}}));await page.route('**/projects',r=>r.fulfill({json:{revision:'projects',connection_revision:'connection',projects:[{path:project,name:'Feature project',pinned:true}]}}));await page.route('**/inventory',r=>r.fulfill({json:{sessions:[{id:'$1',name:'work'}]}}));await page.route('**/agents/launch-options?*',r=>{const q=new URL(r.request().url()).searchParams;prepares.push(Object.fromEntries(q));return r.fulfill({json:{token:'00000000-0000-4000-8000-000000000001',launch_id:'00000000-0000-4000-8000-000000000002',endpoint:'a'.repeat(64),project:q.get('path'),provider:q.get('provider'),model:q.get('model')||null,python_venv:q.get('python_venv')||null,approval_policy:q.get('approval_policy')||null,pre_trust:q.get('pre_trust')==='true',conversations:[]}});});await page.goto(base+'/#/queue');await page.getByRole('button',{name:'Start agent',exact:true}).click();const modal=page.getByRole('dialog',{name:'Start an agent',exact:true});await expect(modal.getByRole('button',{name:'Start Codex',exact:true})).toBeEnabled();return{modal,writes,prepares};}
for(const [width,height]of [[1440,900],[1366,768],[393,852],[844,390]])test(`launcher keeps actions and choices reachable at ${width}x${height}`,async({page})=>{await page.setViewportSize({width,height});const {modal,writes}=await open(page);const footer=modal.locator('.launcher-footer'),start=modal.getByRole('button',{name:'Start Codex',exact:true}),bounds=await footer.boundingBox();expect(bounds!.y+bounds!.height).toBeLessThanOrEqual(height-7);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await expect(modal.getByLabel('Project directory',{exact:true})).toBeHidden();await expect(modal.getByLabel('Resolved directory',{exact:true})).toContainText(project);await expect(modal.locator('.launcher-environment')).not.toHaveAttribute('open','');await expect(modal.locator('.launcher-permissions')).toContainText('trust off');await page.screenshot({path:`../test-results/compact-agent-launch-initial-${width}x${height}.png`});const prompt=modal.getByLabel('Initial prompt',{exact:true});await prompt.fill('Preserve this prompt');await modal.locator('.launcher-environment>summary').click();await modal.getByLabel('Python venv',{exact:true}).fill('.venv');await expect(modal.getByRole('button',{name:'Start Codex',exact:true})).toBeDisabled();const expandedBounds=await footer.boundingBox();expect(expandedBounds!.y+expandedBounds!.height).toBeLessThanOrEqual(height-7);await modal.locator('.launcher-body').evaluate(e=>e.scrollTop=e.scrollHeight);expect(await footer.boundingBox()).toEqual(expandedBounds);await expect(prompt).toHaveValue('Preserve this prompt');await modal.getByRole('button',{name:'Check project',exact:true}).click();await expect(start).toBeEnabled();await page.screenshot({path:`../test-results/compact-agent-launch-${width}x${height}.png`});await modal.getByRole('button',{name:'Close launch dialog',exact:true}).click();await expect(modal).toBeHidden();expect(writes).toEqual([]);});
test('mode changes clear native readiness and retain explicit trust/destination choices',async({page})=>{const {modal,prepares,writes}=await open(page);await modal.locator('.launcher-permissions>summary').click();const trust=modal.getByLabel('Trust exact directory for this launch',{exact:true});await expect(trust).not.toBeChecked();await trust.check();await expect(modal.locator('.launcher-permissions>summary')).toContainText('trust ON');await expect(modal.getByRole('button',{name:'Start Codex',exact:true})).toBeDisabled();await modal.getByRole('button',{name:'Check project',exact:true}).click();expect(prepares.at(-1).pre_trust).toBe('true');await expect(modal.getByRole('status')).toContainText('PRE-TRUST');const check=await trust.boundingBox(),label=await trust.locator('..').boundingBox();expect(check!.x-label!.x).toBeLessThan(10);await modal.getByLabel('Agent connection protocol').selectOption('acp');await expect(modal.getByRole('status')).not.toContainText('Codex');await expect(modal.getByRole('status')).toContainText('Claude ACP');await expect(modal.locator('.launcher-option-groups')).toBeHidden();await modal.getByLabel('Agent connection protocol').selectOption('native');await expect(trust).not.toBeChecked();await modal.locator('.launcher-session>summary').click();await modal.getByLabel('Agent tmux destination').selectOption('named');await modal.getByLabel('Named tmux session',{exact:true}).fill('work');await modal.getByRole('button',{name:'Check project',exact:true}).click();expect(prepares.at(-1).target_session_name).toBe('work');expect(writes).toEqual([]);});
test('keyboard options and manual directory remain usable when resizing to phone',async({page})=>{
 const {modal,writes}=await open(page);
 await expect(modal.getByLabel('Agent machine')).toBeFocused();
 const model=modal.getByLabel('Agent model');
 await expect(model).toHaveAttribute('aria-describedby','agent-launch-model-help');
 await expect(model.locator('..')).toContainText('Blank uses the harness default.');
 await modal.getByLabel('Agent project').selectOption('');
 const directory=modal.getByLabel('Project directory',{exact:true});
 await expect(directory).toBeEditable();await directory.fill('/tmp/manual-project');
 await modal.getByRole('button',{name:'Check project',exact:true}).click();
 await expect(modal.getByLabel('Resolved directory')).toContainText('/tmp/manual-project');
 const prompt=modal.getByLabel('Initial prompt',{exact:true});await prompt.fill('Keep my draft across viewport changes');
 const summary=modal.locator('.launcher-session>summary');await summary.focus();await page.keyboard.press('Enter');
 await expect(modal.locator('.launcher-session')).toHaveAttribute('open','');
 await page.setViewportSize({width:393,height:650});await expect(prompt).toHaveValue('Keep my draft across viewport changes');
 const start=await modal.getByRole('button',{name:'Start Codex',exact:true}).boundingBox();expect(start!.y+start!.height).toBeLessThanOrEqual(643);
 await page.keyboard.press('Escape');await expect(modal).toBeHidden();expect(writes).toEqual([]);
});

for(const [width,height] of [[1440,900],[390,844],[320,640],[844,390]])test.describe('launcher permissions '+width,()=>{
 test.use({viewport:{width,height},hasTouch:width<900,isMobile:width<900});
 test('footer opens permissions without changing grants or launching',async({page})=>{
  const {modal,writes,prepares}=await open(page);
  const shortcut=modal.getByRole('button',{name:/Review launch permissions/});
  const policy=modal.getByLabel('Codex approval policy',{exact:true});
  const trust=modal.getByLabel('Trust exact directory for this launch',{exact:true});
  const provider=modal.getByLabel('Agent provider',{exact:true});
  const start=modal.getByRole('button',{name:'Start Codex',exact:true});
  await expect(shortcut).toBeInViewport({ratio:1});
  await expect(shortcut).toContainText('Default');
  await expect(start).toBeInViewport({ratio:1});
  const previous=prepares.length;
  if(width>900){await shortcut.focus();await page.keyboard.press('Enter');}
  else await shortcut.tap();
  await expect(modal.locator('.launcher-permissions>summary')).toBeFocused();
  await expect(modal.locator('.launcher-permissions>summary')).toBeInViewport();
  await expect(trust).not.toBeChecked();
  expect(prepares.length).toBe(previous);
  await policy.selectOption('approve-for-me');
  await expect(start).toBeEnabled();
  await expect(shortcut).toContainText('Auto review · Trust off');
  await trust.check();
  await expect(shortcut).toContainText('Auto review · Trust on');
  await expect(start).toBeDisabled();
  await modal.getByRole('button',{name:'Check project',exact:true}).click();
  await expect(start).toBeEnabled();
  await expect(modal.getByRole('status')).toContainText('PRE-TRUST: '+project);
  await expect(start).toBeInViewport({ratio:1});
  expect(await modal.evaluate((d:HTMLElement)=>d.scrollWidth-d.clientWidth)).toBeLessThanOrEqual(1);
  await provider.selectOption('claude');
  await expect(shortcut).toContainText('Default');
  await expect(policy).toBeHidden();
  await expect(trust).not.toBeChecked();
  await provider.selectOption('pi');
  await expect(shortcut).toBeHidden();
  await provider.selectOption('codex');
  await modal.getByLabel('Agent connection protocol').selectOption('acp');
  await expect(shortcut).toBeHidden();
  expect(writes).toEqual([]);
 });
});
