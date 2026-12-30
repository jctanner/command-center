import {highlightChatCode} from './chat-code';
import {confirmAction,panel} from './ui/dialog';

export function uuid(){
 const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;
 return Array.from(b,n=>n.toString(16).padStart(2,'0')).join('').replace(/^(........)(....)(....)(....)(............)$/,'$1-$2-$3-$4-$5');
}
type Definition={
 name:string;operation:string;machine:string;singleton:true;
 timing:{kind:'cron';expression:string;timezone:string};
 parameters:{poll_seconds?:number};
};
type Snapshot={id:string;revision:number;enabled:boolean;job:{definition:Definition;sha256:string}};
type Detail=Snapshot&{workflow:{matches:boolean;markov_revision:string;files:Record<string,string>}};
type Preview={job:Snapshot['job'];next_runs:number[];registration_allowed:boolean};
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text='')=>{
 const node=document.createElement(tag);node.textContent=text;return node;
};
async function request<T>(path:string,body?:unknown):Promise<T>{
 const r=await fetch('/api/v1/jobs/'+path,{cache:'no-store',signal:AbortSignal.timeout(15000),
  method:body?'POST':'GET',body:JSON.stringify(body),
  headers:{'Content-Type':'application/json','X-CC-Workflow-View':'1'}});
 const data=await r.json();
 if(!r.ok)throw Error(data.error||'Job unavailable. Refresh Schedules.');
 return data;
}

export function showJob(parent:HTMLDialogElement,item:{id:string;revision:number;host:string;title:string},host:string,edit:boolean,refresh:()=>void){
 const dialog=el('dialog'),form=el('form'),content=el('div'),status=el('p','Loading job…');
 dialog.className='schedule-job';status.className='ui-feedback';
 const title=edit?'Edit paused job':'Workflow definition';
 dialog.setAttribute('aria-label',title);
 const close=el('button',edit?'Cancel':'Close'),preview=el('button','Preview next runs'),save=el('button','Save paused');
 close.type=save.type='button';preview.type='submit';save.className='ui-button ui-primary';
 save.disabled=preview.disabled=true;
 let dirty=false;
 close.onclick=async()=>{
  if(!dirty||await confirmAction('Your edits will be lost.','Discard changes','Discard unsaved changes?',true))dialog.close();
 };
 dialog.oncancel=e=>{e.preventDefault();close.click();};
 status.setAttribute('role','status');
 panel(dialog,el('h2',title),[content,status],close,edit?[preview,close,save]:[close],edit?'form':'workspace',form);
 parent.after(dialog);
 dialog.onclose=()=>dialog.remove();dialog.showModal();
 const id=encodeURIComponent(item.id);
 void request<Detail>(id).then(data=>{
  if(!dialog.open)return;
  const {job,workflow}=data,d=job.definition;
  const pi=d.operation==='ensure-pi-node.v1',harness=d.operation==='harness-update.v1';
  if(data.id!==item.id||data.revision!==item.revision||d.machine!==item.host||(!pi&&!harness&&d.operation!=='observatory-collect.v1')||(edit&&data.enabled))
   throw Error('Job changed. Refresh Schedules.');
  status.textContent='';
  content.append(el('strong',d.operation+' · '+host+' · revision '+data.revision),
   el('p','Singleton · '+(data.enabled?'Enabled':'Paused')+' · Exceptions wake Gordon'));
  if(!workflow.matches)content.append(el('p','Current catalog and bundled steps could not be verified against this saved job. Review the current version before saving.'));
  if(!edit){
   const steps=el('ol');
   if(harness)steps.append(el('li','Detect Claude Code, Codex and pi on '+host+'. Skip missing tools.'),
    el('li','Use native Claude, managed pi or a writable npm prefix. Check managed pi Node first.'),
    el('li','Verify and record versions independently. Report failures without restarting agents or using sudo.'));
   else if(pi)steps.append(el('li','Check Python and the managed pi wrapper on '+host+'.'),
    el('li','Keep Node 22.19 or newer. Otherwise verify the Node 22 download against SHA-256 and switch ~/.local/share/pi-node/current.'),
    el('li','Verify pi 1.11.0 in a clean environment.'));
   else steps.append(el('li','Check health and collector status on '+host+' over SSH. Skip if busy.'),
    el('li','Trigger one collection if idle. Never retry an uncertain trigger.'),
    el('li','Poll only its run ID for up to '+d.parameters.poll_seconds+' seconds.'),
    el('li','Write the outcome to a private receipt. Notify Gordon on exceptions only.'));
   content.append(el('h3',d.name),el('p',d.timing.expression+' · '+d.timing.timezone),
    el('h3','Steps in order'),steps,el('p','Markov '+workflow.markov_revision+' · Definition SHA-256 '+job.sha256));
   for(const [name,text] of Object.entries({'job.json':JSON.stringify(d,null,2),...workflow.files})){
    const details=el('details'),pre=el('pre'),code=el('code',text);
    code.className='language-'+(name.endsWith('.py')?'python':name.endsWith('.json')?'json':'yaml');
    pre.append(code);details.append(el('summary',name),pre);content.append(details);
   }
   highlightChatCode(content);
   return;
  }
  const fields=el('div'),slots=el('ol');fields.className='ui-fields';
  const input=(label:string,value:string)=>{
   const wrap=el('label',label),field=el('input');field.required=true;field.value=value;
   wrap.className='ui-field';wrap.append(field);fields.append(wrap);return field;
  };
  const name=input('Name',d.name),cron=input('Cron expression',d.timing.expression),
   zone=input('IANA timezone',d.timing.timezone),budget=pi||harness?null:input('Polling budget in seconds',String(d.parameters.poll_seconds));
  name.maxLength=80;if(budget){budget.type='number';budget.min='20';budget.max='1800';}
  fields.append(el('p','Saving invalidates any pending approval. Enabling requires a new Command decision.'),slots);
  content.append(fields);preview.disabled=false;
  let generation=0,reviewed:Preview|undefined;
  form.oninput=()=>{dirty=true;generation++;reviewed=undefined;save.disabled=true;slots.replaceChildren();status.textContent='';};
  form.onsubmit=async e=>{
   e.preventDefault();
   const seq=++generation;
   reviewed=undefined;save.disabled=true;slots.replaceChildren();status.textContent='Checking…';
   try{
    const result=await request<Preview>('preview',{...d,name:name.value.trim(),
     timing:{...d.timing,expression:cron.value.trim(),timezone:zone.value.trim()},parameters:budget?{poll_seconds:budget.valueAsNumber}:{}});
    if(seq!==generation||!dialog.open)return;
    if(!result.registration_allowed)throw Error('Job registration is unavailable.');
    const format=new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short',timeZone:result.job.definition.timing.timezone});
    slots.append(...result.next_runs.map(t=>el('li',format.format(t*1000))));
    reviewed=result;save.disabled=false;status.textContent='';slots.scrollIntoView({block:'nearest'});
   }catch(error){if(seq===generation)status.textContent=String(error);}
  };
  save.onclick=async()=>{
   if(!reviewed||save.disabled)return;
   const operation_id=uuid();
   fields.inert=true;preview.disabled=save.disabled=close.disabled=true;
   status.textContent='Saving…';
   try{
    await request(id,{operation_id,revision:data.revision,...reviewed.job});
    dialog.close();refresh();
   }catch(error){
    status.textContent=String(error)+' Check job and operation '+operation_id+' before another edit.';
   }finally{close.disabled=false;status.scrollIntoView({block:'nearest'});}
  };
 }).catch(error=>{status.textContent=String(error);});
}
