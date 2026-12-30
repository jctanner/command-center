import {test,expect} from '@playwright/test';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn,type ChildProcess} from 'node:child_process';
import {createServer} from 'node:net';
import {randomUUID} from 'node:crypto';

let dir:string,base:string,backend:ChildProcess;
const api=(path:string,body?:unknown)=>fetch(base+'/api/v1/'+path,body===undefined?{}:{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify(body)});
test.beforeAll(async()=>{
 dir=mkdtempSync(join(tmpdir(),'cc-needs-you-'));
 const config=join(dir,'config.toml');writeFileSync(config,'hosts = []\n');
 const port=await new Promise<number>(r=>{const s=createServer();s.listen(0,'127.0.0.1',()=>{const p=(s.address() as {port:number}).port;s.close(()=>r(p));});});
 base='http://127.0.0.1:'+port;
 backend=spawn(resolve(process.env.CC_BINARY||'../target/debug/command-center'),['--listen',base.slice(7),'--config',config,'--web-dir',resolve(process.env.CC_WEB_DIR||'dist-next')],{env:{...process.env,HOME:dir},stdio:'ignore'});
 await expect.poll(async()=>{try{return (await api('health')).status;}catch{return 0;}}).toBe(200);
});
test.afterAll(async()=>{
 if(backend?.exitCode===null){const done=new Promise<void>(r=>backend.once('exit',()=>r()));backend.kill('SIGTERM');await done;}
 if(dir)rmSync(dir,{recursive:true,force:true});
});
test('Needs You separates recorded actions, verified prompts and uncertainty',async({page})=>{
 await page.setViewportSize({width:393,height:852});
 const context={host:'',session:'',session_name:'',window:'',window_name:'',pane:'',path:'',provider:'',model:'',conversation:''};
 const body={id:randomUUID(),revision:null,title:'Review example PR',description:'No inference from this description',status:'review',priority:'high',context,checklist:[]};
 const saved=await api('board/tickets',{...body,next_action:{owner:'human',text:'Approve PR after checking tests'}});
 expect(saved.status,await saved.clone().text()).toBe(200);
 const ticket=await saved.json();
 const update=await api('board/tickets',{...body,revision:ticket.revision,title:'Review deployment PR'});
 expect(update.status).toBe(200);
 expect((await update.json()).next_action.owner).toBe('human');
 expect((await api('board/tickets',{...body,id:randomUUID(),title:'Agent investigation',next_action:{owner:'agent',text:'Run integration tests'}})).status).toBe(200);
 expect((await api('board/tickets',{...body,id:randomUUID(),title:'Unclassified ticket',status:'blocked'})).status).toBe(200);
 const at=Date.now()/1000;
 const entry=(name:string,state:string,source:string)=>({id:name,session:'$1',session_name:'work',window:'@1',window_name:name,pane:'%1',project:'/fixture',agent:'claude',prompt:'Agent',context:'',status:'attention',attention:{instance:name},activity:{state,source,observed_at:at}});
 await page.route('**/api/v1/queue',r=>r.fulfill({json:{checked_at:at,hosts:[{id:'fixture',name:'Fixture host',connection_revision:'fixed',items:[entry('Verified ACP','approval','acp_broker'),entry('Inferred prompt','approval','terminal_prompt')]}]}}));
 const writes:string[]=[];page.on('request',r=>{if(r.method()!=='GET')writes.push(r.url());});
 await page.goto(base+'/#/queue');await page.locator('#agents-needs-you').click();
 const modal=page.getByRole('dialog',{name:'Needs You'});
 for(const [width,padding] of [[393,'16px'],[1440,'24px'],[393,'16px']] as const){
  await page.setViewportSize({width,height:852});
  const body=modal.locator('.ui-body');
  for(const edge of ['right','left'])await expect(body).toHaveCSS('padding-'+edge,padding);
  for(const edge of ['top','bottom'])await expect(body).toHaveCSS('padding-'+edge,'20px');
  const bounds=await modal.boundingBox();
  if(width===393) expect(bounds!.x).toBe(0);
  else expect(bounds!.x).toBeGreaterThan(0);
  expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(width);
 }
 const section=(name:string)=>modal.locator('section').filter({has:page.getByRole('heading',{name,exact:true})});
 await expect(section('Waiting on you')).toContainText('Verified ACP');
 await expect(section('Waiting on you')).toContainText('Approve PR after checking tests');
 await expect(section('Waiting on you')).not.toContainText('Inferred prompt');
 await expect(section('Waiting elsewhere')).toContainText('Run integration tests');
 await expect(section('CC can’t verify')).toContainText('Inferred prompt');
 await expect(modal).not.toContainText('Unclassified ticket');
 await section('Waiting on you').getByRole('button',{name:'Open ticket'}).click();
 const editor=page.getByRole('dialog',{name:'Ticket',exact:true});await expect(editor.getByLabel('Next action')).toHaveValue('Approve PR after checking tests');
 expect(writes).toEqual([]);
 await editor.getByLabel('Waiting on').selectOption('');
 await editor.getByRole('button',{name:'Save ticket'}).click();
 await expect(editor.getByText('Saved',{exact:true})).toBeVisible();
 await editor.getByRole('button',{name:'Close dialog',exact:true}).click();
 await page.locator('#tickets-needs-you').click();
 await expect(section('Waiting on you')).toContainText('Verified ACP');
 await expect(section('Waiting on you')).not.toContainText('Review deployment PR');
});

test('long action lists keep the controls visible and refresh reports partial coverage',async({page})=>{
 let offline=false;
 await page.route('**/api/v1/board/tickets',route=>route.fulfill(offline?{status:503,body:''}:{json:{
  tickets:Array.from({length:24},(_,i)=>({id:String(i),number:i+1,title:'Review layout',priority:'medium',
   status:'review',next_action:{owner:'human',text:'Check the preview'}}))
 }}));
 await page.goto(base+'/#/queue');
 const trigger=page.locator('#agents-needs-you');
 await trigger.click();
 const modal=page.getByRole('dialog',{name:'Needs You'}),body=modal.locator('.ui-body');
 const close=modal.getByLabel('Close dialog'),refresh=modal.getByRole('button',{name:'Refresh'});
 await expect(body.getByText('Check the preview')).toHaveCount(24);
 for(const [width,height] of [[1440,900],[390,844],[844,390]]){
  await page.setViewportSize({width,height});
  await body.evaluate(el=>el.scrollTop=0);
  const start=await refresh.boundingBox();
  await body.evaluate(el=>el.scrollTop=el.scrollHeight);
  expect(await body.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
  await expect(close).toBeInViewport({ratio:1});
  await expect(refresh).toBeInViewport({ratio:1});
  expect(await refresh.boundingBox()).toEqual(start);
 }
 offline=true;
 await refresh.click();
 await expect(modal.getByRole('status')).toContainText('Some sources were unavailable');
 await expect(body).toContainText('Recorded ticket next actions could not be read.');
 await close.click();
 await expect(trigger).toBeFocused();
});
