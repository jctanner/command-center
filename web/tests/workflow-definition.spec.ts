import {test,expect} from '@playwright/test';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {execFileSync,spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {randomUUID} from 'node:crypto';

for(const width of [1440,390])test('review and edit isolated Markov draft '+width,async({page})=>{
 const dir=mkdtempSync(join(tmpdir(),'cc-definition-'));
 const config=join(dir,'config.toml'),manifest=join(dir,'policy.json');
 const id=randomUUID(),host='reader',endpoint='a'.repeat(64);
 const targets=Array.from({length:10},(_,i)=>({target:'watch-'+i,repo:'demo/repo',number:17+i,ticket:101+i}));
 writeFileSync(config,'[[hosts]]\nid="local"\nname="Studio"\nsocket='+JSON.stringify(join(dir,'unused.sock'))+'\n');
 writeFileSync(manifest,JSON.stringify({id,approval:'one-read-only-shadow',host,endpoint,
  slot:(Math.floor(Date.now()/60000)+600)*60,binary:'/not-a-real-secret-canary',sha256:'d'.repeat(64),targets}),{mode:0o600});
 const server=createServer();
 const port=await new Promise<number>(r=>server.listen(0,'127.0.0.1',()=>r((server.address()as {port:number}).port)));
 await new Promise<void>(r=>server.close(()=>r()));
 const base='http://127.0.0.1:'+port;
 let backend=spawn(resolve(process.env.CC_BINARY||'../target/debug/command-center'),['--listen',base.slice(7),'--config',config,'--web-dir',resolve(process.env.CC_WEB_DIR||'dist-next')],{stdio:'ignore',env:{PATH:process.env.PATH,HOME:dir,CC_MARKOV_SHADOW:manifest}});
 try{
  await expect.poll(async()=>{try{return (await fetch(base+'/api/v1/health')).status}catch{return 0}}).toBe(200);
  const execution={kind:'workflow',profile:'pr-watch',revision:1,notify:'digest',
   targets:Object.fromEntries(targets.map(t=>[t.target,t.ticket])),
   sources:Object.fromEntries(targets.map(t=>[t.target,'https://github.com/'+t.repo+'/pull/'+t.number]))};
  const schedule={id,revision:2,host,endpoint,execution,title:'Hourly review watch',timing:{kind:'cron',expression:'5 * * * *',timezone:'America/New_York'},enabled:false,singleton:true,path:'',provider:'',prompt:''};
  execFileSync('python3',['-c',`import sqlite3,sys
with sqlite3.connect(sys.argv[1]) as c:c.execute('insert into schedules values(?,2,NULL,?)',sys.argv[2:])`,join(dir,'config.board.sqlite3'),id,JSON.stringify(schedule)]);
  const url=base+'/api/v1/schedules/'+id+'/workflow';
  const headers={'X-CC-Workflow-View':'1',Origin:base,'Content-Type':'application/json'};
  expect((await fetch(url)).status).toBe(404);
  expect((await fetch(url,{headers,method:'POST',body:'{"revision":1}'})).status).toBe(409);
  const source=await(await fetch(url,{headers})).json();
  expect(JSON.stringify(source)).not.toContain('secret-canary');
  expect(source.files['watch.yaml']).toBe(readFileSync('../workflows/pr-watch/shadow/watch.yaml','utf8'));
  await page.setViewportSize({width,height:width===390?844:950});
  await page.goto(base+'/#/schedules');
  const row=page.locator('.schedule-row');
  await row.getByText('View workflow').click();
  const view=page.getByRole('dialog',{name:'Workflow definition'});
  await expect(view.locator('li')).toHaveCount(5);
  await expect(view).toContainText('SSH · reader');
  await expect(view.locator('.wd-target')).toHaveCount(10);
  await expect(view).toContainText('63759e9');
  expect(await view.evaluate(n=>n.scrollWidth<=n.clientWidth)).toBe(true);
  await view.locator('li').getByText('read.py').click();
  await expect(view.locator('pre')).toContainText('query($owner');
  await expect(view.locator('code[data-highlighted]')).toHaveCount(1);
  await view.getByText('targets.json').click();
  await expect(view.locator('.chat-token-number').first()).toBeVisible();
  await view.getByText('watch.yaml').click();
  await expect(view.locator('.chat-token-property').first()).toBeVisible();
  await expect(view.locator('pre')).toHaveText(source.files['watch.yaml']);
  await view.getByText('Close').click();
  await row.getByRole('button',{name:'Edit',exact:true}).click();
  const editor=page.locator('#code-editor .cm-content');
  await expect(editor).toContainText('ssh_shell_exec');
  await expect(page.locator('#editor-status')).toContainText('Workflow draft');
  await expect(page.locator('#file-tabs')).toContainText('targets.json');
  await expect(editor.locator('span').filter({hasText:'entrypoint'}).first()).toBeVisible();
  await page.screenshot({path:resolve('../.local/0292/Files-draft-'+width+'.png')});
  await editor.click();await page.keyboard.press('Control+Home');await page.keyboard.insertText('# draft only\n');
  await page.locator('#save-file').click();
  await expect(page.locator('#save-file')).toBeDisabled();
  await page.goto(base+'/#/schedules');
  await row.getByRole('button',{name:'Edit',exact:true}).click();
  await expect(editor).toContainText('# draft only');
  expect(await(await fetch(url,{headers})).json()).toEqual(source);
  const done=new Promise<void>(r=>backend.once('exit',()=>r()));backend.kill('SIGTERM');await done;
  const fallback=randomUUID();
  const paused={...schedule,id:fallback,execution:undefined,provider:'pi',title:'Hourly PR watch'};
  execFileSync('python3',['-c',`import sqlite3,sys
with sqlite3.connect(sys.argv[1]) as c:
 c.execute("insert or replace into wake_policy values(1,?)",('{"revision":1,"paused":false,"owner":{"key":"test","instance":"fixture","host":"local","pane":"%1","conversation":"test","name":"Test"},"workers":[],"reason":"fixture"}',))
 c.execute("insert into tickets values('fixture','0',?)",('{"number":123}',))
 c.execute("delete from schedules")
 c.execute("insert into schedules values(?,2,NULL,?)",sys.argv[2:])`,join(dir,'config.board.sqlite3'),fallback,JSON.stringify(paused)]);
  writeFileSync(manifest,JSON.stringify({id,approval:'hourly-read-only-watch',host,endpoint,fallback,watch_repositories:['gitlab.com/group/sub/repo'],
    slot:(Math.floor(Date.now()/3600000)+10)*3600+300,binary:'/unused',sha256:'d'.repeat(64),targets}));
  backend=spawn(resolve(process.env.CC_BINARY||'../target/debug/command-center'),['--listen',base.slice(7),'--config',config,'--web-dir',resolve(process.env.CC_WEB_DIR||'dist-next')],{stdio:'ignore',env:{PATH:process.env.PATH,HOME:dir,CC_MARKOV_WATCH:manifest}});
  const live=async()=>await(await fetch(url,{headers})).json();
  await expect.poll(async()=>{try{return (await live()).editable_targets}catch{return false}}).toBe(true);
  await page.goto(base+'/#/schedules');await page.reload();
  const watch=page.locator('.schedule-row[data-kind=workflow]');
  await watch.getByRole('button',{name:'Edit',exact:true}).click();
  await expect(editor).toContainText('ssh_shell_exec');
  await page.locator('#file-tabs').getByText(/targets.json/).first().click();
  await expect(editor).toContainText('watch-0');
  await editor.click();await page.keyboard.press('Control+a');
  await page.keyboard.insertText(JSON.stringify(targets.slice(0,9),null,2));
  await page.locator('#save-file').click();
  await expect(page.locator('#save-file')).toBeDisabled();
  await page.goto(base+'/#/schedules');
  await watch.getByText('View workflow').click();
  await view.getByText('Changes',{exact:true}).click();
  await view.getByText('Review saved changes').click();
  await expect(view.locator('.wd-minus')).toContainText('watch-9');
  expect((await live()).targets).toHaveLength(10);
  await view.screenshot({path:resolve('../.local/0292/Diff-'+width+'.png')});
  await view.getByRole('button',{name:'Apply',exact:true}).click();
  await expect(view).toHaveCount(0);
  await expect(watch).toContainText('9 targets');
  expect((await live()).targets).toHaveLength(9);
  await watch.getByText('View workflow').click();
  await view.getByText('Changes',{exact:true}).click();
  await expect(view.locator('.wd-plus')).toContainText('watch-9');
  await view.getByText('Roll back to previous list').click();
  await expect(view).toHaveCount(0);
  await expect(watch).toContainText('10 targets');
  expect((await live()).pins).toEqual(source.pins);
  const tool=(...args:string[])=>JSON.parse(execFileSync('python3',[resolve('../coordinator/tools/cc_watch.py'),'--url',base,'--schedule',id,...args],{encoding:'utf8'}));
  const mr='https://gitlab.com/group/sub/repo/-/merge_requests/8';
  const added=tool('add',mr,'--instance','fixture','--revision',String(tool('list').revision),'--ticket','123','--until-closed','--note','Check release');
  expect(tool('receipt',added.operation_id)).toEqual(added);
  await page.reload();
  await expect(watch).toContainText('11 targets');
  await watch.getByText('View workflow').click();
  await expect(view).toContainText('GitLab · group/sub/repo');
  await expect(view).toContainText('Check release · Until merged or closed');
  tool('remove',mr,'--instance','fixture','--revision',String(added.revision));
  expect(tool('list').targets).toHaveLength(10);
 }finally{
  if(backend.exitCode===null){const done=new Promise<void>(r=>backend.once('exit',()=>r()));backend.kill('SIGTERM');await done;}
  rmSync(dir,{recursive:true,force:true});
 }
});
