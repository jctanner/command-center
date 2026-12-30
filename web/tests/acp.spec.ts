import {answerPrompt} from './ui-prompt';
import {test,expect} from '@playwright/test';
import {mkdtempSync,mkdirSync,writeFileSync,copyFileSync,chmodSync,rmSync,readFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {spawn,spawnSync,type ChildProcess} from 'node:child_process';import {createServer} from 'node:net';
let dir:string,base:string,backend:ChildProcess,socket:string;
function tmux(...args:string[]){const p=spawnSync('tmux',['-S',socket,...args],{encoding:'utf8'});if(p.status!==0)throw Error(p.stderr);return p.stdout.trim();}
test.beforeAll(async()=>{
 dir=mkdtempSync(join(tmpdir(),'cc-acp-browser-'));socket=join(dir,'tmux.sock');const bin=join(dir,'bin');mkdirSync(bin);copyFileSync(resolve('../tests/fixtures/fake-acp-agent.py'),join(bin,'claude-agent-acp'));chmodSync(join(bin,'claude-agent-acp'),0o700);copyFileSync(join(bin,'claude-agent-acp'),join(bin,'codex-acp'));chmodSync(join(bin,'codex-acp'),0o700);
 copyFileSync(join(bin,'claude-agent-acp'),join(bin,'goose'));chmodSync(join(bin,'goose'),0o700);
 const config=join(dir,'config.toml');writeFileSync(config,`[[hosts]]\nid="local"\nname="ACP fixture"\nsocket=${JSON.stringify(socket)}\n`);
 const s=createServer();const port=await new Promise<number>(r=>s.listen(0,'127.0.0.1',()=>r((s.address()as {port:number}).port)));await new Promise<void>(r=>s.close(()=>r()));base=`http://127.0.0.1:${port}`;
 backend=spawn(resolve(process.env.CC_BINARY||'../target/debug/command-center'),['--listen',`127.0.0.1:${port}`,'--config',config,'--web-dir',resolve(process.env.CC_WEB_DIR||'dist-next')],{env:{...process.env,HOME:dir,PATH:bin+':'+process.env.PATH},stdio:'ignore'});
 await expect.poll(async()=>{try{return(await fetch(base+'/api/v1/health')).status}catch{return 0;}}).toBe(200);
});
test.afterAll(async()=>{try{tmux('send-keys','-t','cc-acp-'+broker,'-l','/quit');tmux('send-keys','-t','cc-acp-'+broker,'Enter');}catch{}backend?.kill('SIGTERM');if(socket)spawnSync('tmux',['-S',socket,'kill-server']);if(dir)rmSync(dir,{recursive:true,force:true});});
let broker:string;

for(const provider of ['claude','codex','goose'])for(const width of [1440,393])test(`${provider} ACP launches directly into regular cards and chat at ${width}px`,async({page})=>{
 let sockets=0;const errors:string[]=[];page.on('websocket',()=>sockets++);page.on('pageerror',e=>errors.push(e.message));await page.setViewportSize({width,height:850});await page.goto(base+'/#/queue');
 await page.getByRole('button',{name:'Start agent',exact:true}).click();const launcher=page.getByRole('dialog',{name:'Start an agent',exact:true});await expect(launcher.getByLabel('Agent connection protocol')).toHaveValue('native');await launcher.getByLabel('Agent connection protocol').selectOption(provider==='goose'?'acp-goose-host':provider==='codex'?'acp-codex':'acp');await launcher.getByLabel('Project directory',{exact:true}).fill(dir);await launcher.getByLabel('Initial prompt',{exact:true}).fill('initial hello');await expect(launcher.getByRole('button',{name:'Check project',exact:true})).toBeHidden();
 const launched=page.waitForResponse(r=>r.url().endsWith('/acp/start')&&r.request().method()==='POST');await launcher.getByRole('button',{name:`Start ${provider==='goose'?'Goose':provider==='codex'?'Codex':'Claude'} (ACP)`,exact:true}).click();const launch=await(await launched).json();broker=launch.broker;expect(launch.provider).toBe(provider);await expect.poll(async()=>{const queue=await(await fetch(base+'/api/v1/queue')).json();return queue.hosts[0].items.find((item:any)=>item.acp?.broker===broker)?.agent;},{timeout:15000}).toBe(provider);
 await expect(launcher).toBeHidden({timeout:20000});const card=page.locator('.queue-card').filter({hasText:'ACP'}).first();if(width>900){await expect(card).toBeVisible();await card.click();}else await expect(card).toHaveCount(1);const chat=page.locator('.acp-integrated-chat');await expect(chat.getByLabel('ACP conversation messages')).toContainText('initial hello');await expect(chat.getByLabel('ACP conversation messages')).toContainText('Fixture reply');await expect(chat.getByRole('status').first()).toContainText('Ready');
 if(provider==='claude'){
  if(width===1440){
   const review='**/agents/connection-mode?*';
   await page.route(review,r=>r.fulfill({json:{id:launch.broker,state:'prepared',provider:'claude',session:'saved-session-fixture',project:dir,mode:'acp_restart',command:['ACP session/load'],legacy_failed_recovery:true}}));
   await page.getByRole('button',{name:'Details',exact:true}).click();
   const details=page.getByRole('dialog',{name:'Agent details',exact:true});
   await details.getByRole('button',{name:'Restart & update broker…'}).click();
   const recover=page.getByRole('button',{name:'Recover saved session',exact:true});
   await expect(recover).toBeVisible();
   const dialog=page.locator('dialog[open]').filter({has:recover});
   await expect(dialog).toContainText('saved-session-fixture');
   await expect(dialog).toContainText('Nothing is replayed');
   await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
   if(await details.isVisible())await details.getByRole('button',{name:'Close details'}).click();
   await page.unroute(review);
  }
  const user=chat.locator('.agent-message.user').first(), assistant=chat.locator('.agent-message.assistant').first();
  const themeBackground=await user.evaluate(e=>getComputedStyle(e).backgroundColor), assistantBackground=await assistant.evaluate(e=>getComputedStyle(e).backgroundColor);
  const details=page.getByRole('button',{name:'Details',exact:true}), cardEditor=page.getByRole('dialog',{name:'Edit agent card'});
  const edit=async()=>{const button=page.getByRole('button',{name:'Edit card',exact:true});if(!await button.isVisible())await details.click();await button.click();await expect(cardEditor.getByRole('button',{name:'Save card'})).toBeEnabled();};
  await edit();const tint=cardEditor.getByLabel('Use card color in chat');await expect(tint).toBeChecked();
  await cardEditor.getByLabel('Agent card color').fill('#ff385c');
  await cardEditor.getByRole('button',{name:'Save card'}).click();await expect(cardEditor).toBeHidden();
  await expect(user).not.toHaveCSS('background-color',themeBackground);await expect(assistant).toHaveCSS('background-color',assistantBackground);
  await edit();await tint.uncheck();await cardEditor.getByRole('button',{name:'Save card'}).click();await expect(cardEditor).toBeHidden();
  await expect(user).toHaveCSS('background-color',themeBackground);
  await edit();await expect(tint).not.toBeChecked();await cardEditor.getByRole('button',{name:'Cancel'}).click();
  const closeDetails=page.getByRole('button',{name:'Close details'});if(await closeDetails.isVisible())await closeDetails.click();else if(await chat.getByRole('button',{name:'Edit card',exact:true}).isVisible())await details.click();
 }

 const input=chat.getByRole('textbox',{name:'Message to ACP agent'});
 await input.fill('!pwd');await expect(chat.locator('.acp-command-hint')).toContainText('does not expose native harness shell commands');await expect(chat.getByRole('button',{name:'Harness command unavailable',exact:true})).toBeDisabled();let accidental=0;const watch=(r:any)=>{if(r.method()==='POST'&&/\/acp\/[0-9a-f-]+$/.test(r.url()))accidental++;};page.on('request',watch);await input.press('Enter');await expect(input).toHaveValue('!pwd');expect(accidental).toBe(0);page.off('request',watch);await input.fill('');await expect(chat.locator('.acp-command-hint')).toBeHidden();
 if(width===1440){
  await expect(page.locator('.queue-chat-tabbar .queue-chat-header')).toBeVisible();await expect(chat.locator('.queue-chat-header')).toHaveCount(0);
  const details=page.getByRole('button',{name:'Details',exact:true});const modal=page.getByRole('dialog',{name:'Agent details',exact:true});
  await input.fill('unsent draft');const before=await chat.getByLabel('ACP conversation messages').boundingBox();await details.click();await expect(modal).toBeVisible();await expect(modal.getByRole('button',{name:'Close details'})).toBeFocused();expect(await chat.getByLabel('ACP conversation messages').boundingBox()).toEqual(before);await expect(modal.getByRole('button',{name:'Edit card',exact:true})).toBeVisible();await page.screenshot({path:`../test-results/agent-details-${provider}-desktop.png`});
  await page.keyboard.press('Escape');await expect(modal).toBeHidden();await expect(details).toBeFocused();await expect(input).toHaveValue('unsent draft');
  await details.click();await modal.getByRole('button',{name:'Close details'}).click();await expect(details).toBeFocused();
  await details.click();await page.setViewportSize({width:393,height:850});await expect(chat.locator('.queue-chat-header')).toBeVisible();await expect(modal).toBeHidden();await details.click();await expect(chat.getByRole('button',{name:'Edit card',exact:true})).toBeVisible();await expect(modal).toBeHidden();await details.click();await page.setViewportSize({width,height:850});await input.fill('');
 }
 if(width===393){
  const details=page.getByRole('button',{name:'Details',exact:true});const header=await chat.locator('.queue-chat-header').boundingBox();const button=await details.boundingBox();const title=await chat.locator('.queue-chat-header h2').boundingBox();expect(button!.y).toBeGreaterThanOrEqual(header!.y);expect(button!.y+button!.height).toBeLessThanOrEqual(header!.y+header!.height);expect(button!.x).toBeGreaterThanOrEqual(title!.x+title!.width);expect(button!.y).toBeLessThan(title!.y+title!.height);await details.click();await expect(chat.getByRole('button',{name:'Switch connection mode…',exact:true})).toBeVisible();await details.click();
  await expect(chat.getByRole('button',{name:'Cancel turn',exact:true})).toBeHidden();const form=chat.locator('.agent-composer');const bounds=await form.boundingBox();const send=await chat.getByRole('button',{name:'Send message',exact:true}).boundingBox();const field=await input.boundingBox();expect(bounds!.height).toBeLessThan(90);expect(send!.height).toBeGreaterThanOrEqual(44);expect(Math.abs(send!.y-field!.y)).toBeLessThan(8);
  await input.fill('line one\nline two\nline three\nline four');expect((await input.boundingBox())!.height).toBeGreaterThan(field!.height);await input.fill('');expect((await input.boundingBox())!.height).toBe(field!.height);await page.screenshot({path:`../test-results/acp-compact-composer-${provider}.png`});
 }
 const postRoute=/\/acp\/[0-9a-f-]+$/;
 let attempts=0;
 await page.route(postRoute,route=>{
  if(route.request().method()!=='POST')return route.fallback();
  attempts++;
  return route.fulfill({status:409,json:{error:attempts===1?'Receipt capacity reached':'Unknown delivery result'}});
 });
 await input.fill('keep this draft');
 const submit=chat.getByRole('button',{name:'Send message',exact:true});
 await submit.click();
 await expect(chat.getByText(/Nothing was sent/)).toBeVisible();
 await expect(input).toHaveValue('keep this draft');
 await expect(submit).toBeEnabled();
 await expect(chat.getByText('Clear uncertain action after checking')).toBeHidden();
 expect(attempts).toBe(1);
 await submit.click();
 await expect(chat.getByText(/delivery may be uncertain/)).toBeVisible();
 const clearHold=chat.getByRole('button',{name:'Clear uncertain action after checking'});
 await expect(clearHold).toBeVisible();
 await expect(submit).toBeDisabled();
 await expect(clearHold).toHaveAttribute('type','button');
 await clearHold.click();await answerPrompt(page,true);
 await expect(submit).toBeEnabled();
 await expect(input).toHaveValue('keep this draft');
 expect(attempts).toBe(2);
 await page.unroute(postRoute);
 await input.fill('!pwd');await chat.getByRole('button',{name:'Run via CC broker',exact:true}).click();await expect(chat.getByLabel('ACP conversation messages')).toContainText(dir+'\n\n[Exit 0]');await expect(chat.locator('.agent-command-text')).toHaveCount(2);await input.fill('!printf \"<img src=x>\"; printf error >&2; exit 7');await chat.getByRole('button',{name:'Run via CC broker',exact:true}).click();await expect(chat.getByLabel('ACP conversation messages')).toContainText('[Exit 7]');await expect(chat.getByLabel('ACP conversation messages').locator('img')).toHaveCount(0);await input.fill('!pwd');const literalRequest=page.waitForRequest(r=>r.method()==='POST'&&r.postDataJSON()?.action==='prompt'&&r.postDataJSON()?.text==='!pwd');await chat.getByRole('button',{name:'Send as chat',exact:true}).click();expect((await literalRequest).postDataJSON().action).toBe('prompt');await expect(chat.getByRole('status').first()).toContainText('Ready');await input.fill('');await expect(chat.locator('.acp-command-hint')).toBeHidden();
 await input.fill('hello');const sent=page.waitForRequest(r=>/\/acp\/[0-9a-f-]+$/.test(r.url())&&r.method()==='POST');await chat.getByRole('button',{name:'Send message',exact:true}).click();const original=(await sent).postDataJSON();const endpoint=`${base}/api/v1/hosts/local/acp/${broker}`;const replay=await fetch(endpoint,{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify(original)});expect(replay.status).toBe(200);await expect(chat.getByRole('status').first()).toContainText('Ready');
 expect((await fetch(endpoint,{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({...original,instance:'00000000-0000-4000-8000-000000000001',id:'00000000-0000-4000-8000-000000000002'})})).status).toBe(409);
 await input.fill('permission');await chat.getByRole('button',{name:'Send message',exact:true}).click();await expect(chat.getByRole('heading',{name:'Fixture tool'})).toBeVisible();await expect(chat.getByRole('button',{name:'Cancel turn',exact:true})).toBeVisible();await chat.getByText('Original tool request',{exact:true}).click();await expect(chat.locator('.agent-approval')).toContainText('echo test');await chat.getByRole('button',{name:'Reject once (reject_once)',exact:true}).click();await expect(chat.locator('.agent-approval')).toBeHidden();
 await page.getByRole('button',{name:'Details',exact:true}).click();await chat.getByRole('button',{name:'Edit card',exact:true}).click();const editor=page.getByRole('dialog',{name:'Edit agent card',exact:true});await editor.getByLabel('Agent card name',{exact:true}).fill('My ACP agent');await editor.getByLabel('Pin agent card',{exact:true}).check();await editor.getByRole('button',{name:'Save card',exact:true}).click();await expect(editor).toBeHidden();await expect(card).toContainText('My ACP agent');
 await chat.getByRole('button',{name:'Create ticket',exact:true}).click();const ticket=page.getByRole('dialog',{name:/ticket/i});await expect(ticket).toBeVisible();await page.keyboard.press('Escape');
 tmux('send-keys','-t',launch.target.pane,'-l','from terminal');tmux('send-keys','-t',launch.target.pane,'Enter');await expect(chat.getByLabel('ACP conversation messages')).toContainText('from terminal');
 await page.reload();await expect(page.locator('.queue-card').filter({hasText:'My ACP agent'})).toBeVisible();await page.locator('.queue-card').filter({hasText:'My ACP agent'}).click();await expect(chat.getByLabel('ACP conversation messages')).toContainText('from terminal');
 expect(sockets).toBe(0);expect(errors).toEqual([]);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:`../test-results/acp-integrated-${provider}-${width}.png`});
 if(provider==='claude'&&width===1440){
  const multiline='multiline fixture\n  indented line\n\nlast line';
  await input.fill(multiline);
  const sent=page.waitForRequest(r=>/\/acp\/[0-9a-f-]+$/.test(r.url())&&r.method()==='POST');
  await input.press('Enter');
  expect((await sent).postDataJSON()).toMatchObject({text:multiline,human:true});
  const bubble=chat.locator('.agent-message.user').last();
  await expect(bubble.locator('div').first()).toHaveJSProperty('textContent',multiline);
  await expect(bubble.locator('div').first()).toHaveCSS('white-space','pre-wrap');
  await expect(bubble.locator('time')).toHaveAttribute('datetime',/Z$/);
  await expect(chat.locator('.agent-message.assistant').last().locator('time')).toHaveAttribute('datetime',/Z$/);
  await expect(input).toHaveValue('');
  await input.fill('my unsent draft');
  await input.press('ArrowUp');await expect(input).toHaveValue(multiline);
  await input.press('Control+End');await input.press('ArrowDown');await expect(input).toHaveValue('my unsent draft');
  await input.fill('fixture-legacy-limit');
  await chat.getByRole('button',{name:'Send message',exact:true}).click();
  await expect(chat.getByRole('status').filter({hasText:'Provider usage limit · resets 12pm (America/New_York)'})).toBeVisible();
  const limited=page.locator('.queue-card.selected');
  await expect(limited.locator('.agent-state')).toHaveText('Usage limited');
  await expect(limited).toContainText('resets 12pm (America/New_York)');
  await input.fill('fresh explicit prompt');
  await chat.getByRole('button',{name:'Send message',exact:true}).click();
  await expect(limited.locator('.agent-state')).toHaveText('Ready');
 }
 tmux('set-option','-w','-t',launch.target.window,'remain-on-exit','on');
 await page.getByRole('button',{name:'Details',exact:true}).click();await chat.getByRole('button',{name:'Close agent…',exact:true}).click();const closeReview=page.getByRole('dialog',{name:'Close ACP agent',exact:true});await expect(closeReview.getByRole('button',{name:'Cancel',exact:true})).toBeFocused();await closeReview.getByRole('button',{name:'Close agent',exact:true}).click();await expect(page.locator('.queue-card').filter({hasText:'My ACP agent'})).toHaveCount(0,{timeout:15000});expect(tmux('display-message','-p','-t',launch.target.pane,'#{pane_dead}')).toBe('1');
});

for(const provider of ['claude','codex','goose'])test(`${provider} lost ACP launch responses recover after reload without repeating launch or initial prompt`,async({page})=>{
 await page.route('**/projects',async route=>{await new Promise(resolve=>setTimeout(resolve,250));await route.continue();});
 let launches=0,drop=true;await page.route('**/acp/start',async route=>{launches++;const response=await route.fetch();const body=await response.json();broker=body.broker;if(drop){drop=false;await route.fulfill({status:502,json:{error:'Fixture lost response'}});}else await route.fulfill({response});});
 await page.setViewportSize({width:393,height:852});await page.goto(base+'/#/queue');await page.getByRole('button',{name:'Start agent',exact:true}).click();let launcher=page.getByRole('dialog',{name:'Start an agent',exact:true});await launcher.getByLabel('Agent connection protocol').selectOption(provider==='goose'?'acp-goose-host':provider==='codex'?'acp-codex':'acp');await launcher.getByLabel('Project directory',{exact:true}).fill(dir);await launcher.getByLabel('Initial prompt',{exact:true}).fill('only once initial');await launcher.getByRole('button',{name:`Start ${provider==='goose'?'Goose':provider==='codex'?'Codex':'Claude'} (ACP)`,exact:true}).click();await expect(launcher).toContainText('Use Check launch');await page.reload();await page.getByRole('button',{name:'Start agent',exact:true}).click();launcher=page.getByRole('dialog',{name:'Start an agent',exact:true});await launcher.getByRole('button',{name:'Check launch',exact:true}).click();await expect(launcher).toBeHidden({timeout:20000});const chat=page.locator('.acp-integrated-chat');await expect(chat.getByLabel('ACP conversation messages')).toContainText('only once initial');expect(launches).toBe(1);await expect(chat.locator('.agent-message.user')).toHaveCount(1);
 const host=(await(await fetch(base+'/api/v1/hosts')).json())[0];expect((await fetch(`${base}/api/v1/hosts/local/acp/${broker}?connection_revision=stale`)).status).toBe(409);
 await page.getByRole('button',{name:'Details',exact:true}).click();await chat.getByRole('button',{name:'Close agent…',exact:true}).click();const closeReview=page.getByRole('dialog',{name:'Close ACP agent',exact:true});await expect(closeReview.getByRole('button',{name:'Cancel',exact:true})).toBeFocused();await closeReview.getByRole('button',{name:'Close agent',exact:true}).click();await expect.poll(async()=>{const r=await fetch(`${base}/api/v1/hosts/local/acp?connection_revision=${host.connection_revision}`);const value=await r.json();return value.agents.find((a:any)=>a.broker===broker)?.state;}).toBe('unavailable');
});

test('switching to ACP invalidates a delayed native preparation without a separate prepare screen',async({page})=>{
 await page.route('**/agents/launch-options?*',async route=>{await new Promise(resolve=>setTimeout(resolve,1000));await route.fulfill({json:{provider:'codex',project:dir,conversations:[],executable:'/fixture/codex',token:'late-token'}}).catch(()=>{});});
 await page.goto(base+'/#/queue');await page.getByRole('button',{name:'Start agent',exact:true}).click();const launcher=page.getByRole('dialog',{name:'Start an agent',exact:true});await launcher.getByLabel('Project directory',{exact:true}).fill(dir);const checking=page.waitForRequest(r=>r.url().includes('/agents/launch-options?'));await launcher.getByRole('button',{name:'Check project',exact:true}).click();await checking;await launcher.getByLabel('Agent connection protocol').selectOption('acp');await expect(launcher).toBeVisible();await expect(launcher.getByRole('button',{name:'Start Claude (ACP)',exact:true})).toBeEnabled();await expect(launcher.getByRole('button',{name:'Check project',exact:true})).toBeHidden();await launcher.getByRole('button',{name:'Cancel',exact:true}).click();
});


for(const provider of ['claude','codex','goose'])test(`${provider} queues busy followups across mobile reload and cancels only queued input`,async({page})=>{
 let host=(await(await fetch(base+'/api/v1/hosts')).json())[0];
 const post=async(path:string,body:unknown)=>{const r=await fetch(base+path,{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify(body)});expect(r.status).toBe(200);return r.json();};
 const prepared=await post('/api/v1/hosts/local/acp/prepare',{connection_revision:host.connection_revision,path:dir,provider});const launched=await post('/api/v1/hosts/local/acp/start',{token:prepared.token});broker=launched.broker;
 await page.setViewportSize({width:393,height:852});await page.goto(base+'/#/queue');await page.locator('.queue-card').click();const chat=page.locator('.acp-integrated-chat');const input=chat.getByRole('textbox',{name:'Message to ACP agent'});const send=chat.getByRole('button',{name:'Send message',exact:true});await expect(chat.getByRole('status').first()).toContainText('Ready');
 let queuedSubmissions=0;await page.route(`**/acp/${broker}`,async route=>{const body=route.request().method()==='POST'?route.request().postDataJSON():null;if(route.request().method()==='POST'&&body?.action==='prompt'&&body.text==='queued followup'){queuedSubmissions++;const response=await route.fetch();expect(response.status()).toBe(200);await route.fulfill({status:502,json:{error:'Fixture lost queued acknowledgement'}});}else await route.continue();});
 await input.fill('hold');await send.click();await expect(chat.getByRole('status').first()).toContainText('working');await expect(chat.locator('.agent-message.user').filter({hasText:'hold'}).locator('.acp-message-delivery')).toHaveCount(0);await input.fill('queued followup');await expect(send).toBeEnabled();await send.click();const followup=chat.locator('.agent-message.user').filter({hasText:'queued followup'});await expect(followup).toHaveCount(1);await expect(followup).toContainText('Queued');
 await input.fill('cancel this followup');await send.click();const cancelled=chat.locator('.agent-message.user').filter({hasText:'cancel this followup'});await cancelled.getByRole('button',{name:'Cancel queued message',exact:true}).click();await expect(cancelled).toContainText('cancelled');
 const snapshot=async()=>{const r=await fetch(`${base}/api/v1/hosts/local/acp/${broker}?connection_revision=${host.connection_revision}`);expect(r.status).toBe(200);return r.json();};let data=await snapshot();expect(data.queued_prompts).toBe(1);expect(data.state).toBe('working');expect(data.messages.filter((m:any)=>m.role==='assistant')).toHaveLength(0);
 const stopped=new Promise<void>(resolve=>backend.once('exit',()=>resolve()));backend.kill('SIGTERM');await stopped;backend=spawn(resolve(process.env.CC_BINARY||'../target/debug/command-center'),['--listen',base.slice(7),'--config',join(dir,'config.toml'),'--web-dir',resolve(process.env.CC_WEB_DIR||'dist-next')],{env:{...process.env,HOME:dir,PATH:join(dir,'bin')+':'+process.env.PATH},stdio:'ignore'});await expect.poll(async()=>{try{return(await fetch(base+'/api/v1/health')).status}catch{return 0;}}).toBe(200);host=(await(await fetch(base+'/api/v1/hosts')).json())[0];
 await page.reload();await page.locator('.queue-card').click();await expect(followup).toContainText('Queued');await expect(followup).toHaveCount(1);await chat.getByRole('button',{name:'Cancel turn',exact:true}).click();await expect(chat.getByRole('status').first()).toContainText('Ready');await expect(followup.locator('.acp-message-delivery')).toHaveCount(0);await expect(chat.getByLabel('ACP conversation messages')).toContainText('Fixture reply');data=await snapshot();expect(queuedSubmissions).toBe(1);expect(data.queued_prompts).toBe(0);expect(data.messages.filter((m:any)=>m.role==='user'&&m.text==='queued followup')).toHaveLength(1);expect(data.receipts.some((r:any)=>r.state==='cancelled'&&r.kind==='prompt')).toBe(true);
 await input.fill('hold');await send.click();await expect(chat.getByRole('status').first()).toContainText('working');await input.fill('cancel on close');await send.click();await expect(chat.locator('.agent-message.user').filter({hasText:'cancel on close'})).toContainText('Queued');data=await snapshot();const closeQueued=data.messages.find((m:any)=>m.role==='user'&&m.text==='cancel on close').id;
 await page.getByRole('button',{name:'Details',exact:true}).click();await chat.getByRole('button',{name:'Close agent…',exact:true}).click();await page.getByRole('dialog',{name:'Close ACP agent',exact:true}).getByRole('button',{name:'Close agent',exact:true}).click();await expect.poll(async()=>{const r=await fetch(`${base}/api/v1/hosts/local/acp/${broker}/receipts?connection_revision=${host.connection_revision}&instance=${data.instance}`);const receipts=await r.json();return receipts.find((r:any)=>r.id===closeQueued)?.state;}).toBe('cancelled');
});


for(const provider of ['claude','codex','goose'])for(const width of [1440,393])test(`${provider} ACP usage updates reach card and chat without inventing totals at ${width}px`,async({page})=>{
 const host=(await(await fetch(base+'/api/v1/hosts')).json())[0];const post=async(path:string,body:unknown)=>{const r=await fetch(base+path,{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify(body)});expect(r.status).toBe(200);return r.json();};
 const prepared=await post('/api/v1/hosts/local/acp/prepare',{connection_revision:host.connection_revision,path:dir,provider});const started=await post('/api/v1/hosts/local/acp/start',{token:prepared.token});broker=started.broker;
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.setViewportSize({width,height:852});await page.goto(base+'/#/queue');const card=page.locator('.queue-card');await expect(card).toContainText('Usage unreported');await card.click();const chat=page.locator('.acp-integrated-chat');await expect(chat.getByRole('status').first()).toContainText('Ready');
 const input=chat.getByRole('textbox',{name:'Message to ACP agent'});const send=chat.getByRole('button',{name:'Send message',exact:true});await input.fill('usage');await send.click();await expect(chat.locator('.agent-token-summary')).toContainText('Context 142k / 400k (36%)');await expect(card).toContainText('Context 142k / 400k (36%)');
 const snapshot=async()=>{const r=await fetch(`${base}/api/v1/hosts/local/acp/${broker}?connection_revision=${host.connection_revision}`);expect(r.status).toBe(200);return r.json();};let data=await snapshot();expect(data.token_metrics.context.used).toBe(142000);expect(data.token_metrics.context.window).toBe(400000);expect(data.token_metrics.session.total).toBeNull();expect(data.token_metrics.source).toBe('acp_usage_update');expect(data.token_metrics.association).toBe('process');expect(data.token_metrics.instance).toBe(data.card_instance);expect(data.token_metrics.conversation).toBe(`acp:${broker}:${data.session_id}`);expect(data.usage.cost).toBeUndefined();
 const q=await(await fetch(base+'/api/v1/queue')).json();const item=q.hosts[0].items.find((i:any)=>i.acp?.broker===broker);expect(item.token_metrics.context.used).toBe(142000);expect(item.token_metrics.instance).toBe(item.attention.instance);
 await expect(chat.getByRole('status').first()).toContainText('Ready');await input.fill('compact-usage');await send.click();await expect(chat.locator('.agent-token-summary')).toContainText('Context 12k / 400k (3%)');await expect(card).toContainText('Context 12k / 400k (3%)');data=await snapshot();expect(data.token_metrics.context.used).toBe(12000);expect(data.token_metrics.session.total).toBeNull();expect(errors).toEqual([]);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 if(width===393){const observed=data.token_metrics.observed_at;await chat.getByRole('button',{name:'← Agents',exact:true}).click();await card.click();await expect(chat.locator('.agent-token-metrics')).toHaveAttribute('data-stale','false');expect((await snapshot()).token_metrics.observed_at).toBe(observed);}
 await page.screenshot({path:`../test-results/acp-usage-${provider}-${width}.png`});await post(`/api/v1/hosts/local/acp/${broker}`,{connection_revision:host.connection_revision,instance:data.instance,id:crypto.randomUUID(),action:'close'});
});

for(const provider of ['claude','codex','goose'])test(`${provider} local commands queue, recover without replay, cancel and close their own shell`,async({page})=>{
 const host=(await(await fetch(base+'/api/v1/hosts')).json())[0];
 const post=async(path:string,body:unknown)=>{const r=await fetch(base+path,{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify(body)});expect(r.status).toBe(200);return r.json();};
 const prepared=await post('/api/v1/hosts/local/acp/prepare',{connection_revision:host.connection_revision,path:dir,provider});const launch=await post('/api/v1/hosts/local/acp/start',{token:prepared.token});broker=launch.broker;
 const endpoint=`/api/v1/hosts/local/acp/${broker}`;const snapshot=async()=>await(await fetch(base+endpoint+'?connection_revision='+host.connection_revision)).json();
 await page.setViewportSize({width:393,height:852});await page.goto(base+'/#/queue');await page.locator('.queue-card').click();const chat=page.locator('.acp-integrated-chat');const input=chat.getByRole('textbox',{name:'Message to ACP agent'});await expect(chat.getByRole('status').first()).toContainText('Ready');
 await input.fill('hold');await chat.getByRole('button',{name:'Send message',exact:true}).click();await expect(chat.getByRole('status').first()).toContainText('working');
 const marker='once-'+broker;let submissions=0;await page.route(`**/acp/${broker}`,async route=>{const body=route.request().method()==='POST'?route.request().postDataJSON():null;if(body?.action==='local_command'&&body.text.includes(marker)){submissions++;const response=await route.fetch();expect(response.status()).toBe(200);await route.fulfill({status:502,json:{error:'Lost command acknowledgement fixture'}});}else await route.continue();});
 await input.fill('!echo x >> '+marker);await chat.getByRole('button',{name:'Run via CC broker',exact:true}).click();await expect(chat.locator('.agent-message.user').filter({hasText:marker})).toContainText('Queued');expect(existsSync(join(dir,marker))).toBe(false);
 await page.reload();await page.locator('.queue-card').click();await expect(chat.locator('.agent-message.user').filter({hasText:marker})).toHaveCount(1);await chat.getByRole('button',{name:'Cancel turn',exact:true}).click();await expect(chat.getByLabel('ACP conversation messages')).toContainText('[Exit 0]');expect(readFileSync(join(dir,marker),'utf8')).toBe('x\n');expect(submissions).toBe(1);
 await input.fill('!printf streaming; sleep 30');await chat.getByRole('button',{name:'Run via CC broker',exact:true}).click();await expect(chat.getByLabel('ACP conversation messages')).toContainText('streaming');await expect(chat.getByRole('status').first()).toContainText('CC broker command running');await chat.getByRole('button',{name:'Stop command',exact:true}).click();await expect(chat.getByLabel('ACP conversation messages')).toContainText('[Command cancelled]');await expect(chat.getByRole('status').first()).toContainText('Ready');
 const pidFile='pid-'+broker;await input.fill('!echo $$ > '+pidFile+'; sleep 30');await chat.getByRole('button',{name:'Run via CC broker',exact:true}).click();await expect.poll(()=>existsSync(join(dir,pidFile))).toBe(true);const shellPid=Number(readFileSync(join(dir,pidFile),'utf8').trim());
 await input.fill('!touch never-'+broker);await chat.getByRole('button',{name:'Run via CC broker',exact:true}).click();await expect(chat.locator('.agent-message.user').filter({hasText:'!touch never-'+broker})).toContainText('Queued');const data=await snapshot();const queued=data.messages.find((m:any)=>m.text==='!touch never-'+broker).id;const running=data.command_id;
 await page.getByRole('button',{name:'Details',exact:true}).click();await chat.getByRole('button',{name:'Close agent…',exact:true}).click();await page.getByRole('dialog',{name:'Close ACP agent',exact:true}).getByRole('button',{name:'Close agent',exact:true}).click();
 await expect.poll(async()=>{const receipts=await(await fetch(base+endpoint+'/receipts?'+new URLSearchParams({connection_revision:host.connection_revision,instance:data.instance}))).json();return receipts.find((r:any)=>r.id===queued)?.state;}).toBe('cancelled');
 const receipts=await(await fetch(base+endpoint+'/receipts?'+new URLSearchParams({connection_revision:host.connection_revision,instance:data.instance}))).json();expect(receipts.find((r:any)=>r.id===running)?.state).toBe('cancelled');expect(existsSync('/proc/'+shellPid)).toBe(false);expect(existsSync(join(dir,'never-'+broker))).toBe(false);
});

for(const width of [1440,393])test(`Codex negotiated native shell preserves context and bypasses broker shell at ${width}px`,async({page})=>{
 const flag=join(dir,'bin/enable-native-shell');writeFileSync(flag,'fixture');
 const host=(await(await fetch(base+'/api/v1/hosts')).json())[0];
 const post=async(path:string,body:any)=>{const r=await fetch(base+path,{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify(body)});expect(r.status).toBe(200);return r.json();};
 const prepared=await post('/api/v1/hosts/local/acp/prepare',{connection_revision:host.connection_revision,path:dir,provider:'codex'});const launched=await post('/api/v1/hosts/local/acp/start',{token:prepared.token});broker=launched.broker;
 const endpoint=`/api/v1/hosts/local/acp/${broker}`;const snapshot=async()=>await(await fetch(base+endpoint+'?connection_revision='+host.connection_revision)).json();await expect.poll(async()=>(await snapshot()).harness_commands).toBe(true);rmSync(flag);
 await page.setViewportSize({width,height:850});await page.goto(base+'/#/queue');await page.locator('.queue-card').filter({hasText:'ACP'}).click();const chat=page.locator('.acp-integrated-chat');const input=chat.getByRole('textbox',{name:'Message to ACP agent'});await expect(chat.getByRole('status').first()).toContainText('Ready');
 await input.fill('!pwd');await expect(chat.locator('.acp-command-hint')).toContainText('full account access');await expect(chat.locator('.acp-command-hint')).toContainText('recorded in the Codex conversation');const sent=page.waitForResponse(r=>r.url().endsWith(endpoint)&&r.request().method()==='POST');await input.press('Enter');const response=await sent;expect(response.request().postDataJSON()).toMatchObject({action:'harness_command',execution:'codex_native_full_access'});const receipt=await response.json();
 await expect(chat.getByLabel('ACP conversation messages')).toContainText('Native Codex output');await expect(chat.getByLabel('ACP conversation messages')).toContainText(dir);await expect(chat.getByLabel('ACP conversation messages')).toContainText('[Exit 0]');await expect(chat.getByLabel('ACP conversation messages')).not.toContainText('Fixture reply');let data=await snapshot();expect(data.receipts.find((r:any)=>r.id===receipt.id)).toMatchObject({execution:'codex_native_full_access',context_included:true,state:'completed'});
 const calls=()=>readFileSync(join(dir,'native-fixture-calls.jsonl'),'utf8').trim().split('\n').map(l=>JSON.parse(l));expect(calls().filter((r:any)=>r.params.requestId===receipt.id).map((r:any)=>r.method)).toEqual(['_cc/session/shell']);
 await page.reload();await page.locator('.queue-card').filter({hasText:'ACP'}).click();await expect(chat.getByLabel('ACP conversation messages')).toContainText('Native Codex output');expect(calls().filter((r:any)=>r.params.requestId===receipt.id)).toHaveLength(1);
 await input.fill('native-context');await chat.getByRole('button',{name:'Send message',exact:true}).click();await expect(chat.locator('.agent-message.assistant').last()).toContainText(dir);
 await input.fill('!hold-native');await chat.getByRole('button',{name:'Run in Codex',exact:true}).click();await expect(chat.getByRole('status').first()).toContainText('Codex native shell command running');await input.fill('!pwd');await chat.getByRole('button',{name:'Run in Codex',exact:true}).click();await expect(chat.locator('.agent-message.user').last()).toContainText('Queued');await chat.getByRole('button',{name:'Cancel turn',exact:true}).click();await expect(chat.getByRole('status').first()).toContainText('Ready');data=await snapshot();expect(data.receipts.some((r:any)=>r.kind==='harness_command'&&r.state==='cancelled')).toBe(true);expect(data.receipts.filter((r:any)=>r.kind==='harness_command'&&r.state==='completed')).toHaveLength(2);
 await post(endpoint,{connection_revision:host.connection_revision,instance:data.instance,id:crypto.randomUUID(),action:'close'});
});

for(const width of [1440,393])test(`Goose launcher selects only a reviewed container profile at ${width}px`,async({page})=>{
 const bodies:any[]=[];await page.route('**/acp/profiles?*',r=>r.fulfill({json:[{id:'goose-test',label:'Reviewed Goose',provider:'goose',image:'pinned',model:'provider/model',mode:'approve',workspace_root:'/managed/goose-workspaces',notice:'Scratch only'}]}));
 await page.route('**/acp/prepare',r=>{bodies.push(r.request().postDataJSON());return r.fulfill({status:400,json:{error:'Synthetic container preparation stopped; nothing launched'}});});
 await page.setViewportSize({width,height:852});await page.goto(base+'/#/queue');await page.getByRole('button',{name:'Start agent',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Start an agent',exact:true});await dialog.getByLabel('Agent connection protocol').selectOption('acp-goose');await expect(dialog.getByLabel('Goose container profile')).toHaveValue('goose-test');await expect(dialog).toContainText('Reviewed Goose');await expect(dialog).toContainText('Scratch root: /managed/goose-workspaces');await dialog.getByLabel('Project directory',{exact:true}).fill('/managed/goose-workspaces/test');await dialog.getByRole('button',{name:'Review container launch',exact:true}).click();await expect(dialog).toContainText('Synthetic container preparation stopped');expect(bodies).toHaveLength(1);expect(bodies[0]).toMatchObject({provider:'goose',container_profile:'goose-test',path:'/managed/goose-workspaces/test'});expect(Object.keys(bodies[0]).sort()).toEqual(['connection_revision','container_profile','path','provider']);expect(await dialog.evaluate(n=>n.scrollWidth<=n.clientWidth)).toBe(true);
 await dialog.getByLabel('Agent connection protocol').selectOption('native');await expect(dialog.getByLabel('Goose container profile')).toBeHidden();await expect(dialog.getByLabel('Agent provider',{exact:true})).not.toHaveValue('goose');
});

test('host Goose ACP restart preserves its exact session without container state',async()=>{
 const headers={Origin:base,'Content-Type':'application/json'};
 const post=(path:string,value:any)=>fetch(base+path,{method:'POST',headers,body:JSON.stringify(value)});
 const host=(await(await fetch(base+'/api/v1/hosts')).json())[0];
 const preparedResponse=await post('/api/v1/hosts/local/acp/prepare',{connection_revision:host.connection_revision,provider:'goose',path:dir});expect(preparedResponse.status).toBe(200);const prepared=await preparedResponse.json();expect(prepared.container_profile).toBeNull();expect(prepared.mode).toBe('approve');
 const startedResponse=await post('/api/v1/hosts/local/acp/start',{token:prepared.token});expect(startedResponse.status).toBe(200);const started=await startedResponse.json();broker=started.broker;
 let original:any;await expect.poll(async()=>{const q=await(await fetch(base+'/api/v1/queue')).json();original=q.hosts[0].items.find((i:any)=>i.acp?.broker===broker);return original?.activity.state;},{timeout:15000}).toBe('ready');
 const target={connection_revision:host.connection_revision,session:original.session,window:original.window,pane:original.pane,instance:original.attention.instance,broker,broker_instance:original.acp.instance,mode:'acp_restart'};
 const response=await fetch(base+'/api/v1/hosts/local/agents/connection-mode?'+new URLSearchParams(target));expect(response.status,await response.clone().text()).toBe(200);const restart=await response.json();expect(restart.container).toBeNull();expect(restart.session).toBe('20261118_1');expect((await post('/api/v1/hosts/local/agents/connection-mode',{id:restart.id})).status).toBe(200);
 await expect.poll(async()=>{const r=await fetch(base+'/api/v1/hosts/local/agents/connection-mode-status?id='+restart.id);return(await r.json()).state;},{timeout:20000}).toBe('complete');
 const snapshot=await(await fetch(`${base}/api/v1/hosts/local/acp/${restart.id}?connection_revision=${host.connection_revision}`)).json();expect(snapshot.container).toBeNull();expect(snapshot.session_id).toBe('20261118_1');expect(snapshot.local_commands).toBe(true);expect(snapshot.messages).toEqual([]);
});
