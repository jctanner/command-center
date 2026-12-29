import {test,expect} from '@playwright/test';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {spawn,type ChildProcess} from 'node:child_process';import {createServer} from 'node:net';
let dir:string,base:string,backend:ChildProcess;
test.beforeAll(async()=>{dir=mkdtempSync(join(tmpdir(),'cc-background-'));const config=join(dir,'config.toml');writeFileSync(config,'[[hosts]]\nid="remote"\nname="Download fixture"\nsocket='+JSON.stringify(join(dir,'tmux.sock'))+'\n');const s=createServer();const port=await new Promise<number>(r=>s.listen(0,'127.0.0.1',()=>r((s.address() as {port:number}).port)));await new Promise<void>(r=>s.close(()=>r()));base=`http://127.0.0.1:${port}`;backend=spawn(resolve(process.env.CC_BINARY||'../target/release/command-center'),['--listen',base.slice(7),'--config',config,'--web-dir',resolve(process.env.CC_WEB_DIR||'dist-next')],{env:{...process.env,HOME:dir},stdio:'ignore'});await expect.poll(async()=>{try{return(await fetch(base+'/api/v1/health')).status}catch{return 0}}).toBe(200);});
test.afterAll(async()=>{if(backend&&backend.exitCode===null){const exit=new Promise<void>(r=>backend.once('exit',()=>r()));backend.kill('SIGTERM');await exit;}if(dir)rmSync(dir,{recursive:true,force:true});});

async function fixture(page:any,{staleTarget=false,staleResponse=false,artifacts=false,acp=false,chatProject='/remote/project',contextMessages=undefined,expectedLinks=undefined,provider='codex',history=undefined}:any={}){
 const reads:any[]=[],traffic:string[]=[],writes:string[]=[];const hosts=[{id:'local',name:'Local machine',connection_revision:'rev-local',remote:false},{id:'remote',name:'Remote machine',connection_revision:'rev-remote',remote:true}];const now=Math.floor(Date.now()/1000);if(artifacts||acp)hosts[1].connection_revision=(await(await fetch(base+'/api/v1/hosts')).json())[0].connection_revision;
 let markdown='[Results](/remote/project/reports/RESULT.md) · [Relative](reports/RESULT.md#summary)\n\n[Web](https://example.com/docs) [Mail](mailto:user@example.com) [Fragment](#/terminal) [Network](//file-spy.invalid/a) [Scheme](javascript:alert(1)) [Encoded](javascript%3Aalert(1)) [File](file:///etc/passwd) [UNC](%2F%2Ffile-spy.invalid/a) [Control](/remote/%00bad) [Backslash](%5C%5Cserver%5Cshare) [Malformed](reports/%ZZ.md)';
 markdown+='\n\n`/remote/project/demo.html` · `reports/index.htm` · `console.log(x)` · `https://example.com/demo.html` · `~/demo.html` · `C:\\demo.html` · `x = demo.html`\n\n```text\n/remote/project/fenced.html\n```';
 page.on('request',(r:any)=>{if(/\/(terminal|viewers?)(?:[/?]|$)/.test(new URL(r.url()).pathname))traffic.push(r.url());if(r.method()!=='GET')writes.push(r.url());});
 await page.route('**/api/v1/events/hosts',(r:any)=>r.fulfill({status:200,contentType:'text/event-stream',body:'event: hosts\ndata: '+JSON.stringify({hosts})+'\n\n'}));
 if(artifacts)markdown+='\n\n[Video]('+join(dir,'demo.mp4')+') · `/remote/project/videos/demo clip #1.mp4` · /remote/project/demo.webm';
 await page.route('**/api/v1/hosts', (r:any)=>r.fulfill({json:hosts}));await page.route('**/api/v1/agents/outbox',(r:any)=>r.fulfill({json:{entries:[]}}));
 await page.route('**/api/v1/queue',(r:any)=>r.fulfill({json:{checked_at:now,hosts:[{...hosts[1],connection_revision:staleTarget?'old-revision':hosts[1].connection_revision,error:null,limited:false,items:[{id:'file-agent',session:'$0',session_name:'fixture',window:'@0',window_name:'fixture',pane:'%0',project:chatProject,agent:provider,...(acp?{acp:{broker:'file-fixture',instance:'file-fixture-instance',endpoint:'fixture-endpoint',conversation:'file-session'}}:{} ),prompt:'Live agent',context:'',status:'live',attention:{instance:'process'}}]}]}}));
 await page.route('**/agents/conversation?*',(r:any)=>r.fulfill({json:{instance:'process',provider,project:chatProject,context:'',selected:'conversation',association:'process',conversations:[],messages:contextMessages||[{id:'1',role:'assistant',text:markdown,timestamp:''}],send_available:false,attention:false,...history}}));
 await page.route('**/api/v1/hosts/*/projects',(r:any)=>{const host=hosts.find(h=>h.id===new URL(r.request().url()).pathname.split('/')[4])!;return r.fulfill({json:{host:host.id,connection_revision:host.connection_revision,revision:'projects',projects:[{path:host.id==='remote'?'/remote/project':'/local/project',name:'Project',pinned:true}]}});});
 await page.route('**/api/v1/hosts/*/inventory',(r:any)=>r.fulfill({json:{sessions:[]}}));
 await page.route('**/api/v1/hosts/*/fs?*',(r:any)=>{const u=new URL(r.request().url()),host=hosts.find(h=>h.id===u.pathname.split('/')[4])!;return r.fulfill({json:{host:host.id,connection_revision:host.connection_revision,path:u.searchParams.get('path')||'/remote/project',entries:[],truncated:false,unsupported_names:0}});});
 await page.route((u:URL)=>u.pathname.match(/^\/api\/v1\/hosts\/[^/]+\/file$/)!==null,(r:any)=>{const u=new URL(r.request().url()),host=hosts.find(h=>h.id===u.pathname.split('/')[4])!;if(u.searchParams.has('known_version'))return r.fulfill({json:{host:host.id,path:u.searchParams.get('path'),connection_revision:host.connection_revision,unchanged:true}});reads.push({host:host.id,path:u.searchParams.get('path'),revision:u.searchParams.get('connection_revision')});return r.fulfill({json:{host:host.id,path:u.searchParams.get('path'),connection_revision:staleResponse?'old-revision':host.connection_revision,text:'# Remote Results\n\nVerified remote report.',version:'file-v1',read_only:null}});});
 if(acp){const snapshot={instance:'file-fixture-instance',state:'ready',sequence:1,session_id:'file-session',messages:contextMessages||[],tools:[],permissions:[],receipts:[],activity:{state:'ready',source:'acp_broker',observed_at:now,evidence_at:now,reason:'Fixture ready'}};await page.route('**/acp/file-fixture?*',r=>r.fulfill({json:snapshot}));await page.route('**/acp/file-fixture/events?*',r=>r.fulfill({status:200,contentType:'text/event-stream',body:'event: snapshot\ndata: '+JSON.stringify(snapshot)+'\n\n'}));}
 await page.goto(base+'/#/queue');await page.locator('.queue-card').click();await expect(page.locator('.chat-file-link')).toHaveCount(expectedLinks??(artifacts?8:5));return {reads,traffic,writes};
}
for(const width of [1280,393])test(`agent file links at ${width}px open the originating machine and preserve drafts`,async({page})=>{
 await page.setViewportSize({width,height:852});const {reads,traffic,writes}=await fixture(page);const terminalHost=await page.evaluate(()=>localStorage.getItem('cc.host'));const body=page.locator('.agent-message.assistant .agent-markdown');
 await expect(body.getByRole('link',{name:'Web',exact:true})).toHaveAttribute('rel','noopener noreferrer');await expect(body.locator('a[href]')).toHaveCount(2);expect(reads).toEqual([]);
 const composer=page.getByRole('textbox',{name:'Message to agent',exact:true});await composer.fill('Keep this agent draft');
 await body.getByRole('button',{name:'Open Results in Files on Remote machine',exact:true}).click();await expect(page).toHaveURL(/#\/files$/);await expect(page.getByLabel('File browser machine',{exact:true})).toHaveValue('remote');
 await expect(page.locator('#markdown-preview')).toContainText('Verified remote report.');await expect(page.locator('#markdown-rendered')).toHaveAttribute('aria-pressed','true');expect(reads).toEqual([{host:'remote',path:'/remote/project/reports/RESULT.md',revision:'rev-remote'}]);
 await page.locator('#markdown-source').click();const editor=page.locator('#code-editor .cm-content');await editor.click();await editor.press('Control+a');await page.keyboard.insertText('# Unsaved report draft');await expect(page.locator('#editor-status')).toContainText('Unsaved');
 await page.locator('#show-queue').click();await expect(composer).toHaveValue('Keep this agent draft');await page.getByRole('button',{name:'Open Relative in Files on Remote machine',exact:true}).click();await expect(page.locator('#markdown-preview')).toContainText('Unsaved report draft');await expect(page.locator('#file-tabs .file-tab')).toHaveCount(1);await expect(page.locator('#editor-status')).toContainText('Unsaved');expect(reads).toHaveLength(1);expect(writes).toEqual([]);expect(await page.evaluate(()=>localStorage.getItem('cc.host'))).toBe(terminalHost);if(width===393)expect(traffic).toEqual([]);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
test('stale agent endpoint cannot redirect a file link to a replacement machine',async({page})=>{
 await page.setViewportSize({width:393,height:852});const {reads,writes}=await fixture(page,{staleTarget:true});await page.getByRole('button',{name:'Open Results in Files on Remote machine',exact:true}).click();await expect(page.locator('.chat-file-error')).toContainText('Machine changed');expect(reads).toEqual([]);expect(writes).toEqual([]);await expect(page).toHaveURL(/#\/queue$/);
});
test('stale file responses do not activate an editor document',async({page})=>{
 await page.setViewportSize({width:393,height:852});const {reads,writes}=await fixture(page,{staleResponse:true});await page.getByRole('button',{name:'Open Results in Files on Remote machine',exact:true}).click();await expect(page.locator('#browser-feedback')).toContainText('Machine connection changed');await expect(page.locator('#markdown-preview')).toBeHidden();expect(reads).toHaveLength(1);expect(writes).toEqual([]);
});

for(const width of [1440,393])test(`inline-code file paths link conservatively on ${width}px`,async({page})=>{
 await page.setViewportSize({width,height:852});const {reads}=await fixture(page);const body=page.locator('.agent-message.assistant .agent-markdown');await expect(body.locator('button.chat-file-link')).toHaveCount(5);await expect(body.getByRole('button',{name:'Open /remote/project/demo.html in Files on Remote machine',exact:true})).toBeVisible();await expect(body.getByRole('button',{name:'Open reports/index.htm in Files on Remote machine',exact:true})).toBeVisible();await expect(body.locator('pre .chat-file-link')).toHaveCount(0);expect(reads).toEqual([]);
 await page.route('**/api/v1/hosts/remote/file?*',r=>{const u=new URL(r.request().url());reads.push({host:'remote',path:u.searchParams.get('path'),revision:u.searchParams.get('connection_revision')});return r.fulfill({json:{host:'remote',connection_revision:'rev-remote',path:u.searchParams.get('path'),text:'<h1>Linked HTML report</h1>',version:'v1',read_only:null}});});await body.getByRole('button',{name:'Open /remote/project/demo.html in Files on Remote machine',exact:true}).click();await expect(page).toHaveURL(/#\/files$/);await expect(page.frameLocator('iframe[title="Rendered HTML"]').getByRole('heading',{name:'Linked HTML report'})).toBeVisible();expect(reads[0]).toEqual({host:'remote',path:'/remote/project/demo.html',revision:'rev-remote'});
});

for(const width of [1280,393])test(`file download menu at ${width}px keeps originating machine and chat draft`,async({page})=>{
 await page.setViewportSize({width,height:852});const {reads,traffic,writes}=await fixture(page,{artifacts:true});const bytes=Buffer.from([0,255,1,2,3,4]);writeFileSync(join(dir,'demo.mp4'),bytes);const live=(await(await fetch(base+'/api/v1/hosts')).json())[0];
 const composer=page.getByRole('textbox',{name:'Message to agent',exact:true});await composer.fill('Keep this draft');const link=page.getByRole('button',{name:'Open file actions for Video on Remote machine',exact:true});await link.click({button:'right'});let menu=page.getByRole('menu',{name:'File actions',exact:true});await expect(menu).toContainText('Remote machine');await expect(menu).toContainText(join(dir,'demo.mp4'));await page.screenshot({path:`../test-results/chat-file-download-${width}.png`});const waiting=page.waitForEvent('download');await menu.getByRole('menuitem',{name:'Download file',exact:true}).click();const download=await waiting;const requested=new URL(download.url());expect(download.suggestedFilename()).toBe('demo.mp4');const output=join(dir,`download-${width}.mp4`);await download.saveAs(output);expect((await import('node:fs')).readFileSync(output)).toEqual(bytes);expect(requested!.pathname).toBe('/api/v1/hosts/remote/file/download');expect(requested!.searchParams.get('path')).toBe(join(dir,'demo.mp4'));expect(requested!.searchParams.get('connection_revision')).toBe(live.connection_revision);await expect(composer).toHaveValue('Keep this draft');expect(reads).toEqual([]);expect(writes).toEqual([]);if(width===393)expect(traffic).toEqual([]);
 await page.getByRole('button',{name:'File actions for /remote/project/videos/demo clip #1.mp4 on Remote machine',exact:true}).click();menu=page.getByRole('menu',{name:'File actions',exact:true});expect(new URL(await menu.getByRole('menuitem',{name:'Download file'}).getAttribute('href')||'',base).searchParams.get('path')).toBe('/remote/project/videos/demo clip #1.mp4');await page.keyboard.press('Escape');await link.focus();await link.press('Shift+F10');await expect(menu).toBeVisible();await page.keyboard.press('Escape');await expect(link).toBeFocused();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

for(const [provider,width]of [['claude',1440],['codex',393]]as const)test(`ACP ${provider} uses host-home/worktree file context and native menus at ${width}px`,async({page})=>{
 const folder=join(dir,'.cache/video/run-one'),tree=join(dir,'worktree/var/demos/initiatives');mkdirSync(folder,{recursive:true});mkdirSync(tree,{recursive:true});writeFileSync(join(folder,'initiative-demo.mp4'),Buffer.from([0,1,2,255]));writeFileSync(join(folder,'demo.mp4'),Buffer.from([4,5,6,255]));const html=join(tree,'recommendations.html');writeFileSync(html,'<h1>Worktree recommendations</h1>');const messages=[{id:'earlier',role:'assistant',text:`Page: \`${html}\`
Old takes: \`${dir}/old-a/demo.mp4\` and \`${dir}/old-b/demo.mp4\``},{id:'latest',role:'assistant',text:'Video: `~/.cache/video/run-one/initiative-demo.mp4`\n\nThe original is `demo.mp4` in the same folder.\n\nPage: `var/demos/initiatives/recommendations.html`.'}];
 await page.setViewportSize({width,height:852});const {reads,traffic}=await fixture(page,{acp:true,provider,contextMessages:messages,chatProject:join(dir,'broker-project'),expectedLinks:6});const latest=page.locator('[data-message-id=latest]'),video=latest.getByRole('button',{name:'Open file actions for ~/.cache/video/run-one/initiative-demo.mp4 on Remote machine',exact:true});if(width===393)await latest.getByRole('button',{name:'File actions for ~/.cache/video/run-one/initiative-demo.mp4 on Remote machine',exact:true}).click();else await video.click();let menu=page.getByRole('menu',{name:'File actions'});expect(new URL(await menu.getByRole('menuitem',{name:'Download file'}).getAttribute('href')||'',base).searchParams.get('path')).toBe('~/.cache/video/run-one/initiative-demo.mp4');const downloadEvent=page.waitForEvent('download');await menu.getByRole('menuitem',{name:'Download file'}).click();const download=await downloadEvent;await download.saveAs(join(dir,`acp-${provider}.mp4`));expect((await import('node:fs')).readFileSync(join(dir,`acp-${provider}.mp4`))).toEqual(Buffer.from([0,1,2,255]));
 await latest.getByRole('button',{name:'Open file actions for demo.mp4 on Remote machine',exact:true}).click({button:'right'});menu=page.getByRole('menu',{name:'File actions'});expect(new URL(await menu.getByRole('menuitem',{name:'Download file'}).getAttribute('href')||'',base).searchParams.get('path')).toBe('~/.cache/video/run-one/demo.mp4');await page.keyboard.press('Escape');
 await page.route((u:URL)=>u.pathname.endsWith('/file'),r=>{const u=new URL(r.request().url());reads.push({path:u.searchParams.get('path')});return r.fulfill({json:{host:'remote',connection_revision:new URL(download.url()).searchParams.get('connection_revision'),path:html,text:'<h1>Worktree recommendations</h1>',version:'v1',read_only:null}});});await latest.getByRole('button',{name:'Open var/demos/initiatives/recommendations.html in Files on Remote machine',exact:true}).click();await expect(page.frameLocator('iframe[title="Rendered HTML"]').getByRole('heading',{name:'Worktree recommendations'})).toBeVisible();expect(reads.at(-1).path).toBe(html);if(width===393)expect(traffic).toEqual([]);
});

test('ambiguous earlier file names are not silently moved between projects',async({page})=>{const messages=[{id:'earlier',role:'assistant',text:'`/one/report.html` and `/two/report.html`'},{id:'latest',role:'assistant',text:'`report.html`'}];await fixture(page,{contextMessages:messages,expectedLinks:3});await page.locator('[data-message-id=latest]').getByRole('button').first().click({button:'right'});const link=page.getByRole('menuitem',{name:'Download file'});expect(new URL(await link.getAttribute('href')||'',base).searchParams.get('path')).toBe('/remote/project/report.html');});

for(const acp of [false,true])for(const width of [1280,393])test(`table artifact folder scopes real downloads in ${acp?'ACP':'native'} chat at ${width}px`,async({page})=>{
 const folder=join(dir,'.cache/cc112/clips');mkdirSync(folder,{recursive:true});const bytes=Buffer.from([73,68,51,0,255]);writeFileSync(join(folder,'quote.mp3'),bytes);
 const messages=[{id:'clips',role:'assistant',text:"I've cut the clips. They're in `~/.cache/cc112/clips/`.\n\n| Clip | Time |\n|---|---|\n| `quote.mp3` | 1:00 |\n| [Other clip](other.mp3) | 2:00 |\n\nOutside this table: `outside.mp3`."}];
 await page.setViewportSize({width,height:852});const {reads,traffic,writes}=await fixture(page,{artifacts:true,acp,provider:'claude',contextMessages:messages,expectedLinks:3});const link=page.getByRole('button',{name:'Open file actions for quote.mp3 on Remote machine',exact:true});await link.click();let menu=page.getByRole('menu',{name:'File actions'});let url=new URL(await menu.getByRole('menuitem',{name:'Download file'}).getAttribute('href')||'',base);expect(url.searchParams.get('path')).toBe('~/.cache/cc112/clips/quote.mp3');expect(url.pathname).toBe('/api/v1/hosts/remote/file/download');const event=page.waitForEvent('download');await menu.getByRole('menuitem',{name:'Download file'}).click();const download=await event;const output=join(dir,`table-${acp}-${width}.mp3`);await download.saveAs(output);expect((await import('node:fs')).readFileSync(output)).toEqual(bytes);
 await page.getByRole('button',{name:'Open file actions for Other clip on Remote machine',exact:true}).click();menu=page.getByRole('menu',{name:'File actions'});url=new URL(await menu.getByRole('menuitem',{name:'Download file'}).getAttribute('href')||'',base);expect(url.searchParams.get('path')).toBe('~/.cache/cc112/clips/other.mp3');await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'Open file actions for outside.mp3 on Remote machine',exact:true}).click();menu=page.getByRole('menu',{name:'File actions'});url=new URL(await menu.getByRole('menuitem',{name:'Download file'}).getAttribute('href')||'',base);expect(url.searchParams.get('path')).toBe('/remote/project/outside.mp3');expect(reads).toEqual([]);expect(writes).toEqual([]);if(width===393)expect(traffic).toEqual([]);
});
for(const intro of ["They're in `/one/` and `/two/`.","A directory reference: `/one/`.","They're in `/one/`.\n\nAnother paragraph with no directory."])test(`table folder is not inferred from ambiguous or detached introduction: ${intro}`,async({page})=>{
 await fixture(page,{contextMessages:[{id:'ambiguous',role:'assistant',text:intro+'\n\n| Clip |\n|---|\n| `quote.mp3` |'}],expectedLinks:1});await page.getByRole('button',{name:'Open file actions for quote.mp3 on Remote machine',exact:true}).click();const href=await page.getByRole('menuitem',{name:'Download file'}).getAttribute('href');expect(new URL(href||'',base).searchParams.get('path')).toBe('/remote/project/quote.mp3');
});

for(const acp of [false,true])test(`sandbox Markdown links use the agent machine in ${acp?'ACP':'native'} chat`,async({page})=>{
 const messages=[{id:'sandbox-links',role:'assistant',text:'[Play revised demo](sandbox:/remote/project/demo%20clip.mp4) · [Notes](sandbox:/remote/project/notes.md) · [Network](sandbox://elsewhere/clip.mp4) · [Encoded network](sandbox:/%2Felsewhere/clip.mp4) · [Relative sandbox](sandbox:clip.mp4) · [Bad escape](sandbox:/remote/%ZZ.mp4) · [Control](sandbox:/remote/%00.mp4)'}];
 const {reads}=await fixture(page,{acp,contextMessages:messages,expectedLinks:2});
 const history=page.locator('[data-message-id=sandbox-links]');
 await expect(history.locator('a[href]')).toHaveCount(0);
 await history.getByRole('button',{name:'Open file actions for Play revised demo on Remote machine',exact:true}).click();
 const href=await page.getByRole('menuitem',{name:'Download file'}).getAttribute('href');
 const url=new URL(href||'',base);expect(url.pathname).toBe('/api/v1/hosts/remote/file/download');expect(url.searchParams.get('path')).toBe('/remote/project/demo clip.mp4');
 await page.keyboard.press('Escape');
 await history.getByRole('button',{name:'Open Notes in Files on Remote machine',exact:true}).click();
 await expect.poll(()=>reads.at(-1)?.path).toBe('/remote/project/notes.md');expect(reads.at(-1)?.host).toBe('remote');
});


for(const width of [1440,393])test(`unlinked pi distinguishes project history from live output at ${width}px`,async({page})=>{
 await page.setViewportSize({width,height:852});
 const {traffic}=await fixture(page,{provider:'pi',expectedLinks:0,history:{association:'none',selected:null,messages:[],conversations:[{id:'first'},{id:'second'}],send_available:true}});
 await expect(page.getByText(/Live pi history is not linked/)).toBeVisible();
 await expect(page.getByText(/It may belong to a different pi session/)).toBeVisible();
 const chooser=page.getByRole('button',{name:'Choose conversation',exact:true});await chooser.click();
 const history=page.getByLabel('Conversation history',{exact:true});await expect(history).toHaveValue('');
 expect(traffic).toEqual([]);
});

for(const acp of [false,true])test(`mobile ${acp?'ACP':'native'} chat keeps wide content inside the message area`,async({page})=>{
 await page.setViewportSize({width:320,height:852});
 const long='long-unbroken-token-'.repeat(35);
 const md=`## ${long}\n\n[${long}](/remote/project/notes.md)\n\n| First | Second | Third |\n|---|---|---|\n| ${long} | wide | table |\n\n\`\`\`text\n${long}\n\`\`\``;
 await fixture(page,{acp,provider:'claude',expectedLinks:5,contextMessages:Array.from({length:5},(_,i)=>({id:String(i+1),role:'assistant',text:md}))});
 const chat=page.getByRole('region',{name:'Request details'});
 const history=chat.locator('.agent-history');
 const dims=await history.evaluate(list=>({width:list.clientWidth,scroll:list.scrollWidth,height:list.clientHeight,total:list.scrollHeight}));
 expect(dims.scroll).toBeLessThanOrEqual(dims.width);
 expect(dims.total).toBeGreaterThan(dims.height);
 for(const selector of ['.chat-table-scroll','pre']){
  const block=history.locator(selector).first();
  expect(await block.evaluate(e=>e.scrollWidth>e.clientWidth)).toBe(true);
  const box=await block.boundingBox();expect(box!.x+box!.width).toBeLessThanOrEqual(320);
 }
});

for(const acp of [false,true])test(`multiline drafts preserve ${acp?'ACP':'native'} chat scroll anchors`,async({page})=>{
 await page.setViewportSize({width:393,height:720});
 const messages=Array.from({length:35},(_,i)=>({id:String(i+1),role:'assistant',text:'History line '+i}));
 await fixture(page,{acp,provider:'claude',expectedLinks:0,contextMessages:messages});
 const h=page.locator('.queue-detail .agent-history'),draft=page.getByRole('textbox',{name:acp?'Message to ACP agent':'Message to agent',exact:true});
 await expect(h).toContainText('History line 34');
 await draft.focus();
 const gap=()=>h.evaluate(e=>e.scrollHeight-e.clientHeight-e.scrollTop);
 await h.evaluate(e=>{e.scrollTop=e.scrollHeight;});
 const initial=await h.evaluate(e=>e.clientHeight);
 await draft.fill('First line\nSecond line\nThird line\nFourth line');
 expect(await h.evaluate(e=>e.clientHeight)).toBeLessThan(initial);
 expect(await gap()).toBeLessThanOrEqual(2);
 const before=await h.evaluate(e=>{e.scrollTop=e.scrollHeight-e.clientHeight-25;return e.scrollTop;});
 await draft.fill('A\nB\nC\nD\nE\nF');
 expect(await h.evaluate(e=>e.scrollTop)).toBe(before);
 await expect(draft).toBeFocused();
});

test('native send reveals its own pending bubble before a receipt or response',async({page})=>{
 await page.setViewportSize({width:393,height:720});
 let release!:()=>void;
 const gate=new Promise<void>(r=>{release=r;});
 await page.route('**/agents/message',async r=>{await gate;await r.fulfill({status:502,json:{error:'fixture stopped after local render'}});});
 const messages=Array.from({length:35},(_,i)=>({id:String(i+1),role:'assistant',text:'Existing message '+i}));
 await fixture(page,{provider:'claude',expectedLinks:0,contextMessages:messages,history:{send_available:true,message_token:'fixture-token'}});
 const history=page.locator('.queue-detail .agent-history');
 const draft=page.getByRole('textbox',{name:'Message to agent',exact:true});
 await draft.fill('My outgoing message');
 await history.evaluate(e=>{e.scrollTop=0;});
 try {
  await page.getByRole('button',{name:'Send message',exact:true}).click();
  const bubble=history.locator('.agent-outbox-message').filter({hasText:'My outgoing message'});
  await expect(bubble).toBeInViewport();
  expect(await history.evaluate(e=>e.scrollHeight-e.clientHeight-e.scrollTop)).toBeLessThanOrEqual(2);
 }finally{release();}
});

for(const width of [1280,393])test(`introduced project-relative list scopes bare file links at ${width}px`,async({page})=>{
 const folder=join(dir,'var/recordings/frontdoor/build');mkdirSync(folder,{recursive:true});
 const bytes=Buffer.from([0,1,2,255]);writeFileSync(join(folder,'frontdoor-demo.mp4'),bytes);
 const messages=[{id:'files',role:'assistant',text:'**Files** are in `var/recordings/frontdoor/build/`:\n- `frontdoor-demo.mp4`: the video.\n- [Transcript](transcript.md)\n- [Explicit path](reports/notes.md)\n\nOutside the list: `outside.md`.'}];
 await page.setViewportSize({width,height:852});const {reads,traffic}=await fixture(page,{artifacts:true,chatProject:dir,contextMessages:messages,expectedLinks:4});
 const body=page.locator('[data-message-id=files]');
 const checkPath=async(label:string,path:string)=>await expect(body.getByRole('button',{name:label,exact:true})).toHaveAttribute('title',`Remote machine › ${path}`);
 await checkPath('Open Transcript in Files on Remote machine',join(folder,'transcript.md'));
 await checkPath('Open Explicit path in Files on Remote machine',join(dir,'reports/notes.md'));
 await checkPath('Open outside.md in Files on Remote machine',join(dir,'outside.md'));
 await body.getByRole('button',{name:'Open file actions for frontdoor-demo.mp4 on Remote machine',exact:true}).click();
 const downloadEvent=page.waitForEvent('download');await page.getByRole('menuitem',{name:'Download file'}).click();
 const download=await downloadEvent;expect(new URL(download.url()).searchParams.get('path')).toBe(join(folder,'frontdoor-demo.mp4'));
 expect((await import('node:fs')).readFileSync((await download.path())!)).toEqual(bytes);
 expect(reads).toEqual([]);if(width===393)expect(traffic).toEqual([]);
});

for(const acp of [false,true])test(`CC-186 versioned files use one known directory in ${acp?'ACP':'native'} chat`,async({page})=>{
 const relative='var/recordings/frontdoor',folder=join(dir,relative);
 mkdirSync(folder,{recursive:true});
 const bytes=Buffer.from([23,42,0,255]);
 writeFileSync(join(folder,'demo.v2.mp4'),bytes);
 const messages=[
  {id:'first',role:'assistant',text:'The first cut is saved as `var/recordings/frontdoor/demo.v1.mp4`. Script: `var/recordings/frontdoor/DEMO-SCRIPT.md`.'},
  {id:'other',role:'assistant',text:'`a/other.v1.mp4` and `b/other.v3.mp4`'},
  {id:'latest',role:'assistant',text:'Ready in `var/recordings/frontdoor/build/demo.mp4`. Updated `DEMO-SCRIPT.md`.\n\n**Earlier versions are kept:**\n- `demo.v1.mp4`\n- `demo.v2.mp4`\n- `other.v2.mp4`\n- `./demo.v2.mp4`'}
 ];
 await fixture(page,{artifacts:true,acp,chatProject:dir,contextMessages:messages,expectedLinks:10});
 const latest=page.locator('[data-message-id=latest]');
 for(const [name,path] of [['demo.v1.mp4',join(folder,'demo.v1.mp4')],['DEMO-SCRIPT.md',join(folder,'DEMO-SCRIPT.md')],['other.v2.mp4',join(dir,'other.v2.mp4')],['./demo.v2.mp4',join(dir,'demo.v2.mp4')]]){
  await expect(latest.locator('.chat-file-link').getByText(name,{exact:true}).locator('..')).toHaveAttribute('title',`Remote machine › ${path}`);
 }
 await latest.getByRole('button',{name:'Open file actions for demo.v2.mp4 on Remote machine',exact:true}).click();
 const event=page.waitForEvent('download');
 await page.getByRole('menuitem',{name:'Download file'}).click();
 const download=await event;
 expect(new URL(download.url()).searchParams.get('path')).toBe(join(folder,'demo.v2.mp4'));
 expect((await import('node:fs')).readFileSync((await download.path())!)).toEqual(bytes);
});

for(const [acp,width] of [[false,1440],[true,393]] as const)test(`private output list keeps the output folder separate from the project at ${width}px`,async({page})=>{
 const folder=join(dir,'private/builds/demo');
 mkdirSync(folder,{recursive:true,mode:0o700});
 const names=['demo.draft.mp4','demo.final.mp4'];
 names.forEach((name,i)=>writeFileSync(join(folder,name),Buffer.from([42,i]),{mode:0o600}));
 const messages=[{id:'cuts',role:'assistant',text:'**Demo:** both cuts are 33 s and in `~/private/builds/demo/` (mode 700); the project itself is `var/recordings/demo/`.\n\n- `demo.draft.mp4`: first cut\n- `demo.final.mp4`: second cut\n- `other/video.mp4`\n\nFiles in `~/one/` and `~/two/`:\n- `ambiguous.mp4`'}];
 await page.setViewportSize({width,height:852});
 await fixture(page,{acp,provider:'claude',artifacts:true,contextMessages:messages,expectedLinks:4});
 for(const [index,name] of names.entries()){
  await page.getByRole('button',{name:`Open file actions for ${name} on Remote machine`,exact:true}).click();
  const event=page.waitForEvent('download');
  await page.getByRole('menuitem',{name:'Download file'}).click();
  const download=await event;
  expect(new URL(download.url()).searchParams.get('path')).toBe('~/private/builds/demo/'+name);
  expect((await import('node:fs')).readFileSync((await download.path())!)).toEqual(Buffer.from([42,index]));
 }
 for(const name of ['other/video.mp4','ambiguous.mp4']){
  await expect(page.locator('.chat-file-link').filter({hasText:name})).toHaveAttribute('title','Remote machine › /remote/project/'+name);
 }
});

for(const [acp,width] of [[false,1440],[true,393]] as const)test(`inline output directory follows the named cuts at ${width}px`,async({page})=>{
 const folder=join(dir,'private/builds/next');
 mkdirSync(folder,{recursive:true,mode:0o700});
 const names=['demo.draft.mp4','demo.final.mp4'];
 names.forEach((name,i)=>writeFileSync(join(folder,name),Buffer.from([91,i]),{mode:0o600}));
 const messages=[
  {id:'old',role:'assistant',text:'Previous copy: `~/old/demo.final.mp4`.'},
  {id:'new',role:'assistant',text:'- `check_script.py` warns about it.\n- **New cuts:** `demo.draft.mp4` and `demo.final.mp4` in `~/private/builds/next/`. The earlier cuts are kept there as `.v1.mp4`.\n- `check_script.py` still warns.\n\nEverything stays in `~/private/`. Lab notes are in `var/lab/notes.md`.'}
 ];
 await page.setViewportSize({width,height:852});
 await fixture(page,{acp,provider:'claude',artifacts:true,contextMessages:messages,expectedLinks:4});
 const report=page.locator('[data-message-id=new]');
 await expect(report.locator('.chat-file-link')).toHaveText([...names,'var/lab/notes.md']);
 await expect(report.locator('.chat-file-link').last()).toHaveAttribute('title','Remote machine › /remote/project/var/lab/notes.md');
 for(const [i,name] of names.entries()){
  await report.locator('.chat-file-link').nth(i).click();
  const event=page.waitForEvent('download');
  await page.getByRole('menuitem',{name:'Download file'}).click();
  const download=await event;
  expect(new URL(download.url()).searchParams.get('path')).toBe('~/private/builds/next/'+name);
  expect((await import('node:fs')).readFileSync((await download.path())!)).toEqual(Buffer.from([91,i]));
 }
});

test('inline locations stop at clause boundaries and keep explicit paths',async({page})=>{
 const text='`a.png`, `b.png`, and `c.png` are under `out/`. `a.png` in `~/elsewhere/`. `nested/x.png` in `~/other/`. `d.png` in `~/one/` or `~/two/`. `e.png` in `../outside/`. `./check.py` and [Source](source.py).';
 await fixture(page,{contextMessages:[{id:'locations',role:'assistant',text}],expectedLinks:9});
 const titles=await page.locator('.chat-file-link').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('title')));
 expect(titles).toEqual(['out/a.png','out/b.png','out/c.png','~/elsewhere/a.png','nested/x.png','d.png','e.png','check.py','source.py'].map(s=>'Remote machine › '+(s.startsWith('~')?s:'/remote/project/'+s)));
});

for(const width of [1280,393])test(`large HTML chat link opens an isolated snapshot at ${width}px`,async({page})=>{
 const path=join(dir,'slides.html');
 const html='<h1>Presentation</h1><script>document.body.remove()</script><button><img alt="Map" src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="></button>'+' '.repeat(3*1024*1024);
 writeFileSync(path,html);
 await page.setViewportSize({width,height:852});
 const {traffic,writes}=await fixture(page,{artifacts:true,chatProject:dir,expectedLinks:1,
  contextMessages:[{id:'1',role:'assistant',text:'[**Open the updated presentation**](./slides.html)',timestamp:''}]});
 await page.route('**/hosts/remote/file?*',route=>route.continue());
 await page.locator('.chat-file-link').click();
 const frame=page.frameLocator('#html-preview iframe');
 await expect(frame.getByRole('heading',{name:'Presentation'})).toBeVisible();
 await expect(frame.locator('script,button')).toHaveCount(0);
 await expect(frame.getByAltText('Map')).toBeVisible();
 await expect(page.locator('#markdown-modes')).toBeHidden();
 await expect(page.locator('#save-file')).toBeDisabled();
 await expect(page.locator('#editor-status')).toContainText('Read-only');
 const url=await page.locator('#download-file').getAttribute('href');
 expect(await (await page.request.get(new URL(url!,base).href)).text()).toBe(html);
 writeFileSync(path,'<h1>Revised</h1>');
 await page.locator('#reload-file').click();
 await expect(frame.getByRole('heading',{name:'Revised'})).toBeVisible();
 await expect(page.locator('#markdown-modes')).toBeVisible();
 expect(traffic).toEqual([]);expect(writes).toEqual([]);
});

test('oversized HTML stops at the snapshot limit without creating an editor',async({page})=>{
 const path=join(dir,'oversized.html');
 writeFileSync(path,' '.repeat(8*1024*1024+1));
 await fixture(page,{artifacts:true,chatProject:dir,expectedLinks:1,
  contextMessages:[{id:'1',role:'assistant',text:'[Slides](./oversized.html)',timestamp:''}]});
 await page.route('**/hosts/remote/file?*',route=>route.continue());
 await page.locator('.chat-file-link').click();
 await expect(page.locator('#browser-feedback')).toContainText('8 MiB');
 await expect(page.locator('#html-preview iframe')).toHaveCount(0);
 await expect(page.locator('#code-editor')).toBeHidden();
});
