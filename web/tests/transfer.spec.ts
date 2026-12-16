import {test,expect} from '@playwright/test';
import {mkdtempSync,mkdirSync,writeFileSync,existsSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn,type ChildProcess} from 'node:child_process';
import {createServer} from 'node:net';
import {randomUUID,createHash} from 'node:crypto';

const sha=(value:string)=>createHash('sha256').update(value).digest('hex');
test('trusted browser approves exactly one copy per click, with a separate phone decline',async({page})=>{
 const root=mkdtempSync(join(tmpdir(),'cc-copy-web-'));
 const cfg=join(root,'cc.toml'),policy=join(root,'policy');
 const server=createServer();
 const port=await new Promise<number>(done=>server.listen(0,'127.0.0.1',()=>done((server.address() as {port:number}).port)));
 await new Promise<void>(done=>server.close(()=>done()));
 const base='http://127.0.0.1:'+port;
 let backend:ChildProcess|undefined;
 const stop=async()=>{
  if(backend&&backend.exitCode===null&&backend.signalCode===null){
   const done=new Promise<void>(resolve=>backend!.once('exit',()=>resolve()));
   backend.kill();await done;
  }
 };
 const start=async(pin='')=>{
  backend=spawn(resolve(process.env.CC_BINARY||'../target/debug/command-center'),['--listen',base.slice(7),'--config',cfg,
   '--web-dir',resolve(process.env.CC_WEB_DIR||'dist-next')],{cwd:root,env:{HOME:root,PATH:'/usr/bin:/bin',
    CC_TRANSFER_POLICY:policy,CC_TRANSFER_BROWSER_KEYS:pin},stdio:'ignore'});
  await expect.poll(async()=>{try{return (await fetch(base+'/api/v1/health')).status}catch{return 0}}).toBe(200);
 };
 try{
  for(const h of ['source','destination']){
   mkdirSync(join(root,h));
   writeFileSync(cfg,`[[hosts]]\nid="${h}"\nname="${h} machine"\n`,{flag:'a'});
   writeFileSync(policy,`[routes.example.${h}]\nhost="${h}"\nroot="${root}/${h}"\nendpoint="${sha(JSON.stringify([h,null,null,null]))}"\n`,{flag:'a',mode:0o600});
  }
  await start();
  await page.goto(base+'/#/command');
  const dialog=page.locator('.cmd-panel');
  const open=()=>page.getByRole('button',{name:'Toggle decisions'}).click();
  await open();
  await dialog.getByText('File copy key',{exact:true}).click();
  await dialog.getByRole('button',{name:'Create browser key'}).click();
  const code=dialog.locator('.cmd-key-setup code');
  await expect(code).toHaveText(/^[A-Za-z0-9+/]{43}=$/);
  const pin=await code.innerText();
  expect(await page.evaluate(()=>new Promise<boolean>(resolve=>{
   const db=indexedDB.open('cc-transfer-key');
   db.onsuccess=()=>{const r=db.result.transaction('keys').objectStore('keys').get('approver');r.onsuccess=()=>resolve(r.result.privateKey.extractable)};
  }))).toBe(false);
  await page.goto('about:blank');await stop();await start(pin);
  const hosts=await (await fetch(base+'/api/v1/hosts')).json();
  const side=(host:string,path:string)=>({host,path,connection_revision:hosts.find((h:any)=>h.id===host).connection_revision});
  const name='example archive <b>report.tar.gz';
  const data='Synthetic file only',src=join(root,'source',name),dest=join(root,'destination','private','folder',name);
  writeFileSync(src,data);
  async function prepare(path:string){
   const response=await fetch(base+'/api/v1/transfers/prepare',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},
    body:JSON.stringify({id:randomUUID(),route:'example',source:side('source',src),destination:side('destination',path),size:data.length,sha256:sha(data)})});
   expect(response.status).toBe(200);return response.json();
  }
  const one=await prepare(dest);
  const sent:string[]=[];
  page.on('request',req=>{if(req.method()==='POST')sent.push(new URL(req.url()).pathname)});
  const detail=dialog.locator('.cmd-copy');
  for(const width of [1920,390]){
   const copy=width===1920?one:await prepare(dest+'.second');
   await page.setViewportSize({width,height:width===1920?1080:844});
   await page.goto(base+'/#/command');await page.reload();await open();
   await dialog.locator('.cmd-copy-card').click();
   for(const text of [src,copy.request.destination.path,sha(data),data.length+' bytes','source machine','destination machine'])await expect(detail).toContainText(text);
   await expect(detail.locator('b')).toHaveCount(0);
   await expect(detail.getByText(width===1920?join(root,'destination','private','folder'):'None',{exact:true})).toBeVisible();
   expect(await detail.evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
   const confirm=detail.getByRole('button',{name:'Confirm one copy'});
   await expect(confirm).toBeVisible();
   await confirm.evaluate(b=>(b as HTMLButtonElement).click());
   expect(existsSync(copy.request.destination.path)).toBe(false);
   if(process.env.CC_COPY_SCREENSHOTS){
    await page.screenshot({path:join(process.env.CC_COPY_SCREENSHOTS,width+'.png')});
    if(width===390){
     await confirm.scrollIntoViewIfNeeded();
     await page.screenshot({path:join(process.env.CC_COPY_SCREENSHOTS,'390-actions.png')});
    }
   }
   await (width===1920?confirm:detail.getByRole('button',{name:'Decline'})).click();
   await expect(detail).toContainText(width===1920?'Copied and verified.':'Copy declined.');
   expect(sent.filter(p=>p.endsWith('/start')).length).toBe(width===1920?1:2);
   expect(sent.filter(p=>p.includes('/decisions'))).toHaveLength(0);
  }
  expect(readFileSync(dest,'utf8')).toBe(data);
  expect(existsSync(dest+'.second')).toBe(false);
 }finally{await stop();rmSync(root,{recursive:true,force:true})}
});
