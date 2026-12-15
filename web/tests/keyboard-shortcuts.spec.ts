import {test,expect} from '@playwright/test';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn,type ChildProcess} from 'node:child_process';
import {createServer} from 'node:net';

let dir:string,base:string,backend:ChildProcess;
test.beforeAll(async()=>{
 dir=mkdtempSync(join(tmpdir(),'cc-shortcuts-'));const config=join(dir,'config.toml');writeFileSync(config,'hosts = []\n');
 const port=await new Promise<number>(r=>{const s=createServer();s.listen(0,'127.0.0.1',()=>{const p=(s.address() as {port:number}).port;s.close(()=>r(p));});});
 base='http://127.0.0.1:'+port;
 backend=spawn(resolve(process.env.CC_BINARY||'../target/debug/command-center'),['--listen',base.slice(7),'--config',config,'--web-dir',resolve(process.env.CC_WEB_DIR||'dist-next')],{stdio:'ignore'});
 await expect.poll(async()=>{try{return (await fetch(base+'/api/v1/health')).status;}catch{return 0;}}).toBe(200);
});
test.afterAll(async()=>{
 if(backend?.exitCode===null){const done=new Promise<void>(r=>backend.once('exit',()=>r()));backend.kill('SIGTERM');await done;}
 if(dir)rmSync(dir,{recursive:true,force:true});
});

test('arrow cycling follows visible order, stops at edges and protects editable fields',async({page})=>{
 const at=Date.now()/1000;
 const item=(id:string,n:number)=>({id,session:'$0',session_name:'work',window:'@'+n,window_name:id,pane:'%'+n,project:'/fixture',agent:'codex',prompt:'Live agent',context:'',status:'live',attention:{instance:'process-'+n},activity:{state:'ready',source:'codex_events',observed_at:at}});
 await page.route('**/api/v1/queue',r=>r.fulfill({json:{checked_at:at,hosts:[{id:'fixture',name:'Machine',connection_revision:'rev',items:[item('Focus C',3),item('Skip B',2),item('Focus A',1)]}]}}));
 await page.route('**/agents/conversation?*',r=>r.fulfill({json:{instance:'process-'+new URL(r.request().url()).searchParams.get('pane')?.slice(1),provider:'codex',project:'/fixture',context:'',conversations:[],messages:[],association:'none',send_available:false,attention:false}}));
 await page.goto(base+'/#/queue');
 const search=page.getByRole('searchbox',{name:'Search agents'}), selected=page.locator('.queue-card.selected');
 await search.fill('Focus');await expect(page.locator('.queue-card')).toHaveCount(2);
 const first=page.locator('.queue-card').filter({hasText:'Focus A'});await first.click();
 await expect(selected).toContainText('Focus A');
 await page.keyboard.press('Control+Shift+ArrowDown');await expect(selected).toContainText('Focus C');await expect(selected).toBeFocused();
 await page.keyboard.press('Control+Shift+ArrowDown');await expect(selected).toContainText('Focus C');
 const composer=page.getByRole('textbox',{name:'Message to agent',exact:true});
 await composer.fill('Keep my draft');await composer.press('Control+Shift+ArrowUp');await expect(selected).toContainText('Focus A');
 await expect(composer).toBeFocused();await expect(composer).toHaveValue('');
 await composer.press('Control+Shift+ArrowDown');await expect(selected).toContainText('Focus C');await expect(composer).toHaveValue('Keep my draft');await expect(composer).toBeFocused();
 await composer.press('Control+Shift+ArrowUp');await expect(selected).toContainText('Focus A');
 await search.focus();await search.press('Control+Shift+ArrowDown');await expect(search).toBeFocused();await expect(selected).toContainText('Focus A');
 await selected.focus();await page.keyboard.press('Control+Shift+ArrowDown');
 await expect(selected).toContainText('Focus C');await expect(composer).toHaveValue('Keep my draft');await expect(selected).toBeFocused();
 await page.keyboard.press('?');const guide=page.getByRole('dialog',{name:'Keyboard shortcuts'});
 await expect(guide).toBeVisible();
 const find=guide.getByRole('searchbox');await expect(find).toBeFocused();await find.fill('previous agent');
 await expect(guide).toContainText('Ctrl+Shift+↑');await expect(guide).not.toContainText('Next agent');
 await page.keyboard.press('Escape');await expect(guide).toBeHidden();await expect(selected).toBeFocused();
});

test('shortcut guide is discoverable in Settings on a phone',async({page})=>{
 await page.setViewportSize({width:393,height:852});await page.goto(base+'/#/settings');
 await page.getByRole('button',{name:'Keyboard shortcuts',exact:true}).click();
 const guide=page.getByRole('dialog',{name:'Keyboard shortcuts'});await expect(guide).toBeVisible();
 await expect(guide.getByRole('heading',{name:'Agents',exact:true})).toBeVisible();
 await guide.getByRole('searchbox').fill('no such shortcut');await expect(guide).toContainText('No matching shortcuts.');
 const bounds=await guide.boundingBox();expect(bounds!.width).toBeLessThanOrEqual(369);
});

for(const width of [320,393])test(`long agent titles fit the phone list at ${width}px`,async({page})=>{
 const title='A long agent title with a path '+('unbroken-directory-name-'.repeat(18))+' final';
 const items=Array.from({length:12},(_,n)=>({id:'long-'+n,session:'$0',session_name:'work',window:'@'+n,window_name:'window-'+n,pane:'%'+n,project:'/project',agent:'codex',prompt:'Live',context:'',status:'live',card:{name:title,revision:1},activity:{state:'ready',source:'codex_events',observed_at:Date.now()/1000}}));
 await page.setViewportSize({width,height:852});
 await page.route('**/api/v1/queue',r=>r.fulfill({json:{checked_at:Date.now()/1000,hosts:[{id:'fixture',name:'Machine',connection_revision:'rev',items}]}}));
 await page.goto(base+'/#/queue');
 const card=page.locator('.queue-card').first(), name=card.locator('.queue-card-name');
 await expect(name).toHaveText(title);await expect(name).toHaveCSS('-webkit-line-clamp','2');
 const dims=await page.locator('.queue-list').evaluate(list=>({width:list.clientWidth,scroll:list.scrollWidth,height:list.clientHeight,total:list.scrollHeight}));
 expect(dims.scroll).toBeLessThanOrEqual(dims.width);
 expect(dims.total).toBeGreaterThan(dims.height);
 const bounds=await name.boundingBox();expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(width);
});

test('remap, conflict, disabling, browser persistence and defaults share the search hint',async({page})=>{
 await page.goto(base+'/#/queue');
 const search=page.getByRole('searchbox',{name:'Search agents'});
 const guide=page.getByRole('dialog',{name:'Keyboard shortcuts'});
 const edit=guide.getByRole('button',{name:'Change Focus agent search'});
 await expect(search).toHaveAttribute('placeholder','Find agents (/)');
 await page.keyboard.press('?');await edit.click();
 await page.keyboard.press('Control+Shift+ArrowDown');
 await expect(guide.getByRole('status')).toContainText('Already used');
 await page.keyboard.press('Control+Shift+V');
 await expect(guide.getByRole('status')).toContainText('Reserved');
 await page.keyboard.press('Control+Shift+ArrowRight');
 await expect(edit).toHaveText('Ctrl+Shift+→');
 await page.reload();await expect(search).toHaveAttribute('placeholder','Find agents (Ctrl+Shift+→)');
 await page.keyboard.press('/');await expect(search).not.toBeFocused();
 await page.keyboard.press('Control+Shift+ArrowRight');await expect(search).toBeFocused();
 await search.evaluate(e=>e.blur());await page.keyboard.press('?');await edit.click();
 await page.keyboard.press('Delete');await expect(edit).toHaveText('Disabled');
 await guide.getByRole('button',{name:'Reset defaults'}).click();
 await page.keyboard.press('Escape');
 await expect(search).toHaveAttribute('placeholder','Find agents (/)');
 await page.keyboard.press('/');await expect(search).toBeFocused();
});

test('shifted brackets, editor ownership, IME and dialog precedence',async({page})=>{
 await page.goto(base+'/#/settings');
 const guide=page.getByRole('dialog',{name:'Keyboard shortcuts'});
 await page.getByRole('button',{name:'Keyboard shortcuts',exact:true}).click();
 const edit=guide.getByRole('button',{name:'Change Open the keyboard shortcut guide'});
 await edit.click();
 await edit.dispatchEvent('keydown',{key:'{',ctrlKey:true,shiftKey:true});
 await expect(edit).toHaveText('Ctrl+Shift+[');
 await page.keyboard.press('Escape');
 const event={key:'[',ctrlKey:true,shiftKey:true};
 await page.locator('body').dispatchEvent('keydown',{...event,isComposing:true});
 await page.locator('body').dispatchEvent('keydown',{...event,altKey:true});
 await page.evaluate(()=>{const el=document.createElement('div');el.className='xterm';el.id='fixture-terminal';document.body.append(el);});
 await page.locator('#fixture-terminal').dispatchEvent('keydown',event);
 await expect(guide).toBeHidden();
 await page.locator('body').dispatchEvent('keydown',event);
 await expect(guide).toBeVisible();
 await guide.getByRole('button',{name:'Reset defaults'}).click();
});

test('late responses, approvals and removed cards cannot redirect cycling',async({page})=>{
 const at=Date.now()/1000;
 const item=(id:string,n:number)=>({id,session:'$0',session_name:'work',window:'@'+n,window_name:id,pane:'%'+n,project:'/fixture',agent:'codex',prompt:'Live agent',context:'',status:'live',attention:{instance:'process-'+n},activity:{state:'ready',source:'codex_events',observed_at:at}});
 let agents=[item('Alpha',1),item('Beta',2),item('Gamma',3)];
 await page.route('**/api/v1/queue',r=>r.fulfill({json:{checked_at:at,hosts:[{id:'fixture',name:'Machine',connection_revision:'rev',items:agents}]}}));
 let release!:()=>void;
 const pending=new Promise<void>(resolve=>{release=resolve;});
 await page.route('**/agents/conversation?*',async r=>{
  const n=new URL(r.request().url()).searchParams.get('pane')?.slice(1);
  if(n==='2')await pending;
  await r.fulfill({json:{instance:'process-'+n,provider:'codex',project:'/fixture',context:'',conversations:[],messages:[],association:'none',send_available:false,attention:false}});
 });
 await page.goto(base+'/#/queue');
 const cards=page.locator('.queue-card'),active=page.locator('.queue-card.selected');
 await cards.filter({hasText:'Alpha'}).click();
 const waiting=page.waitForRequest(r=>r.url().includes('/agents/conversation?')&&new URL(r.url()).searchParams.get('pane')==='%2');
 await page.keyboard.press('Control+Shift+ArrowDown');await waiting;
 await page.keyboard.press('Control+Shift+ArrowDown');release();
 await expect(active).toContainText('Gamma');
 await page.locator('.queue-body').evaluate(b=>{const el=document.createElement('div');el.id='mock-approval';el.className='agent-approval';el.append(document.createElement('button'));b.prepend(el);});
 await page.keyboard.press('Control+Shift+ArrowUp');await expect(active).toContainText('Gamma');
 await page.locator('#mock-approval').evaluate(b=>b.remove());
 agents=[item('Zulu',1),item('Beta',2)];
 await page.getByLabel('Refresh queue').evaluate((e:HTMLElement)=>e.click());
 await expect(cards).toHaveCount(2);
 await expect(cards.first()).toContainText('Beta');
 await cards.first().click();await page.keyboard.press('Control+Shift+ArrowDown');
 await expect(active).toContainText('Zulu');
});
