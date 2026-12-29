import { test, expect } from '@playwright/test';
import { copyFileSync, mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';

test('automatic sockets separate identical panes, agents and session selections', async ({ page }) => {
  test.setTimeout(55000);
  const dir = mkdtempSync(join(tmpdir(), 'cc-discovery-'));
  const env = { ...process.env, TMUX_TMPDIR: dir, TMUX: '', HOME: dir };
  const socketDir = join(dir, 'tmux-' + process.getuid!());
  function tmux(server: string, ...args: string[]) {
    const r = spawnSync('tmux', ['-L', server, ...args], { env, encoding: 'utf8' });
    if (r.status) throw Error(r.stderr);
    return r.stdout.trim();
  }
  let backend: ChildProcess | undefined;
  const start = (name: string) => tmux(name, '-f', '/dev/null', 'new-session', '-d', '-s', 'shared',
    '-n', name, '-c', dir, join(dir,'codex'));
  try {
    copyFileSync('/bin/cat', join(dir,'codex'));
    mkdirSync(join(dir,'.codex'));
    start('work');
    symlinkSync(join(socketDir,'work'),join(socketDir,'alias'));
    writeFileSync(join(socketDir,'junk'),'ignored');
    const port = await new Promise<number>(resolve => {
      const s = createServer();
      s.listen(0, '127.0.0.1', () => {
        const port = (s.address() as {port:number}).port;
        s.close(()=>resolve(port));
      });
    });
    const base = 'http://127.0.0.1:' + port;
    const config = join(dir, 'config.toml');
    writeFileSync(config, '[[hosts]]\nid="local"\nname="Desktop"\n');
    backend = spawn(resolve(process.env.CC_BINARY || '../target/debug/command-center'), [
      '--listen', '127.0.0.1:' + port, '--config', config, '--web-dir', resolve(process.env.CC_WEB_DIR || 'dist')
    ], {env,stdio:'pipe'});
    await expect.poll(async()=>fetch(base+'/api/v1/health').then(r=>r.status).catch(()=>0)).toBe(200);
    await page.goto(base+'/#/terminal');
    const sessions = page.locator('#sessions');
    await expect(page.locator('#connection')).toHaveText('Attached',{timeout:12000});
    await expect(sessions.locator('option')).toHaveText(['shared']);
    await expect(page.locator('#machines button')).toHaveCount(1);
    const hosts = await (await fetch(base+'/api/v1/hosts')).json();
    expect(hosts.map((h:any)=>h.tmux_server || 'default')).toEqual(['default','work']);
    expect((await (await fetch(base+'/api/v1/settings/hosts')).json()).hosts).toHaveLength(1);
    await page.locator('#open-settings').click();
    await page.locator('#machine-fields summary').click();
    await page.locator('#machine-server').selectOption({label:'work'});
    await page.locator('#show-terminal').click();
    await page.locator('#new-session').click();
    const dialog = page.getByRole('dialog',{name:'New tmux session'});
    await expect(dialog.getByLabel('Server')).toHaveValue(hosts[1].id);
    await dialog.getByRole('button',{name:'Cancel'}).click();
    start('default');
    await expect(sessions.locator('option')).toHaveText(['default / shared','work / shared'],{timeout:10000});
    await sessions.selectOption({label:'default / shared'});
    await expect(page.locator('#windows')).toContainText('default');
    await sessions.selectOption({label:'work / shared'});
    await expect(page.locator('#windows')).toContainText('work');
    await expect(page.locator('#connection')).toHaveText('Attached');
    await page.locator('.xterm-helper-textarea').focus();
    await page.keyboard.type('ONLY_WORK'); await page.keyboard.press('Enter');
    await expect.poll(()=>tmux('work','capture-pane','-p','-t','%0')).toContain('ONLY_WORK');
    expect(tmux('default','capture-pane','-p','-t','%0')).not.toContain('ONLY_WORK');
    await page.locator('#show-queue').click();
    await expect(page.locator('.queue-card')).toHaveCount(2,{timeout:15000});
    const queue = await (await fetch(base+'/api/v1/queue')).json();
    expect(new Set(queue.hosts.map((h:any)=>h.items[0].id)).size).toBe(2);
    expect(queue.hosts.every((h:any)=>h.items[0].pane==='%0')).toBeTruthy();
    tmux('work','kill-server');
    await expect(page.locator('.queue-card')).toHaveCount(1,{timeout:18000});
    await page.locator('#show-terminal').click();
    await expect(page.locator('#windows')).toContainText('default');
  } finally {
    backend?.kill('SIGTERM');
    for (const name of ['default','work']) spawnSync('tmux',['-L',name,'kill-server'],{env});
    rmSync(dir,{recursive:true,force:true});
  }
});
