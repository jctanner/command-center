type WindowUsage={pool:string;minutes:number;at:number;resets_at:number|null;used_percent:number};
type Source={key:string;machine:string;provider:string;revision:number;alias:string;checking:boolean;failed:boolean;
 windows:WindowUsage[];agents:{name:string;state:string;model:string|null;tokens:number|null;transport:string;limit:string|null}[]};
type Snapshot={at:number;sources:Source[]};
function node<K extends keyof HTMLElementTagNameMap>(tag:K,text=''){const el=document.createElement(tag);el.textContent=text;return el;}
const url='/api/v1/command/capacity';
const name=(p:string)=>p==='claude'?'Claude':p==='codex'?'Codex':p;
const duration=(m:number)=>m%1440===0?m/1440+'d':m%60===0?m/60+'h':m+'m';
const level=(left:number)=>left<=15?'critical':left<=30?'watch':'normal';
async function load():Promise<Snapshot>{
 const r=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(25000)});
 if(!r.ok)throw Error('Capacity unavailable');
 return r.json();
}
function resetHint(at:number,reset:number|null){
 if(!reset||reset<=at)return 'Awaiting reset information';
 const mins=Math.ceil((reset-at)/60);
 const countdown=mins>=1440?Math.floor(mins/1440)+'d '+Math.floor(mins%1440/60)+'h':
  mins>=60?Math.floor(mins/60)+'h '+mins%60+'m':mins+'m';
 const local=new Date(reset*1000).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'});
 return 'Resets '+local+' · in '+countdown;
}
type Reading={label:string;reset?:string;left?:number;tip:string;limited?:boolean};
const rank=(r:Reading)=>r.limited?-1:r.left??Infinity;
function providerLabel(s:Source){
 if(s.provider==='pi'||s.provider.startsWith('pi/')){
  if(s.agents.some(a=>a.model?.toLowerCase().includes('glm')))return 'GLM';
  const upstream=s.provider.slice(3);
  return upstream&&upstream!=='unknown'?upstream:'Pi';
 }
 return name(s.provider);
}
export class Capacity {
 toggle=node('button','Capacity');
 dialog=node('dialog');
 private body=node('section');
 private busy=false;
 private tip=node('div');
 private showTip(r:Reading,cell:HTMLElement){
  if(document.documentElement.classList.contains('compact-client'))return;
  const tip=this.tip,box=this.toggle.getBoundingClientRect();
  tip.dataset.level=cell.dataset.level;
  tip.replaceChildren(node('b',r.label),' · ',node('strong',r.limited?'Limit':r.left==null?'Stale':r.left+'% remaining'),node('small',r.reset||r.tip));
  document.body.append(tip);
  tip.style.left=Math.max(6,Math.min(box.left,innerWidth-tip.offsetWidth-6))+'px';
  tip.style.top=Math.max(6,box.top-tip.offsetHeight-10)+'px';
 }
 constructor(){
  this.tip.className='capacity-tip';this.tip.setAttribute('role','tooltip');
  this.toggle.onpointerleave=()=>this.tip.remove();
  this.toggle.onblur=()=>this.tip.remove();
  window.addEventListener('resize',()=>this.tip.remove());
  document.addEventListener('keydown',e=>{if(e.key==='Escape')this.tip.remove()});
  this.toggle.type='button';this.toggle.className='capacity-strip';
  this.toggle.setAttribute('aria-haspopup','dialog');
  this.meters([]);
  this.dialog.className='capacity-panel';this.dialog.setAttribute('aria-label','Provider capacity');
  const close=node('button','Close'),header=node('header');
  close.onclick=()=>this.dialog.close();header.append(node('strong','Provider capacity'),close);
  this.dialog.append(header,this.body);this.toggle.onclick=()=>{this.tip.remove();this.dialog.showModal();void this.refresh()};
 }
 async refresh(){
  if(this.busy)return;
  this.busy=true;
  try{this.render(await load())}
  catch{this.meters([]);this.body.textContent='Capacity unavailable. Waiting for the next refresh.'}
  finally{this.busy=false}
 }
 private meters(readings:Reading[]){
  this.tip.remove();
  const windows=new Map<string,Reading>();
  if(!readings.length){
   this.toggle.textContent='Capacity';
   this.toggle.setAttribute('aria-label','Capacity · no allowance data');
   delete this.toggle.dataset.level;
   return;
  }
  for(const r of readings){
   const prev=windows.get(r.label);
   if(!prev||rank(r)<rank(prev))windows.set(r.label,r);
  }
  const ordered=[...windows.values()].sort((a,b)=>a.label.localeCompare(b.label));
  const first=ordered.reduce((a,b)=>rank(b)<rank(a)?b:a);
  this.toggle.dataset.level=rank(first)===Infinity?'unknown':level(rank(first));
  this.toggle.setAttribute('aria-label','Capacity · '+(first.limited?'Limited':first.left==null?'?':first.left+'%'));
  this.toggle.replaceChildren(...ordered.map(r=>{
   const cell=node('span'),track=node('span'),fill=node('span');
   cell.className='capacity-cell';cell.setAttribute('aria-label',r.tip);
   cell.onpointerenter=e=>{if(e.pointerType!=='touch')this.showTip(r,cell)};
   cell.onpointerleave=()=>this.tip.remove();
   if(first===r)cell.dataset.primary='true';
   cell.dataset.level=rank(r)===Infinity?'unknown':level(rank(r));
   track.className='capacity-track';
   if(r.left!=null){fill.style.width=r.left+'%';track.append(fill)}
   cell.append(node('span',r.label),node('b',r.limited?'Limit':r.left==null?'—':r.left+'%'));
   if(!r.limited)cell.append(track);
   return cell;
  }));
 }
 private render({at,sources}:Snapshot){
  const groups=new Map<string,Source[]>();
  for(const s of sources){
   const key=JSON.stringify([s.provider,s.alias||null,s.alias?null:s.key]);
   const list=groups.get(key)||[];list.push(s);groups.set(key,list);
  }
  const readings:Reading[]=[];
  const nodes:HTMLElement[]=[];
  for(const list of groups.values()){
   const s=list[0],card=node('article'),label=(s.provider==='pi/unknown'?'Pi':name(s.provider))+' · '+(s.alias||s.machine);
   card.append(node('strong',label));
   const latest=new Map<string,WindowUsage & {machine:string}>();
   for(const src of list)for(const win of src.windows){
    const key=win.pool+win.minutes,prev=latest.get(key);
    if(!prev||win.at>prev.at||win.at===prev.at&&win.used_percent>prev.used_percent)latest.set(key,{...win,machine:src.machine});
   }
   for(const w of latest.values()){
    const left=Math.floor(100-w.used_percent),age=at-w.at;
    // Keep the last observation for 10% of the window, with a one-hour floor.
    const maxAge=Math.max(3600,w.minutes*60*0.1);
    const minutesAgo=Math.max(0,Math.floor(age/60));
    const observed=minutesAgo<60?minutesAgo+'m ago':Math.floor(minutesAgo/60)+'h '+minutesAgo%60+'m ago';
    const fresh=age<=maxAge&&age>=-30&&(w.resets_at===null||w.resets_at>at);
    const row=node('div'),pool=w.pool.startsWith('seven_day_')?' '+w.pool.slice(10):'';
    row.className='quota-window';
    const value=node('b',duration(w.minutes)+pool+' · '+(fresh?left+'% left':'Unknown · stale'));
    row.append(value);
    if(fresh){
     const meter=node('progress');meter.max=100;meter.value=left;meter.setAttribute('aria-label','Remaining capacity');
     row.dataset.level=level(left);row.append(meter);
    }
    const reset=w.resets_at&&w.resets_at>at?'Resets '+new Date(w.resets_at*1000).toLocaleString()+' (in '+duration(Math.ceil((w.resets_at-at)/60))+')':'Awaiting reset information';
    readings.push({label:providerLabel(s)+' '+(w.minutes===10080?'wk':duration(w.minutes))+pool,
     left:fresh?left:undefined,reset:resetHint(at,w.resets_at),tip:label+' · '+value.textContent+' · observed '+observed+' · '+reset});
    row.append(node('small',reset+' · '+w.machine+' · '+(s.provider==='codex'?'log':'default CLI')+' · '+observed));
    card.append(row);
   }
   if(!latest.size){
    const provider=providerLabel(s);
    const display=s.provider.startsWith('pi/')&&provider!=='Pi'?'pi/'+provider:provider;
    card.append(node('p',list.some(x=>x.checking)?'Checking usage…':display+': no allowance data'));
   }
   for(const src of list){
    if(src.failed)card.append(node('small',src.machine+' · CLI usage unavailable'));
    for(const agent of src.agents){
     const line=node('div');line.className='capacity-agent';
     line.append(node('span',agent.name+' · '+agent.state.replaceAll('_',' ')),node('small',[src.machine,agent.transport,agent.model,agent.tokens!=null?agent.tokens.toLocaleString()+' conversation tokens':''].filter(Boolean).join(' · ')));
     if(agent.limit){readings.push({label:providerLabel(src),limited:true,tip:label+' · '+agent.limit});line.append(node('b',agent.limit));line.dataset.level='critical'}
     card.append(line);
    }
   }
   nodes.push(card);
  }
  this.meters(readings);
  this.body.replaceChildren(node('p','Lowest fresh headroom across linked agents. Machine defaults are provisional. Group accounts in Settings → Providers. Conversation totals do not measure quota.'),...nodes);
  if(!nodes.length)this.body.append(node('p','No process-linked agents available.'));
 }
}

export class ProviderSettings {
 pane=node('section');
 private generation=0;
 constructor(){this.pane.hidden=true;this.pane.className='provider-settings'}
 async setVisible(visible:boolean){
  this.pane.hidden=!visible;const id=++this.generation;if(!visible)return;
  this.pane.textContent='Loading providers…';
  try{
   const snapshot=await load();if(id!==this.generation)return;
   this.pane.replaceChildren(node('h2','Provider accounts'),node('p','Use the same label on machines sharing a provider account. Leave blank to separate machines. One default account per provider per machine. Labels only affect Capacity. Never enter credentials.'));
   for(const s of snapshot.sources){
    const form=node('form'),label=node('label',name(s.provider)+' · '+s.machine),input=node('input'),save=node('button','Save'),status=node('small');
    input.placeholder='Separate account';input.value=s.alias;input.maxLength=48;label.append(input);
    form.append(label,save,status);this.pane.append(form);
    form.onsubmit=async event=>{
     event.preventDefault();if(save.disabled)return;save.disabled=input.disabled=true;status.textContent='Saving…';
     try{
      const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key:s.key,revision:s.revision,alias:input.value})});
      if(!r.ok)throw Error((await r.json()).error||'Refresh provider settings.');
      s.revision++;input.value=input.value.trim();status.textContent='Saved';
     }catch(e){status.textContent=String(e)}finally{save.disabled=input.disabled=false}
    };
   }
   if(!snapshot.sources.length)this.pane.append(node('p','No active providers.'));
  }catch{if(id===this.generation)this.pane.textContent='Unable to load providers.'}
 }
}
