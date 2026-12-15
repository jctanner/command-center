type Binding={key:string;name:string;host:string;pane:string;instance:string;conversation:string};
type Target=Binding&{supported:boolean;transport:string;coordinator:boolean};
type Snapshot={
 policy:{revision:number;owner:Binding|null;paused:boolean;workers:{worker:Binding}[];reason:string};
 count:number;last_wake:number|null;
 pending:{seq:number;kind:string;batch?:string;at:number;details:{worker?:Binding;summary?:string;decision?:string;revision?:number}}[];
 history:{id:string;at:number;target:Binding;status:string;count:number}[];
};
const url='/api/v1/command/wakes';
const name=(v:Binding)=>[v.name,v.host,v.pane,v.instance.slice(0,8)].join(' · ');
const stamp=(at:number)=>new Date(at*1000).toLocaleString();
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
 readonly toggle=button('Wakes',()=>void this.open());
 readonly dialog=el('dialog');
 private body=el('section');
 private notice=el('p');
 private busy=false;
 private request=0;
 constructor(){
  this.dialog.className='cmd-wakes';this.dialog.setAttribute('aria-label','Coordinator wakes');
  this.notice.setAttribute('role','status');
  const header=el('header');
  header.append(el('strong','Coordinator wakes'),button('Refresh',()=>void this.open()),button('Close',()=>this.dialog.close()));
  this.dialog.append(header,this.notice,this.body);
  this.toggle.className='cmd-wake-toggle';
 }
 private badge(s:Snapshot){
  const status=!s.policy.owner?'Off':s.policy.paused?'Paused':'On';
  this.toggle.textContent='Wakes · '+status+(s.count?' · '+s.count+' pending':'');
  if(s.last_wake)this.toggle.append(el('small','Last '+new Date(s.last_wake*1000).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})));
  this.toggle.title=(s.policy.owner?name(s.policy.owner):'No coordinator designated')+' · '+s.count+' pending · Last wake '+(s.last_wake?stamp(s.last_wake):'never');
 }
 async refresh(){
  if(this.busy||this.dialog.open)return;
  const id=++this.request;
  try{const s=await get<Snapshot>(url);if(id===this.request)this.badge(s)}
  catch{if(id===this.request)this.toggle.textContent='Wakes · ?'}
 }
 private async open(){
  if(this.busy)return;
  if(!this.dialog.open)this.dialog.showModal();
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
 private async change(action:string,revision:number,fields:object={}){
  if(this.busy)return;
  this.busy=true;this.body.inert=true;this.request++;
  try{
   const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,revision,...fields}),signal:AbortSignal.timeout(35000)});
   if(!r.ok){this.notice.textContent=(await r.json()).error||'Refresh settings before making changes.';return}
   const s:Snapshot=await r.json();this.badge(s);
   this.busy=false;this.body.inert=false;if(this.dialog.open)await this.open();
  }catch{this.body.replaceChildren();this.notice.textContent='Change unconfirmed. Refresh to inspect the saved state.'}
  finally{this.busy=false;this.body.inert=false}
 }
 private render(s:Snapshot){
  const {policy:p}=s;
  const controls=el('div');
  if(p.owner){
   controls.append(button(p.paused?'Resume wakes':'Pause wakes',()=>this.change(p.paused?'resume':'pause',p.revision)));
   const disable=button('Disable',()=>this.change('disable',p.revision));disable.disabled=!!s.count;
   controls.append(disable);
  }
  this.body.replaceChildren(el('strong',p.owner?(p.paused?'Paused · ':'On · ')+name(p.owner):'Wakes are off'),controls);
  if(p.reason&&!p.paused)this.body.append(el('p',p.reason));
  this.body.append(el('p','Decision answers, watched workers’ final replies and completion reports can start a review turn. CC waits for Ready, batches for 30 seconds and allows six attempts per hour. No new permissions. Pausing keeps pending work.'));
  const settings=el('section');settings.className='wake-settings';
  settings.append(el('small','Checking process-linked agents…'));
  this.body.append(settings,el('h3','Inbox · '+s.count+' pending'));
  for(const item of s.pending){
   const d=item.details;
   const summary=d.worker?name(d.worker):'Decision '+d.decision+' · revision '+d.revision;
   const row=el('article');row.append(el('strong',item.kind+' · '+summary),el('small',stamp(item.at)+(item.batch?' · Batch '+item.batch:'')));
   if(d.summary)row.append(el('p',d.summary));
   this.body.append(row);
  }
  if(s.pending.length){
   const dismiss=button('Dismiss displayed items',()=>{
    if(confirm('Mark these '+s.pending.length+' items reviewed without another wake? Already submitted prompts cannot be recalled.'))void this.change('dismiss',p.revision,{events:s.pending.map(v=>v.seq)});
   });
   this.body.append(dismiss,el('small','Review pending items before changing targets. Acknowledgements are independent of chat read status.'));
  }
  this.body.append(el('h3','Activity · Last wake '+(s.last_wake?stamp(s.last_wake):'never')));
  for(const entry of s.history){
   const row=el('article');
   row.append(el('strong',entry.status+(entry.count?' · '+entry.count+' events':'')),el('small',stamp(entry.at)+' · '+name(entry.target)+(entry.count?' · '+entry.id:'')));
   this.body.append(row);
  }
 }
 private options(s:Snapshot,targets:Target[]){
  const root=this.body.querySelector('.wake-settings')!;
  const {policy:p}=s;
  const owner=el('select');owner.setAttribute('aria-label','Designated coordinator');
  owner.append(new Option('Choose a coordinator…',''));
  for(const v of targets.filter(t=>t.coordinator)){
   const option=new Option(name(v)+' · '+v.transport+(v.supported?'':v.transport==='acp'?' · Upgrade broker first':' · Unsupported'),v.key);
   option.disabled=!v.supported;owner.append(option);
  }
  owner.value=p.owner?.key||'';
  if(owner.selectedIndex<0)owner.selectedIndex=0;
  const workers=el('fieldset');workers.append(el('legend','Watch workers'));
  for(const v of targets.filter(t=>!t.coordinator)){
   const label=el('label'),input=el('input');input.type='checkbox';input.value=v.key;
   input.checked=p.workers.some(w=>w.worker.key===v.key);
   label.append(input,document.createTextNode(name(v)));workers.append(label);
  }
  for(const w of p.workers)if(!targets.some(t=>t.key===w.worker.key))workers.append(el('p','Unavailable · '+name(w.worker)));
  const save=button(p.owner?'Update and enable':'Enable wakes',()=>{
   const keys=Array.from(workers.querySelectorAll<HTMLInputElement>('input:checked'),v=>v.value);
   void this.change('configure',p.revision,{owner:owner.value,workers:keys});
  });
  const update=()=>{save.disabled=!!s.count||!owner.value||!!owner.selectedOptions[0]?.disabled};
  owner.onchange=update;update();
  root.replaceChildren(owner,el('small','Only linked sessions appear. Restarted agents require a fresh selection. Saving replaces this watch list.'),workers,save);
  if(targets.some(v=>v.coordinator&&v.transport==='acp'&&!v.supported)){
   root.prepend(el('p','Older ACP coordinators require Restart and update in Agents before they can receive idle-only wakes.'));
  }
  if(!targets.some(v=>v.coordinator))root.prepend(el('p','No process-linked CC-coordinator found.'));

 }
}
