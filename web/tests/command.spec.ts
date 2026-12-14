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
 const brief={kind:'review',question:'Which cut should we use for the narrated demo?',context:'The 45-second cut keeps the walkthrough moving. The longer version gives viewers time to read the terminal output.',source:'CC-186 · Demo review · cuts A and B',options:['A · Short cut','B · Full walkthrough','Request edits'],recommendation:'Keep the short cut and hold the final frame for three seconds.'};
 save({id,topic:'demo.cut',revision:0,action:'create',brief});
 const mutations:string[]=[];
 page.on('request',r=>{if(r.method()==='POST')mutations.push(new URL(r.url()).pathname)});
 await page.goto(base+'/#/command');
 const pane=page.locator('#command-pane');
 await expect(pane.getByRole('heading',{name:brief.question})).toBeVisible();
 await expect(page.locator('#memory-pane')).toBeHidden();
 await pane.getByText(brief.options[0],{exact:true}).click();
 const input=pane.getByRole('textbox');
 await expect(input).toHaveValue(brief.options[0]);
 await page.screenshot({path:'/tmp/cc-command-desktop.png'});
 await page.locator('#show-memory').click();
 await page.locator('#show-command').click();
 await expect(input).toHaveValue(brief.options[0]);
 await page.setViewportSize({width:393,height:852});
 await page.screenshot({path:'/tmp/cc-command-phone.png'});
 expect(await pane.evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
 await pane.getByText('Tomorrow',{exact:true}).click();
 await pane.getByText('Reopen now').click();
 await input.fill('Keep A with the extra hold');
 await pane.getByText('Record answer',{exact:true}).click();
 await expect(pane.getByText('Keep A with the extra hold')).toBeVisible();
 const [d]=cli('list');expect(d.status).toBe('answered');
 expect(d.revision).toBe(4);
 expect(mutations.filter(p=>p.includes('/decisions'))).toHaveLength(3);
 expect(mutations.some(p=>/outbox|message|approval/.test(p))).toBe(false);
 save({id,actor:'coordinator.claude',revision:4,action:'apply',evidence:'Updated cut verified'});
 await page.reload();await pane.getByText(/Completed +1/).click();
 await expect(pane.getByText('Updated cut verified')).toBeVisible();
 expect(cli('history',id)).toHaveLength(5);
 await expect(pane.getByRole('textbox')).toHaveCount(0);
});
test('a revised proposal cannot silently consume a stale draft',async({page})=>{
 const id=randomUUID();
 const brief={kind:'decision',question:'Which version?',context:'Two versions',source:'Example',options:['A','B'],recommendation:'A'};
 save({id,topic:'version',revision:0,action:'create',brief});
 await page.goto(base+'/#/command');
 const pane=page.locator('#command-pane');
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
