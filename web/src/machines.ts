import {confirmAction} from './ui/dialog';
export type Host = { tmux_parent?: string; tmux_server?: string; id: string; name: string; remote: boolean; connection_revision: string };
export function preferredServer(host: string) {
  try { return localStorage.getItem('cc.tmux.default.' + host) || host; } catch { return host; }
}
type Draft = { name: string; ssh: string | null; socket: string | null; ssh_config: string | null; ssh_jump: string | null };
type ConfiguredHost = Draft & { id: string };
type Settings = { revision: string; hosts: ConfiguredHost[] };
type BridgeStatus = { state: 'missing'|'outdated'|'current'; pi_home: string; destination: string; installed_hash: string|null; bundle_hash: string; connection_revision: string };
type BridgeReceipt = { id: string; phase: string; status?: BridgeStatus; note?: string };
const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
class RequestError extends Error { constructor(message: string, readonly status: number) { super(message); } }
async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`/api/v1${path}`, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const text = await response.text();
  let result;
  try { result = JSON.parse(text); } catch {
    throw new RequestError(text || `Request failed (${response.status})`, response.status);
  }
  if (!response.ok) throw new RequestError(result.error || `Request failed (${response.status})`, response.status);
  return result;
}
export function initMachines(onChange: (hosts: Host[]) => void, onClose:()=>void) {
  const form = el<HTMLFormElement>('machine-form');
  const name = el<HTMLInputElement>('machine-name'), kind = el<HTMLSelectElement>('machine-kind'), ssh = el<HTMLInputElement>('machine-ssh');
  const jump = el<HTMLInputElement>('machine-ssh-jump');
  const socket = el<HTMLInputElement>('machine-socket'), sshConfig = el<HTMLInputElement>('machine-ssh-config');
  const server = el<HTMLSelectElement>('machine-server');
  let routes: Host[] = [];
  function showServers() {
    const choices = routes.filter(h => h.tmux_parent === selected);
    el('machine-server-label').hidden = !selected || !!socket.value.trim() || !choices.length;
    if (!selected) return;
    server.replaceChildren(new Option('default', selected), ...choices.map(h => new Option(h.tmux_server, h.id)));
    server.value = preferredServer(selected);
    if (!server.value) server.value = selected;
  }
  server.onchange = () => {
    if (!selected) return;
    try { localStorage.setItem('cc.tmux.default.' + selected, server.value); say('Browser preference saved.'); }
    catch { say('Browser storage unavailable.', 'error'); }
  };
  socket.addEventListener('input', showServers);
  const feedback = el('machine-feedback'), reload = el('reload-machines');
  let settings: Settings = { revision: '', hosts: [] }, selected: string | undefined, dirty = false, busy = false, operation = 0, savedDraft = '';
  const bridgePanel=el('machine-pi-bridge'), bridgeFeedback=el('pi-bridge-feedback'), inspectBridge=el<HTMLButtonElement>('inspect-pi-bridge'), installBridge=el<HTMLButtonElement>('install-pi-bridge');
  let reviewedBridge:BridgeStatus|undefined;
  function resetBridge(){reviewedBridge=undefined;bridgePanel.hidden=!selected;installBridge.hidden=true;bridgeFeedback.textContent='';}
  function showBridge(value:BridgeStatus){
    reviewedBridge=value;
    bridgeFeedback.textContent=`On disk: ${value.state}. Pi home: ${value.pi_home}. File: ${value.destination}.`;
    installBridge.hidden=value.state==='current';
    installBridge.textContent=value.state==='missing'?'Install bridge…':'Update bridge…';
  }
  inspectBridge.onclick=()=>{const host=selected;if(!host)return;void run(async()=>{
    resetBridge();bridgeFeedback.textContent='Checking bridge…';
    try{showBridge(await request<BridgeStatus>(`/hosts/${encodeURIComponent(host)}/pi-bridge`));}
    catch(error){bridgeFeedback.textContent=String(error);}
  });};
  installBridge.onclick=async()=>{
    const host=selected,value=reviewedBridge;
    if(!host||!value||dirty||busy||value.state==='current')return;
    if(!await confirmAction(`${value.state==='missing'?'Install':'Replace'} the bundled pi bridge at ${value.destination} on ${name.value}?\nInstalled SHA-256: ${value.installed_hash||'missing'}\nBundled SHA-256: ${value.bundle_hash}\nNo running agent will be reloaded or restarted.`, 'Apply bridge', 'Review pi bridge')||host!==selected||reviewedBridge!==value||dirty||busy)return;
    const bytes=crypto.getRandomValues(new Uint8Array(16));bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
    const id=Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('').replace(/^(........)(....)(....)(....)(............)$/,'$1-$2-$3-$4-$5');
    const route=`/hosts/${encodeURIComponent(host)}/pi-bridge`;
    void run(async()=>{
      installBridge.hidden=true;reviewedBridge=undefined;bridgeFeedback.textContent=`Installing bridge. Receipt ${id}.`;
      let receipt:BridgeReceipt;
      try{receipt=await request<BridgeReceipt>(route,'POST',{id,connection_revision:value.connection_revision,destination:value.destination,expected_hash:value.installed_hash,bundle_hash:value.bundle_hash});}
      catch(error){
        try{receipt=await request<BridgeReceipt>(route+'/installs/'+id);}
        catch{bridgeFeedback.textContent=`${String(error)} Inspect bridge status before doing anything else. Receipt ${id}. No retry was made.`;return;}
      }
      if(receipt.phase==='verified'&&receipt.status){
        showBridge(receipt.status);
        bridgeFeedback.textContent+=` Verified install ${id}. Run /reload manually in an idle pi pane, then check its live status in Agents.`;
      }else bridgeFeedback.textContent=`Install ${receipt.phase}. ${receipt.note||'Check the file on disk before any further action.'} Receipt ${id}. No retry was made.`;
    });
  };
  function say(text = '', state = '') { feedback.textContent = text; feedback.dataset.state = state; }
  function controls() {
    el<HTMLFieldSetElement>('machine-fields').disabled = busy;
    inspectBridge.disabled=busy||dirty;installBridge.disabled=busy||dirty;
    for (const id of ['test-machine', 'save-machine', 'add-machine', 'remove-machine', 'confirm-remove', 'cancel-remove', 'reload-machines', 'close-machines']) el<HTMLButtonElement>(id).disabled = busy;
    for (const button of el('machine-list').querySelectorAll<HTMLButtonElement>('button')) button.disabled = busy;
  }
  function showConnection() {
    const remote = kind.value === 'ssh';
    el('ssh-jump-label').hidden = !remote; el('ssh-destination-label').hidden = !remote; el('ssh-config-label').hidden = !remote; ssh.required = remote;
  }
  function list() {
    el('ssh-jump-options').replaceChildren(...settings.hosts.filter(h => h.ssh && h.id !== selected).map(h => { const option = document.createElement('option'); option.value = h.ssh!; option.label = h.name; return option; }));
    el('machine-list').replaceChildren(...settings.hosts.map(host => {
      const button = document.createElement('button'); button.type = 'button'; button.textContent = host.name;
      button.className = host.id === selected ? 'selected' : ''; button.setAttribute('aria-current', String(host.id === selected));
      button.onclick = async () => { if (!busy && await discard()) fill(host); }; return button;
    }));
    controls();
  }
  function discard() { return !dirty || confirmAction('Discard unsaved machine changes?', 'Discard changes','Unsaved machine',true); }
  function fill(host?: ConfiguredHost) {
    operation++; selected = host?.id; dirty = false;
    name.value = host?.name ?? ''; kind.value = host?.ssh ? 'ssh' : 'local'; ssh.value = host?.ssh ?? ''; jump.value = host?.ssh_jump ?? '';
    socket.value = host?.socket ?? ''; showServers(); sshConfig.value = host?.ssh_config ?? ''; showConnection(); savedDraft = JSON.stringify(draft());
    el('remove-machine').hidden = !host; el('remove-confirm').hidden = true; reload.hidden = true; resetBridge(); say(); list(); name.focus();
  }
  function draft(): Draft {
    const optional = (value: string) => value.trim() || null;
    return { name: name.value.trim(), ssh: kind.value === 'ssh' ? optional(ssh.value) : null, socket: optional(socket.value), ssh_config: kind.value === 'ssh' ? optional(sshConfig.value) : null, ssh_jump: kind.value === 'ssh' ? optional(jump.value) : null };
  }
  function failed(error: unknown) {
    say(error instanceof Error ? error.message : String(error), 'error');
    if (error instanceof RequestError && error.status === 409) reload.hidden = false;
  }
  async function run(action: () => Promise<void>) {
    if (busy) return;
    busy = true; controls();
    try { await action(); } catch (error) { failed(error); }
    finally { busy = false; controls(); }
  }
  async function updateTabs() { onChange(await request<Host[]>('/hosts')); }
  function activate() {
    if(dirty||busy)return;
    void run(async () => {
      say('Loading machines…'); settings = await request<Settings>('/settings/hosts');
      fill(settings.hosts[0]);
    });
  };
  async function close() { if (await canLeave()) { operation++; onClose(); } }
  async function canLeave(){if(busy||!await discard())return false;dirty=false;return true;}
  el('close-machines').onclick = close;
  form.oninput = () => { dirty = JSON.stringify(draft()) !== savedDraft; operation++; resetBridge(); controls(); showConnection(); say(); };
  el('add-machine').onclick = async () => { if (!busy && await discard()) fill(); };
  reload.onclick = () => void run(async () => {
    settings = await request<Settings>('/settings/hosts'); list(); reload.hidden = true;
    say('Machine list reloaded. Your draft has been kept.');
  });
  el('test-machine').onclick = () => {
    if (!form.reportValidity()) return;
    const token = ++operation;
    void run(async () => {
      say('Testing connection…', 'pending');
      const result = await request<{ version: string; sessions: number }>('/settings/hosts/test', 'POST', draft());
      if (token === operation) say(`Connected · ${result.version} · ${result.sessions} session${result.sessions === 1 ? '' : 's'}`, 'success');
    });
  };
  form.onsubmit = event => {
    event.preventDefault();
    void run(async () => {
      say('Saving…', 'pending');
      const host = draft();
      settings = await request<Settings>(selected ? `/hosts/${encodeURIComponent(selected)}` : '/hosts', selected ? 'PUT' : 'POST', { revision: settings.revision, host });
      const saved = selected ? settings.hosts.find(h => h.id === selected) : settings.hosts.at(-1);
      fill(saved); say('Saved. Changes are live.', 'success'); await updateTabs();
    });
  };
  el('remove-machine').onclick = () => { el('remove-machine').hidden = true; el('remove-confirm').hidden = false; };
  el('cancel-remove').onclick = () => { el('remove-machine').hidden = false; el('remove-confirm').hidden = true; };
  el('confirm-remove').onclick = () => {
    if (!selected) return;
    void run(async () => {
      settings = await request<Settings>(`/hosts/${encodeURIComponent(selected!)}`, 'DELETE', { revision: settings.revision });
      fill(settings.hosts[0]); say('Machine removed. Its tmux sessions are still running.', 'success'); await updateTabs();
    });
  };
  return {activate,canLeave,setRoutes(next: Host[]) { routes = next; showServers(); }};
}
