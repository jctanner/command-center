import {answerPrompt} from './ui-prompt';
import palettes from "../src/whiteboard-palettes.json" with {type:"json"};
import {test,expect} from '@playwright/test';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {spawn,type ChildProcess} from 'node:child_process';import {createServer} from 'node:net';
let dir:string,base:string,backend:ChildProcess;
test.beforeAll(async()=>{dir=mkdtempSync(join(tmpdir(),'cc-background-'));const config=join(dir,'config.toml');writeFileSync(config,'hosts = []\n');const s=createServer();const port=await new Promise<number>(r=>s.listen(0,'127.0.0.1',()=>r((s.address() as {port:number}).port)));await new Promise<void>(r=>s.close(()=>r()));base=`http://127.0.0.1:${port}`;backend=spawn(resolve(process.env.CC_BINARY||'../target/release/command-center'),['--listen',base.slice(7),'--config',config,'--web-dir',resolve(process.env.CC_WEB_DIR||'dist-next')],{stdio:'ignore'});await expect.poll(async()=>{try{return(await fetch(base+'/api/v1/health')).status}catch{return 0}}).toBe(200);});
test.afterAll(async()=>{if(backend&&backend.exitCode===null){const exit=new Promise<void>(r=>backend.once('exit',()=>r()));backend.kill('SIGTERM');await exit;}if(dir)rmSync(dir,{recursive:true,force:true});});



import {randomUUID} from 'node:crypto';
async function api(path:string,body?:unknown,method='POST'){const r=await fetch(base+'/api/v1/'+path,{method:body?method:'GET',headers:body?{Origin:base,'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});expect(r.ok,await r.clone().text()).toBe(true);return r.status===204?undefined:r.json();}
async function setup(){const board=await api('whiteboards',{id:randomUUID(),name:'Shared fixture'});const nodes=['Human','Coordinator','Rust'].map(label=>({id:randomUUID(),label}));const graph=await api(`whiteboards/${board.id}/graph`,{operation_id:randomUUID(),actor:'Coordinator fixture',nodes,edges:[{id:randomUUID(),from:nodes[0].id,to:nodes[1].id}]});return {board,nodes,graph,path:`whiteboards/${board.id}`};}
async function patch(path:string,id:string,changes:unknown){const current=await api(path);return api(path+'/elements/'+id,{operation_id:randomUUID(),actor:'Coordinator fixture',revision:current.elements.find((e:any)=>e.id===id).revision,changes,dependencies:Object.fromEntries(current.elements.map((e:any)=>[e.id,e.revision]))},'PATCH');}
for(const width of [1440,393])test(`shared drawing and coordinator edits at ${width}px`,async({browser})=>{
 const {board,nodes,path}=await setup();const contexts=await Promise.all([browser.newContext({viewport:{width,height:900}}),browser.newContext({viewport:{width,height:900}})]);const pages=await Promise.all(contexts.map(c=>c.newPage()));const terminal:string[]=[],errors:string[]=[];
 for(const p of pages){p.on('websocket',s=>terminal.push(s.url()));p.on('pageerror',e=>errors.push(e.message));await p.goto(base+'/#/whiteboard');}
 const frames=pages.map(p=>p.frameLocator('#whiteboard-frame'));for(const frame of frames){await expect(frame.getByLabel('Whiteboard',{exact:true})).toHaveValue(board.id);await expect(frame.locator('[data-element-id]')).toHaveCount(4);}
 const tools=frames[0].getByRole('toolbar',{name:'Drawing tools'});const first=(await tools.getByRole('button').first().boundingBox())!,last=(await tools.getByRole('button').last().boundingBox())!;expect(Math.abs(first.x-last.x)).toBeLessThan(2);expect(last.y).toBeGreaterThan(first.y+200);
 // A local edit is persisted by the Rust API, then shown in another browser.
 let object=frames[0].locator(`[data-element-id="${nodes[0].id}"]`);await object.dblclick();const editor=frames[0].getByRole('textbox',{name:'Edit canvas text'});await editor.fill('Human edited');await editor.press('Enter');await expect.poll(async()=>(await api(path)).elements.find((e:any)=>e.id===nodes[0].id).text).toBe('Human edited');await expect(frames[1].locator(`[data-element-id="${nodes[0].id}"]`)).toContainText('Human edited');
 await patch(path,nodes[1].id,{text:'Agent edited'});for(const frame of frames)await expect(frame.locator(`[data-element-id="${nodes[1].id}"]`)).toContainText('Agent edited');
 // Undo only this browser's edit, preserving the newer agent edit elsewhere.
 await frames[0].getByRole('button',{name:'Undo',exact:true}).click();await expect.poll(async()=>(await api(path)).elements.find((e:any)=>e.id===nodes[0].id).text).toBe('Human');expect((await api(path)).elements.find((e:any)=>e.id===nodes[1].id).text).toBe('Agent edited');
 // A concurrent edit to the same object must keep the unsaved human proposal.
 object=frames[0].locator(`[data-element-id="${nodes[0].id}"]`);await object.dblclick();await editor.fill('Keep my draft');await patch(path,nodes[0].id,{text:'Concurrent coordinator edit'});await editor.press('Enter');await expect(frames[0].locator('.wb-sync-status')).toContainText('draft kept');await expect(object).toContainText('Keep my draft');expect((await api(path)).elements.find((e:any)=>e.id===nodes[0].id).text).toBe('Concurrent coordinator edit');
 await frames[0].getByRole('button',{name:'Use server version',exact:true}).click();await answerPrompt(frames[0],true);await expect(object).toContainText('Concurrent coordinator edit');
 // Undo/redo of a newly saved object restores its retained identity safely.
 await frames[0].getByRole('button',{name:'Rectangle',exact:true}).click();const area=(await frames[0].locator('#wb-canvas').boundingBox())!;await pages[0].mouse.click(area.x+area.width*.7,area.y+area.height*.25);await expect.poll(async()=>(await api(path)).elements.length).toBe(5);await frames[0].getByRole('button',{name:'Undo',exact:true}).click();await expect.poll(async()=>(await api(path)).elements.length).toBe(4);await frames[0].getByRole('button',{name:'Redo',exact:true}).click();await expect.poll(async()=>(await api(path)).elements.length).toBe(5);
 await pages[0].screenshot({path:`../test-results/whiteboard-shared-${width}.png`});await pages[0].reload();await expect(pages[0].frameLocator('#whiteboard-frame').getByLabel('Whiteboard',{exact:true})).toHaveValue(board.id);expect(terminal).toEqual([]);expect(errors).toEqual([]);for(const context of contexts)await context.close();
});
test('hidden workspace pauses polling and no whiteboard code loads before first use',async({page})=>{
 const {board}=await setup();let whiteboardAssets=0,sceneReads=0;page.on('request',r=>{if(r.url().includes('/whiteboard.html')||/assets\/whiteboard-/.test(r.url()))whiteboardAssets++;if(r.url().endsWith('/whiteboards/'+board.id))sceneReads++;});
 await page.goto(base+'/#/queue');expect(whiteboardAssets).toBe(0);await page.getByRole('button',{name:'Whiteboard',exact:true}).click();await expect(page.frameLocator('#whiteboard-frame').getByLabel('Whiteboard',{exact:true})).toHaveValue(board.id);await page.getByRole('button',{name:/^Agents/}).click();const reads=sceneReads;await page.waitForTimeout(2200);expect(sceneReads).toBeLessThanOrEqual(reads+1);
});

test('lost save response is checked by operation UUID without replaying a drawing',async({page})=>{
 const {board,nodes,path}=await setup();let writes=0;await page.route('**/api/v1/whiteboards/*/operations',async route=>{if(route.request().method()!=='POST')return route.continue();writes++;await route.fetch();await route.fulfill({status:503,json:{error:'Simulated lost acknowledgement'}});});
 await page.goto(base+'/#/whiteboard');let frame=page.frameLocator('#whiteboard-frame');await expect(frame.getByLabel('Whiteboard',{exact:true})).toHaveValue(board.id);await frame.locator(`[data-element-id="${nodes[0].id}"]`).dblclick();await frame.getByRole('textbox',{name:'Edit canvas text'}).fill('Submitted once');await frame.getByRole('textbox',{name:'Edit canvas text'}).press('Enter');await expect(frame.locator('.wb-sync-status')).toContainText('delivery uncertain');expect((await api(path)).elements.find((e:any)=>e.id===nodes[0].id).text).toBe('Submitted once');
 page.once('dialog',d=>d.accept());await page.reload();frame=page.frameLocator('#whiteboard-frame');await expect(frame.locator('.wb-sync-status')).toContainText('uncertain delivery');await frame.getByRole('button',{name:'Check saved operation',exact:true}).click();await expect(frame.locator('.wb-sync-status')).toContainText('confirmed');expect(writes).toBe(1);await expect(frame.locator(`[data-element-id="${nodes[0].id}"]`)).toContainText('Submitted once');
});

test('live catalog reconciles create, rename, hidden changes and deletion without reload',async({page})=>{
 const {board,nodes,path}=await setup();const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(base+'/#/whiteboard');const frame=page.frameLocator('#whiteboard-frame');const picker=frame.getByLabel('Whiteboard',{exact:true});await expect(picker).toHaveValue(board.id);await expect(frame.locator('.wb-live-status')).toHaveText('Live updates');
 const other=await api('whiteboards',{id:randomUUID(),name:'Created remotely'});await expect(picker.locator('option',{hasText:'Created remotely'})).toHaveCount(1);await expect(picker).toHaveValue(board.id);
 let current=await api(path);await api(path,{revision:current.metadata_revision,name:'Renamed remotely',ticket:null},'PATCH');await expect(picker.locator('option:checked')).toHaveText('Renamed remotely');
 await page.getByRole('button',{name:/^Agents/}).click();await patch(path,nodes[0].id,{text:'Updated while hidden'});await page.getByRole('button',{name:'Whiteboard',exact:true}).click();await expect(frame.locator(`[data-element-id="${nodes[0].id}"]`)).toContainText('Updated while hidden');
 current=await api(path);await api(path,{revision:current.revision},'DELETE');await expect(picker).not.toHaveValue(board.id);await expect(picker.locator(`option[value="${board.id}"]`)).toHaveCount(0);expect(errors).toEqual([]);
});

test('healthy stream avoids periodic GETs and defers remote drawing during text editing',async({page})=>{
 const {board,nodes,path}=await setup();let reads=0;page.on('request',r=>{if(r.method()==='GET'&&r.url().endsWith('/'+path))reads++;});await page.goto(base+'/#/whiteboard');const frame=page.frameLocator('#whiteboard-frame');await expect(frame.getByLabel('Whiteboard',{exact:true})).toHaveValue(board.id);await expect(frame.locator('.wb-live-status')).toHaveText('Live updates');await page.waitForTimeout(600);const baseline=reads;await page.waitForTimeout(2200);expect(reads).toBe(baseline);
 await frame.locator(`[data-element-id="${nodes[0].id}"]`).dblclick();const editor=frame.getByRole('textbox',{name:'Edit canvas text'});await editor.fill('Human still typing');await patch(path,nodes[2].id,{text:'Concurrent separate edit'});await expect(frame.locator('.wb-live-status')).toContainText('waiting while you edit');await expect(editor).toHaveValue('Human still typing');await editor.press('Enter');await expect(frame.locator(`[data-element-id="${nodes[2].id}"]`)).toContainText('Concurrent separate edit');await expect.poll(async()=>(await api(path)).elements.find((e:any)=>e.id===nodes[0].id).text).toBe('Human still typing');
});

test('reconnect catches missed changes without a page reload',async({page,context})=>{
 const {board,nodes,path}=await setup();await page.goto(base+'/#/whiteboard');const frame=page.frameLocator('#whiteboard-frame');await expect(frame.getByLabel('Whiteboard',{exact:true})).toHaveValue(board.id);await expect(frame.locator('.wb-live-status')).toHaveText('Live updates');
 await context.setOffline(true);await expect(frame.locator('.wb-live-status')).toContainText('reconnecting');await patch(path,nodes[2].id,{text:'Changed while disconnected'});const other=await api('whiteboards',{id:randomUUID(),name:'Missed new board'});await context.setOffline(false);await expect(frame.locator(`[data-element-id="${nodes[2].id}"]`)).toContainText('Changed while disconnected',{timeout:20000});await expect(frame.getByLabel('Whiteboard',{exact:true}).locator(`option[value="${other.id}"]`)).toHaveText('Missed new board');await expect(frame.getByLabel('Whiteboard',{exact:true})).toHaveValue(board.id);
});

test('remote deletion keeps an active local draft instead of silently switching boards',async({page})=>{
 const {board,nodes,path}=await setup();await page.goto(base+'/#/whiteboard');const frame=page.frameLocator('#whiteboard-frame');await expect(frame.getByLabel('Whiteboard',{exact:true})).toHaveValue(board.id);await frame.locator(`[data-element-id="${nodes[0].id}"]`).dblclick();const editor=frame.getByRole('textbox',{name:'Edit canvas text'});await editor.fill('Do not lose this drawing');const scene=await api(path);await api(path,{revision:scene.revision},'DELETE');await expect(frame.locator('.wb-sync-status')).toContainText('deleted elsewhere');await expect(editor).toHaveValue('Do not lose this drawing');await editor.press('Enter');await expect(frame.getByRole('button',{name:'Keep as new board',exact:true})).toBeVisible();await expect(frame.getByLabel('Whiteboard',{exact:true})).toHaveValue(board.id);await expect(frame.locator(`[data-element-id="${nodes[0].id}"]`)).toContainText('Do not lose this drawing');
});

test('editing a framed text element ignores a concurrent sibling change',async({page})=>{
 const board=await api('whiteboards',{id:randomUUID(),name:'Frame concurrency'}),path='whiteboards/'+board.id;
 const note=randomUUID(),sibling=randomUUID(),frame=randomUUID();
 await api(path+'/operations',{operation_id:randomUUID(),actor:'Fixture',upserts:[
  {id:note,element:{kind:'text',text:'Edit me',x:60,y:100,w:170,h:70}},
  {id:sibling,element:{kind:'rectangle',text:'Sibling',x:290,y:100,w:150,h:70}},
  {id:frame,element:{kind:'frame',text:'Notes',x:20,y:45,w:460,h:160,members:[note,sibling]}}
 ]});
 await page.goto(base+'/whiteboard.html');
 const object=page.locator(`[data-element-id="${note}"]`);
 await object.dblclick();
 const editor=page.getByRole('textbox',{name:'Edit canvas text'});
 await editor.fill('Independent edit');
 await patch(path,sibling,{x:310});
 const request=page.waitForRequest(r=>r.method()==='POST'&&r.url().endsWith(path+'/operations'));
 await editor.press('Enter');
 expect(Object.keys((await request).postDataJSON().dependencies)).toEqual([note]);
 await expect.poll(async()=>(await api(path)).elements.find((e:any)=>e.id===note).text).toBe('Independent edit');
 expect((await api(path)).elements.find((e:any)=>e.id===sibling).x).toBe(310);
});

test('a locked frame shields its members and a locked board preserves an in-flight draft',async({page})=>{
 const board=await api('whiteboards',{id:randomUUID(),name:'Lock fixture'}),path='whiteboards/'+board.id;
 const note=randomUUID(),frame=randomUUID();
 await api(path+'/operations',{operation_id:randomUUID(),actor:'Fixture',upserts:[
  {id:note,element:{kind:'text',text:'Locked note',x:60,y:100,w:170,h:70}},
  {id:frame,element:{kind:'frame',text:'Protected frame',x:20,y:45,w:460,h:160,members:[note],locked:true}}
 ]});
 await page.goto(base+'/whiteboard.html');
 const noteNode=page.locator(`[data-element-id="${note}"]`);
 await expect(noteNode).toHaveAttribute('data-locked','true');
 await noteNode.locator('tspan').first().dblclick();
 const input=page.getByRole('textbox',{name:'Edit canvas text'});await expect(input).toHaveCount(0);
 const current=await api(path), group=current.elements.find((e:any)=>e.id===frame);
 await api(path+'/elements/'+frame,{operation_id:randomUUID(),actor:'Fixture',revision:group.revision,changes:{locked:false}},'PATCH');
 await expect(noteNode).not.toHaveAttribute('data-locked');
 await noteNode.locator('tspan').first().dblclick();await input.fill('Draft while locking');
 const latest=await api(path);
 await api(path,{revision:latest.metadata_revision,locked:true,actor:'Fixture'},'PATCH');
 await input.press('Enter');
 await expect(page.locator('.wb-lock-badge')).toBeVisible();
 await expect(page.locator('.wb-sync-status')).toContainText('draft kept');
 await expect(noteNode).toContainText('Draft while locking');
 expect((await api(path)).elements.find((e:any)=>e.id===note).text).toBe('Locked note');
 await page.getByRole('button',{name:'Use server version',exact:true}).click();await answerPrompt(page,true);
 await expect(noteNode).toContainText('Locked note');
 const before=await page.locator('#wb-world').getAttribute('transform');
 await page.getByRole('button',{name:'Zoom in',exact:true}).click();
 await expect(page.locator('#wb-world')).not.toHaveAttribute('transform',before!);
 await page.getByRole('button',{name:'Unlock board',exact:true}).click();await answerPrompt(page,true);
 await expect(page.locator('.wb-lock-badge')).toBeHidden();
 expect((await api(path)).locked).toBe(false);
 await page.getByRole('button',{name:'Lock board',exact:true}).click();
 await expect(page.locator('.wb-lock-badge')).toBeVisible();
});

test('graph styles reach the canvas and server export in a single revision',async({page})=>{
 const board=await api('whiteboards',{id:randomUUID(),name:'Tint fixture'});
 const path='whiteboards/'+board.id;
 const a=randomUUID(),b=randomUUID(),edge=randomUUID(),region=randomUUID();
 const intent={actor:'Fixture',operation_id:randomUUID(),
 nodes:[{id:a,label:'Alert',color:'red',fill:'soft'},{id:b,label:'B'}],
 edges:[{id:edge,from:a,to:b,color:'blue',fill:'soft'}],
 regions:[{id:region,label:'Group',kind:'frame',members:[a],color:'green',fill:'soft'}]};
 const scene=await api(path+'/graph',intent);
 expect(scene.revision).toBe(board.revision+1);
 await page.goto(base+'/#/whiteboard');
 const frame=page.frameLocator('#whiteboard-frame');
 await expect(frame.getByLabel('Whiteboard',{exact:true})).toHaveValue(board.id);
 const palette=palettes['command-center'];
 await expect(frame.locator('[data-element-id="'+a+'"] path[fill="'+palette.red_soft+'"]')).toHaveCount(1);
 await expect(frame.locator('[data-element-id="'+edge+'"] path[stroke="'+palette.blue_soft+'"]')).toHaveCount(1);
 await expect(frame.locator('[data-element-id="'+region+'"] path[fill="'+palette.green_soft+'"]')).toHaveCount(1);
 const manifest=await api(path+'/export',{id:randomUUID(),revision:scene.revision,theme:'dark'});
 const svg=await (await fetch(base+manifest.artifacts.svg.url)).text();
 for(const tint of [palette.red_soft,palette.blue_soft,palette.green_soft])expect(svg.includes(tint)).toBe(true);
});

test('editable Excalidraw and Mermaid, attribution, alignment and distribution',async({page})=>{
 const {board,path}=await setup();
 await page.goto(base+'/#/whiteboard');
 const f=page.frameLocator('#whiteboard-frame');
 await expect(f.getByLabel('Whiteboard',{exact:true})).toHaveValue(board.id);
 await f.getByLabel('Show editor dots').check();
 await expect(f.locator('circle[data-author="Coordinator fixture"]')).toHaveCount(4);
 const open=f.getByRole('button',{name:'Import diagram'}),append=f.getByRole('button',{name:'Append diagram'});
 await open.click();
 const fixture={type:'excalidraw',elements:[0,170,600].map((x,i)=>({type:'rectangle',id:String(i),x,y:i*30,width:80,height:40}))};
 await f.locator('.wb-import input').setInputFiles({name:'fixture.excalidraw',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(fixture))});
 await expect(f.getByLabel('Diagram source')).toHaveValue(JSON.stringify(fixture));
 await append.click();
 const arrange=f.getByLabel('Arrange selection');
 await arrange.selectOption({label:'Align top'});
 await arrange.selectOption({label:'Distribute horizontally'});
 await expect.poll(async()=>{const items=(await api(path)).elements.filter((s:any)=>s.author==='Human');return [items.map((s:any)=>s.x).sort((a:number,b:number)=>a-b),new Set(items.map((s:any)=>s.y)).size];}).toEqual([[40,340,640],1]);
 await open.click();
 const source=f.getByLabel('Diagram source');
 await source.fill('flowchart LR\nA --> B\nclick B "https://example.org"');
 await append.click();await expect(f.locator('.wb-import [role=alert]')).toContainText('Unsupported');
 await source.fill('flowchart LR\nA[Browser] -->|send| B{Server} --> C(Store)');
 await append.click();
 await expect.poll(async()=> (await api(path)).elements.length).toBe(12);
 const scene=await api(path);
 const byText=(text:string)=>scene.elements.find((s:any)=>s.text===text);
 expect(byText('send')).toMatchObject({from:byText('Browser').id,to:byText('Server').id});
 await f.locator('#wb-undo').click();
 await expect.poll(async()=> (await api(path)).elements.length).toBe(7);
});

for(const width of [1920,390])test(`editor dots are an opt-in local display preference at ${width}px`,async({page})=>{
 const {board,path,nodes}=await setup();
 const revision=(await api(path)).revision;
 await page.setViewportSize({width,height:844});
 await page.goto(base+'/#/whiteboard');
 const f=page.frameLocator('#whiteboard-frame');
 const toggle=f.getByLabel('Show editor dots');
 const dots=f.locator('circle[data-author]');
 const object=f.locator(`[data-element-id="${nodes[0].id}"]`);
 async function ready(){
  await expect(f.getByLabel('Whiteboard',{exact:true})).toHaveValue(board.id);
  await expect(object.locator('title')).toContainText('Coordinator fixture');
  await object.click();
  if(width<760)await f.getByText('Sketch settings',{exact:true}).click();
  await expect(f.locator('#wb-selection')).toContainText('Coordinator fixture');
 }
 await ready();
 await expect(toggle).not.toBeChecked();
 await expect(dots).toHaveCount(0);
 await toggle.check();
 await expect(dots).toHaveCount(4);
 await page.reload();
 await ready();
 await expect(toggle).toBeChecked();
 await expect(dots).toHaveCount(4);
 await toggle.uncheck();
 await expect(dots).toHaveCount(0);
 await page.reload();
 await ready();
 await expect(toggle).not.toBeChecked();
 await expect(dots).toHaveCount(0);
 expect((await api(path)).revision).toBe(revision);
});

test('whiteboard export dismisses from the header',async({page})=>{
 await setup();await page.goto(base+'/#/whiteboard');
 const frame=page.frameLocator('#whiteboard-frame');
 await frame.locator('#wb-export').click();
 const dialog=frame.getByRole('dialog',{name:'Export drawing'});
 await dialog.locator('header').getByRole('button',{name:'Close dialog'}).click();
 await expect(dialog).toBeHidden();
});
