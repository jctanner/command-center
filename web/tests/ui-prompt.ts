import {expect,type Page,type FrameLocator} from '@playwright/test';

export async function answerPrompt(scope:Page|FrameLocator,answer:boolean|string,expected:string[]=[]){
  const dialog=scope.locator('dialog.ui-dialog[data-size="compact"][open]');
  await expect(dialog).toBeVisible();
  for(const text of expected)await expect(dialog).toContainText(text);
  if(typeof answer==='string')await dialog.getByRole('textbox').fill(answer);
  if(answer===false)await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
  else await dialog.locator('button[type=submit]').click();
  await expect(dialog).toBeHidden();
}
