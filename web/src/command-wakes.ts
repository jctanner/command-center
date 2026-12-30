import {confirmAction,panel} from './ui/dialog';
type Binding={key:string;name:string;host:string;pane:string;instance:string;conversation:string};
type Target=Binding&{supported:boolean;transport:string;coordinator:boolean};
type Snapshot={
 policy:{muted?:Binding[];watch_all?:boolean;revision:number;owner:Binding|null;paused:boolean;workers:{worker:Binding}[];reason:string};
 decision_warning?:string|null;count:number;last_wake:number|null;
 hourly_cap:number;worker_attempts:number;cap_reached:boolean;next_wake_at:number|null;
 batch_seconds:number;worker_batch_seconds:number;
 pending:{seq:number;kind:string;batch?:string;at:number;details:{worker?:Binding;summary?:string;decision?:string;revision?:number}}[];
 history:{id:string;at:number;target:Binding;status:string;count:number}[];
};
const url='/api/v1/command/wakes';
// Collapse only the expected paused state. Keep unfamiliar and uncertain warnings visible.
const pausedAnswer=(s:Snapshot)=>s.policy.paused&&s.decision_warning==='Decision waiting. Coordinator wakes are paused.';
const name=(v:Binding)=>[v.name,v.host,v.pane,v.instance.slice(0,8)].join(' · ');
const stamp=(at:number)=>new Date(at*1000).toLocaleString();
function capNotice(s:Snapshot){
 if(s.policy.paused||!s.cap_reached||!s.next_wake_at)return '';
 const time=new Date(s.next_wake_at*1000).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 return 'Worker cap reached · '+s.count+' waiting · Next wake eligible at '+time+' if ready';
}
function el<K extends keyof HTMLElementTagNameMap>(tag:K,text=''){
 const node=document.createElement(tag);node.textContent=text;return node;
}
function button(text:string,click:()=>void){
 const node=el('button',text);node.type='button';node.onclick=click;return node;
}
async function get<T>(path:string):Promise<T>{
 const response=await fetch(path,{cache:'no-store',signal:AbortSignal.timeout(25000)});
 if(!response.ok)throw Error('Unable to load coordinator wakes.');
 return response.json();
}
export class CommandWakes {
 readonly warning=button('',()=>void this.open());
 readonly toggle=button('Wakes',()=>void this.open());
 readonly dialog=el('dialog');
 private body=el('section');
 private notice=el('p');
 private resume=button('Checking coordinator…',()=>{});
 private recovery=el('section');
 private inbox=el('section');
 private busy=false;
 private request=0;
 constructor(private inline?:HTMLElement){
  this.dialog.className='cmd-wakes';this.dialog.setAttribute('aria-label','Coordinator wakes');
  this.notice.setAttribute('role','status');
  const refresh=button('Refresh',()=>void this.open());
  if(inline){
   inline.hidden=true;inline.className='cmd-wakes coordinator-settings';inline.setAttribute('aria-label','Coordinator wakes');
   const header=el('header');
   header.append(el('strong','Coordinator wakes'),refresh);
   inline.append(header,this.notice,this.body);
  }else{
   const close=button('Close',()=>this.dialog.close());
   panel(this.dialog,el('h2','Coordinator wakes'),[this.notice,this.body],close,[refresh,close]);
  }
  this.warning.hidden=true;
  this.warning.className='cmd-decision-warning';
  this.warning.setAttribute('aria-live','polite');
  this.toggle.className='cmd-wake-toggle';
 }
 setVisible(show:boolean){
  if(!this.inline||this.inline.hidden===!show)return;
  this.inline.hidden=!show;
  if(show)void this.open();
  else ++this.request;
 }
 private badge(s:Snapshot){
  this.warning.textContent=pausedAnswer(s)?'Answer queued · Wakes paused':s.decision_warning??'';
  this.warning.hidden=!s.decision_warning;
  const status=!s.policy.owner?'Off':s.policy.paused?'Paused':'On';
  const coverage=s.policy.owner?(s.policy.watch_all?'All agents':s.policy.workers.length+' selected'):'';
  this.toggle.textContent=s.policy.paused?'Wakes paused · '+s.count:'Wakes · '+s.count;
  this.toggle.classList.toggle('cmd-held',!!s.decision_warning||s.policy.paused);
  this.warning.classList.toggle('cmd-queued',pausedAnswer(s));
  this.toggle.setAttribute('aria-label','Wakes · '+status+' · '+s.count+' pending');
  this.toggle.title=[this.warning.textContent,capNotice(s),status,coverage,s.policy.muted?.length?s.policy.muted.length+' muted':'',s.policy.owner?name(s.policy.owner):'No coordinator designated',s.cap_reached?'':s.count+' pending','Last wake '+(s.last_wake?stamp(s.last_wake):'never')].filter(Boolean).join(' · ');
 }
 async refresh(){
  if(this.busy||this.dialog.open)return;
  const id=++this.request;
  try{const s=await get<Snapshot>(url);if(id===this.request)this.badge(s)}
  catch{if(id===this.request){
   this.toggle.textContent='Wakes · ?';this.toggle.removeAttribute('aria-label');
   this.toggle.title='Wake status unavailable';
  }}
 }
 private async open(){
  if(this.busy)return;
  if(!this.inline&&!this.dialog.open)this.dialog.showModal();
  const id=++this.request;
  this.notice.textContent='Checking wake settings…';this.body.replaceChildren();
  try{
   const s=await get<Snapshot>(url);
   if(id!==this.request)return;
   this.badge(s);this.render(s);this.notice.textContent='';
   const targets=await get<Target[]>(url+'/targets');
   if(id===this.request)this.options(s,targets);
  }catch{if(id===this.request)this.notice.textContent='Unable to load fresh settings or agents. Refresh to check.'}
 }
 private showError(message:string){
  this.notice.textContent=message;
  this.notice.scrollIntoView({block:'center'});
 }
 private async change(action:string,revision:number,fields:object={}){
  if(this.busy)return;
  this.busy=true;this.body.inert=true;this.request++;this.notice.textContent='Updating wakes…';
  try{
   const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,revision,...fields}),signal:AbortSignal.timeout(35000)});
   if(!r.ok){
    const message=(await r.json()).error||'Refresh settings before making changes.';
    if(action==='resume'&&r.status===409&&(this.dialog.open||this.inline?.hidden===false)){
     this.busy=false;this.body.inert=false;
     await this.open();
    }
    this.showError(message);
    return;
   }
   const s:Snapshot=await r.json();this.badge(s);
   this.busy=false;this.body.inert=false;if(this.dialog.open||this.inline?.hidden===false)await this.open();
  }catch{this.body.replaceChildren();this.notice.textContent='Change unconfirmed. Refresh to inspect the saved state.'}
  finally{this.busy=false;this.body.inert=false}
 }
 private render(s:Snapshot){
  const {policy:p}=s;
  const controls=el('div');
  if(p.owner){
   if(p.paused){
    this.resume=button('Checking coordinator…',()=>this.change('resume',p.revision));
    this.resume.disabled=true;
    controls.append(this.resume);
   }else controls.append(button('Pause wakes',()=>this.change('pause',p.revision)));
   const disable=button('Disable',()=>this.change('disable',p.revision));disable.disabled=!!s.count;
   controls.append(disable);
  }
  this.body.replaceChildren(el('strong',p.owner?(p.paused?'Paused · ':'On · ')+name(p.owner):'Wakes are off'),controls);
  this.recovery=el('section');

  this.body.append(el('small',s.count+' pending · Last wake '+(s.last_wake?stamp(s.last_wake):'never')));
  if(s.decision_warning)this.body.append(el('p',pausedAnswer(s)?'You answered a decision. Its delivery to the coordinator is waiting for wakes to resume.':s.decision_warning));
  const hold=capNotice(s)||p.reason;
  if(hold&&!p.paused)this.body.append(el('p',hold));
  this.body.append(el('p','Decision answers bypass the worker limit. CC groups answers after '+(s.batch_seconds??5)+' seconds of quiet, waiting up to 15 seconds. Worker replies and reports batch for '+(s.worker_batch_seconds??90)+' seconds. Each waits for Ready and its own previous review. Pausing keeps pending work.'));
  if(p.owner&&s.hourly_cap!=null){
   const form=el('form'),label=el('label','Worker wakes per hour '),limit=el('input');
   form.className='wake-limit';limit.type='number';limit.min='1';limit.max='60';limit.required=true;
   limit.value=String(s.hourly_cap);label.append(limit);
   const save=el('button','Save limit');save.type='submit';save.disabled=true;
   limit.oninput=()=>{save.disabled=!limit.validity.valid||limit.valueAsNumber===s.hourly_cap;};
   form.onsubmit=event=>{
    event.preventDefault();
    if(!save.disabled)void this.change('set_limit',p.revision,{hourly_cap:limit.valueAsNumber});
   };
   form.append(label,save,el('small',s.worker_attempts+' of '+s.hourly_cap+' attempts in the last 60 minutes. Choose 1–60. Saving changes only the limit.'));
   const batch=el('form'),seconds=el('input'),batchLabel=el('label','Worker batch (seconds) '),apply=el('button','Save batch');
   batch.className='wake-limit';seconds.type='number';seconds.min='15';seconds.max='300';seconds.required=true;
   seconds.value=String(s.worker_batch_seconds??90);batchLabel.append(seconds);
   apply.type='submit';apply.disabled=true;
   seconds.oninput=()=>{apply.disabled=!seconds.validity.valid||seconds.valueAsNumber===s.worker_batch_seconds};
   batch.onsubmit=e=>{e.preventDefault();if(!apply.disabled)void this.change('set_batch',p.revision,{worker_batch_seconds:seconds.valueAsNumber})};
   batch.append(batchLabel,apply,el('small','Choose 15–300 seconds. Decision timing stays the same.'));
   this.body.append(form,batch);
  }
  const settings=el('section');settings.className='wake-settings';
  settings.append(el('small','Checking process-linked agents…'));
  this.inbox=el('section');
  this.inbox.append(el('h3','Inbox · '+s.count+' pending'));
  this.body.append(settings,this.inbox);
  for(const item of s.pending){
   const d=item.details;
   const summary=d.worker?name(d.worker):'Decision '+d.decision+' · revision '+d.revision;
   const row=el('article');row.append(el('strong',item.kind+' · '+summary),el('small',stamp(item.at)+(item.batch?' · Batch '+item.batch:'')));
   if(d.summary)row.append(el('p',d.summary));
   this.inbox.append(row);
  }
  if(s.pending.length){
   const dismiss=button('Dismiss displayed items',async()=>{
    if(await confirmAction('Mark these '+s.pending.length+' items reviewed without another wake? Already submitted prompts cannot be recalled.', 'Dismiss items','Mark reviewed?'))void this.change('dismiss',p.revision,{events:s.pending.map(v=>v.seq)});
   });
   this.inbox.append(dismiss,el('small','Review pending items before changing targets. Acknowledgements are independent of chat read status.'));
  }
  const digest=el('details');
  digest.append(el('summary','Routing preview · delivery unchanged'));
  digest.ontoggle=async()=>{
   if(!digest.open||digest.children.length>1)return;
   const status=el('small','Checking comparison…');digest.append(status);
   try{
    const report=await get<{events:{worker:string;at:number;signal:string;would_route:string;nearby_actions:string[]}[]}>(url+'/routing');
    const rows=report.events.filter(e=>['digest','direct_chat'].includes(e.would_route));
    status.textContent=rows.length+' of '+report.events.length+' replies would move out of immediate review. Showing the latest 20. Nearby actions are possible follow-ups.';
    for(const row of rows.slice(0,20)){
     const entry=el('article');
     entry.append(el('strong',row.worker+' · '+(row.would_route==='digest'?'Progress':'Direct chat')),el('small',stamp(row.at)+(row.nearby_actions.length?' · Check possible follow-up':'')));
     digest.append(entry);
    }
   }catch{status.textContent='Routing comparison unavailable.'}
  };
  this.body.append(digest,el('h3','Wake history'));
  if(!s.history.length)this.body.append(el('small','No activity recorded.'));
  for(const entry of s.history){
   const row=el('article');
   row.append(el('strong',entry.status+(entry.count?' · '+entry.count+' events':'')),el('small',stamp(entry.at)+' · '+name(entry.target)+(entry.count?' · '+entry.id:'')));
   this.body.append(row);
  }
 }
 private options(s:Snapshot,targets:Target[]){
  const root=this.body.querySelector('.wake-settings')!;
  const {policy:p}=s;
  const ownerLabel=el('label','Designated coordinator');
  const owner=el('select');ownerLabel.append(owner);ownerLabel.className='wake-owner';owner.setAttribute('aria-label','Designated coordinator');
  owner.append(new Option('Choose a coordinator…',''));
  for(const v of targets.filter(t=>t.coordinator)){
   const option=new Option(name(v)+' · '+v.transport+(v.supported?'':v.transport==='acp'?' · Upgrade broker first':' · Unsupported'),v.key);
   option.disabled=!v.supported;owner.append(option);
  }
  if(p.paused&&p.owner){
   const eligible=targets.some(t=>t.coordinator&&t.supported&&t.key===p.owner!.key);
   if(eligible){
    this.resume.textContent='Resume wakes';
    this.resume.disabled=false;
   }else{
    this.resume.remove();
    this.body.firstElementChild!.after(this.recovery);
    const available=targets.some(t=>t.coordinator&&t.supported);
    const step=s.count
     ? 'Review the inbox below. Dismiss displayed items only if they no longer need a wake. Then select a live coordinator.'
     : available?'Select a live coordinator below and choose Update and enable.':'No eligible coordinator is connected. Refresh after the coordinator is available.';
    this.recovery.append(el('strong','The saved coordinator is unavailable.'),el('p',step));
    // Put the next required action above the rate controls and worker list.
    this.recovery.after(s.count?this.inbox:root);
   }
  }
  owner.value=p.owner?.key||'';
  if(owner.selectedIndex<0)owner.selectedIndex=0;
  const mode=el('label'),all=el('input');all.type='checkbox';all.checked=!!p.watch_all;
  mode.append(all,document.createTextNode('Watch all agents'));
  const note=el('small');
  const workers=el('fieldset');workers.append(el('legend','Watch workers'));
  if(!targets.some(t=>!t.coordinator))workers.append(el('small','No linked workers available. Decision answers can still trigger reviews.'));
  for(const v of targets.filter(t=>!t.coordinator)){
   const label=el('label'),input=el('input');input.type='checkbox';input.value=v.key;
   input.defaultChecked=p.workers.some(w=>w.worker.key===v.key);input.dataset.instance=v.instance;
   label.append(input,document.createTextNode(name(v)+(p.muted?.some(b=>b.key===v.key)?' · Muted in Agents':'')));workers.append(label);
  }
  if(!p.watch_all)for(const w of p.workers)if(!targets.some(t=>t.key===w.worker.key))workers.append(el('p','Unavailable · '+name(w.worker)));
  const save=button(p.owner?'Update and enable':'Enable wakes',()=>{
   const keys=Array.from(workers.querySelectorAll<HTMLInputElement>('input:checked'),v=>v.value);
   void this.change('configure',p.revision,all.checked?{owner:owner.value,workers:[],watch_all:true}:{owner:owner.value,workers:keys});
  });
  const count=el('small');
  const update=()=>{
   const instance=targets.find(v=>v.key===owner.value)?.instance;
   for(const input of workers.querySelectorAll('input')){
    const self=input.dataset.instance===instance;
    input.disabled=self||all.checked;
    input.checked=!self&&(all.checked||input.defaultChecked);
   }
   note.textContent=all.checked?'Watches current and future linked workers on every machine, including restarts and resumes. Coordinators are excluded. Existing replies are skipped on discovery.':'Only checked workers are watched. Select replacements again after a restart.';
   const n=workers.querySelectorAll('input:checked').length;
   count.textContent=all.checked?n+' linked workers · automatic coverage':n+' of 256 workers selected';
   save.disabled=!!s.count||!owner.value||!!owner.selectedOptions[0]?.disabled||(!all.checked&&n>256);
  };
  workers.onchange=event=>{
   if(event.target instanceof HTMLInputElement)event.target.defaultChecked=event.target.checked;
   update();
  };
  all.onchange=update;
  owner.onchange=update;update();
  root.replaceChildren(ownerLabel,el('small','Restarting the designated coordinator always requires a fresh selection.'),mode,note,workers,count,save);
  for(const v of targets.filter(t=>t.coordinator&&t.transport==='acp'&&!t.supported)){
   root.prepend(el('p',v.name+' needs an updated broker. In Agents, choose Restart and update for this coordinator when idle, then refresh here and select the new process.'));
  }
  if(!targets.some(v=>v.coordinator))root.prepend(el('p','No process-linked CC-coordinator found.'));

 }
}
