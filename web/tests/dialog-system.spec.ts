import { test,expect } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync,rmSync,writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve,join } from 'node:path';
import { createServer } from 'node:net';
import { answerPrompt } from './ui-prompt';

let dir:string, base:string, server:ChildProcess;
test.beforeAll(async()=>{
  dir=mkdtempSync(join(tmpdir(),'cc-dialog-'));
  const socket=createServer();
  await new Promise<void>(r=>socket.listen(0,'127.0.0.1',r));
  const address='127.0.0.1:'+(socket.address() as {port:number}).port;
  await new Promise<void>(r=>socket.close(()=>r()));
  base='http://'+address;
  const config=join(dir,'config.toml');
  writeFileSync(config,'hosts = []\n');
  server=spawn(resolve(process.env.CC_BINARY||'../target/debug/command-center'),
    ['--listen',address,'--config',config,'--web-dir',resolve(process.env.CC_WEB_DIR||'dist')],{stdio:'ignore'});
  await expect.poll(()=>fetch(base+'/api/v1/health').then(r=>r.status).catch(()=>0)).toBe(200);
});
test.afterAll(()=>{server?.kill();if(dir)rmSync(dir,{recursive:true,force:true})});

for(const [width,height] of [[390,844],[844,390],[1280,720],[1440,900],[1920,1080]]){
  test.describe('viewport '+width,()=>{
  test.use({hasTouch:width<900,isMobile:width<900});
  test('visible actions and draft protection at '+width,async({page})=>{
    await page.setViewportSize({width,height});
    if(height===390)await page.emulateMedia({reducedMotion:'reduce'});
    for(const [tab,name,trigger] of [['memory','New memory record','New record'],['schedules','New schedule','New schedule']]){
      await page.goto(base+'/#/'+tab);
      const open=page.getByRole('button',{name:trigger,exact:true});
      await open.click();
      const dialog=page.getByRole('dialog',{name,exact:true});
      const save=dialog.locator('.ui-primary'),close=dialog.getByRole('button',{name:'Close dialog'});
      const input=dialog.locator('input').first();
      await expect(input).toBeFocused();
      await expect(input).toHaveCSS('min-height',width<900?'44px':'38px');
      await expect(save).toBeInViewport({ratio:1});
      await expect(close).toBeInViewport({ratio:1});
      await input.fill('Do not lose this');
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog',{name:'Discard unsaved changes?'}).getByText('Cancel')).toBeFocused();
      await answerPrompt(page,false);
      await expect(input).toBeFocused();
      await expect(input).toHaveValue('Do not lose this');
      const body=dialog.locator('.ui-body');
      const before=await save.boundingBox();
      if(tab==='memory')await dialog.getByText('Observation',{exact:true}).click();
      else await dialog.getByText('Preview next runs',{exact:true}).click();
      await body.evaluate(e=>e.scrollTop=e.scrollHeight);
      await expect(save).toBeInViewport({ratio:1});
      await expect(close).toBeInViewport({ratio:1});
      expect(await body.evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1);
      if(width<=680)expect((await save.boundingBox())!.y).toBe(before!.y);
      await close.click();
      await answerPrompt(page,true);
      await expect(dialog).toBeHidden();
      await expect(open).toBeFocused();
    }
  });
  });
}
for(const [width,height] of [[390,844],[1280,720]]){
 test('gallery visual baseline '+width,async({page})=>{
  await page.setViewportSize({width,height});
  await page.goto(base+'/ui.html');
  await page.getByRole('button',{name:'Form',exact:true}).click();
  const form=page.getByRole('dialog');
  await expect(form).toHaveScreenshot('form-'+width+'.png',{maxDiffPixelRatio:0.01,animations:'disabled'});
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'Confirmation'}).click();
  await expect(form.getByText('Cancel')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('status')).toHaveText('Cancelled');
  await page.locator('#themes').selectOption('catppuccin-latte');
  await page.getByRole('button',{name:'Workspace'}).click();
  await expect(form).toHaveCSS('color-scheme','light');
  await expect(form.locator('.ui-primary')).toBeInViewport({ratio:1});
  expect(await page.evaluate(()=>localStorage.getItem('cc.theme'))).toBeNull();
 });
}
