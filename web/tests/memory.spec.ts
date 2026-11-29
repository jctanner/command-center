import {test,expect} from '@playwright/test';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn,execFileSync,type ChildProcess} from 'node:child_process';
import {createServer} from 'node:net';
import {randomUUID} from 'node:crypto';

let dir:string,base:string,backend:ChildProcess;
const host=randomUUID(), first=randomUUID(), second=randomUUID(), destination=randomUUID();
function cli(...args:string[]){return JSON.parse(execFileSync('python3',[resolve('../coordinator/tools/cc_memory.py'),'--url',base,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));}
function save(id:string,entry:object,revision:number|null=null){
 const file=join(dir,'write.json');writeFileSync(file,JSON.stringify({id,revision,entry}),{mode:0o600});return cli('save','--input',file);
}
test.beforeAll(async()=>{
 dir=mkdtempSync(join(tmpdir(),'cc-memory-'));const config=join(dir,'config.toml');writeFileSync(config,'hosts = []\n');
 const server=createServer();const port=await new Promise<number>(r=>server.listen(0,'127.0.0.1',()=>r((server.address() as {port:number}).port)));await new Promise<void>(r=>server.close(()=>r()));
 base='http://127.0.0.1:'+port;
 backend=spawn(resolve(process.env.CC_BINARY||'../target/debug/command-center'),['--listen',base.slice(7),'--config',config,'--web-dir',resolve(process.env.CC_WEB_DIR||'dist-next')],{stdio:'ignore'});
 await expect.poll(async()=>{try{return (await fetch(base+'/api/v1/health')).status}catch{return 0}}).toBe(200);
 save(host,{type:'host',title:'m720q',aliases:['tiny server']});
 save(destination,{type:'host',title:'replacement host'});
 for(const [id,title] of [[first,'hooksink-ops'],[second,'markovd-ops']])save(id,{type:'vm',title,relationships:[{kind:'hosted_on',target:host,source:'CC-71'}]});
});
test.afterAll(async()=>{
 if(backend&&backend.exitCode===null){const done=new Promise<void>(r=>backend.once('exit',()=>r()));backend.kill('SIGTERM');await done;}
 if(dir)rmSync(dir,{force:true,recursive:true});
});

test('fresh coordinator and mobile workspace find sourced VM records and retain a move in history',async({page})=>{
 expect(cli('search','tiny server').map((e:{id:string})=>e.id)).toEqual([host]);
 const inventory=cli('get',host);
 expect(inventory.incoming.map((e:{title:string})=>e.title)).toEqual(['hooksink-ops','markovd-ops']);
 expect(inventory.incoming[0].relationships[0].source).toBe('CC-71');
 expect(inventory.incoming[0].observation).toBeNull();
 await page.setViewportSize({width:393,height:852});let terminal=0;page.on('websocket',w=>{if(w.url().includes('/terminal'))terminal++;});
 await page.goto(base+'/#/memory');const pane=page.locator('#memory-pane');
 await expect(pane).toBeVisible();
 await pane.getByRole('searchbox').fill('tiny server');await pane.getByRole('button',{name:'Search',exact:true}).click();await pane.getByRole('button',{name:'m720q · host',exact:true}).click();
 await pane.getByRole('button',{name:'hooksink-ops',exact:true}).click();
 await expect(pane).toContainText('Current operational state has not been verified.');
 await expect(pane).toContainText('CC-71');
 await pane.getByRole('button',{name:'Edit record',exact:true}).click();
 const edit=page.getByRole('dialog',{name:'Edit memory record'});await edit.getByLabel('Target record ID').fill(destination);await edit.getByLabel('Relationship source').fill('Migration note');await edit.getByRole('button',{name:'Save record',exact:true}).click();
 await expect(edit).toBeHidden();await expect(pane).toContainText('Migration note');
 await pane.getByRole('button',{name:'Revision history',exact:true}).click();
 await expect(pane.locator('.memory-history summary')).toHaveCount(2);
 const history=cli('history',first);
 expect(history.map((e:{relationships:{target:string}[]})=>e.relationships[0].target)).toEqual([destination,host]);
 expect(cli('get',host).incoming.map((e:{id:string})=>e.id)).toEqual([second]);
 expect(terminal).toBe(0);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
