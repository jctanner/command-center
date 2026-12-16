import {Telemetry} from './telemetry';
import {Capacity} from './capacity';
import {previews,type DecisionImage} from './decision-images';
import {CommandApprovals,type ApprovalCard} from './command-approvals';
import {CommandWakes} from "./command-wakes";
import {CommandOrbit} from './command-orbit';
import type {QueueTarget} from './queue';

import './command.css';

import {transferControls,type CopyPreview} from './transfer-key';
type Decision = {
 id:string; topic:string; revision:number; actor:string; updated_at:number;
 status:'open'|'snoozed'|'answered'|'applied'|'superseded';
 brief:{images?:DecisionImage[];about?:string;if_deferred?:string;consequences?:string[];references?:{title:string;url:string}[];request?:string;comparison?:{label:string;values:string[]}[];recommended_index?:number;kind:'decision'|'review';question:string;context:string;source:string;options:string[];recommendation:string};
 answer?:string; evidence?:string; until?:number;
};
function el<K extends keyof HTMLElementTagNameMap>(tag:K,text='',cls=''){
 const node=document.createElement(tag);node.textContent=text;node.className=cls;return node;
}
function button(text:string,run:()=>void){
 const node=el('button',text);node.type='button';node.onclick=run;return node;
}
async function read<T>(path:string):Promise<T>{
 const response=await fetch('/api/v1/'+path,{cache:'no-store',signal:AbortSignal.timeout(20000)});
 if(!response.ok)throw Error('Unable to refresh '+path);
 return response.json();
}
const time=(t:number)=>new Date(t*1000).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
function msgForChat(preferred:string,count:number,loaded:boolean){
 if(!loaded)return 'Checking coordinators…';
 if(preferred)return 'Selected coordinator unavailable. Choose a live coordinator to resume chatting.';
 return count?'Choose a coordinator above to open its conversation.':'No live CC-coordinator found. Your saved decisions are still available.';
}
const groups=['Your decisions','In progress','Later','Completed'];
const group=(d:Decision)=>d.status==='open'?0:d.status==='answered'?1:d.status==='snoozed'?2:3;

export class CommandWorkspace {
 private capacity=new Capacity();
 private telemetry=new Telemetry();
 private observedComposer:HTMLFormElement|null=null;
 private composerSize=new ResizeObserver(()=>{
  const form=this.observedComposer;
  if(!form?.isConnected)return;
  const stage=this.main.parentElement!;
  const clearance=stage.getBoundingClientRect().bottom-form.getBoundingClientRect().top;
  stage.style.setProperty('--composer-clearance',Math.ceil(clearance)+'px');
 });
 private wakes=new CommandWakes();
 private root=document.getElementById('command-pane')!;
 private list=el('aside');
 private detail=el('article');
 private status=el('div','','cmd-status');
 private chats=el('select');
 private queue=document.getElementById('queue-pane')!;
 private anchor=document.createComment('Agents');
 private main=el('div','','cmd-main');
 readonly orbit:CommandOrbit;
 private approvals:CommandApprovals;
 private copies:CopyPreview[]=[];
 private copyId='';
 private copyDetail=el('article','','cmd-copy');
 private copyUnavailable=false;
 private showCopy(copy:CopyPreview){
  this.showDecisions();
  this.copyId=copy.request.id;
  this.list.hidden=true;this.back.hidden=false;this.copyDetail.hidden=false;
  const r=copy.request;
  const display=this.copyDetail;
  display.replaceChildren(el('small','File copy · '+r.route,'cmd-kicker'),
   el('h2','Copy this file to '+copy.destination_name+'?'),
   el('p','The original stays on '+copy.source_name+'. Only this file is included.'));
  for(const [label,name,side] of [['From',copy.source_name,r.source],['To',copy.destination_name,r.destination]] as const){
   const block=el('div','','cmd-copy-path');
   block.append(el('strong',label+' · '+name),el('code',side.path),el('small',side.host));
   display.append(block);
  }
  display.append(el('strong',r.size.toLocaleString()+' bytes'),el('span',' · 256 MiB maximum'),
   el('strong','Expected SHA-256','cmd-label'),el('code',r.sha256),
   el('strong','Private folders to create (0700)','cmd-label'));
  const parts=r.destination.path.split('/').slice(0,-1);
  if(!copy.create.length)display.append(el('p','None'));
  for(let i=0;i<copy.create.length;i++)display.append(el('code',parts.slice(0,parts.length-copy.create.length+i+1).join('/')));
  display.append(el('p','Owner only (0600) · Never overwrite · No extraction'),
   el('small','Expires '+new Date(copy.expires*1000).toLocaleString()+' · '+r.id),
   transferControls(copy,()=>{
    if(this.copyId===r.id)this.copyId='settled';
    void this.load();
   }));
  display.scrollTop=0;
 }
 private async loadCopies(gen:number,request:number){
  let copies:CopyPreview[]=[];
  let unavailable=false;
  try{copies=await read<CopyPreview[]>('transfers/pending')}catch{unavailable=true}
  if(gen!==this.generation||request!==this.request)return;
  this.copies=copies;this.copyUnavailable=unavailable;
  if(this.copyId&&this.copyId!=='settled'&&!copies.some(c=>c.request.id===this.copyId)){
   this.showDecisions();
   this.error.textContent=unavailable?'Could not refresh file copies.':'This file copy is no longer pending.';
  }
  this.render();
 }
 updateApprovals(cards:ApprovalCard[]){
  this.approvals.update(cards);this.updateCount();
 }
 private updateCount(){
  const n=this.approvals.count;
  this.toggle.textContent='Decisions · '+(this.items.filter(d=>group(d)===0).length+this.copies.length)+(n?' · '+n+' blocked':'');
  this.toggle.classList.toggle('cmd-blocked',n>0);
  this.toggle.setAttribute('aria-label',n?'Toggle decisions · '+n+' blocked':'Toggle decisions');
 }
 private panel=el('dialog','','cmd-panel');
 private toggle=button('Decisions',()=>this.showDecisions());
 private history=button('History',()=>this.showHistory(!this.full));
 private full=false;
 private initialized=false;
 private close=button('Close',()=>this.panel.close());
 private back=button('All decisions',()=>this.showDecisions());
 private error=el('div','','cmd-status');
 private motion=button('Pause',()=>{
  const paused=this.motion.textContent==='Pause';
  this.motion.setAttribute('aria-pressed',String(paused));this.orbit.setPaused(paused);this.motion.textContent=paused?'Play':'Pause';
 });
 private preferred='';
 private active=false;
 private visible=false;
 private choices='';
 private ask=button('Discuss',()=>this.discuss());
 private selectedBrief?:Decision;
 private items:Decision[]=[];
 private selected='';
 private drafts=new Map<string,{revision:number;text:string}>();
 private timer?:number;
 private generation=0;
 private busy=false;
 private shelf=0;
 private signature='';
 private listSignature='';
 constructor(prompts:(button:HTMLButtonElement)=>void,select:()=>void,private refreshQueue:()=>void,openAgent:(target:QueueTarget)=>void){
  this.approvals=new CommandApprovals(target=>{this.panel.close();openAgent(target)},refreshQueue);
  this.orbit=new CommandOrbit(openAgent);
  const bar=el('div','','cmd-bar'),body=el('div','','cmd-body');
  const live=button('Live prompts',()=>prompts(live));
  this.queue.before(this.anchor);
  this.status.setAttribute('role','status');
  this.chats.setAttribute('aria-label','Coordinator');
  try{this.preferred=localStorage.getItem('cc.command.coordinator')||''}catch{}
  this.chats.onchange=()=>{
   this.preferred=this.chats.value;
   try{localStorage.setItem('cc.command.coordinator',this.preferred)}catch{}
   select();
  };
  bar.append(this.chats,this.toggle,this.history,live,this.wakes.toggle,this.telemetry.toggle,this.motion,button('Refresh',()=>{this.refresh();this.refreshQueue()}));
  this.toggle.setAttribute('aria-label','Toggle decisions');
  this.motion.title='Pause or resume Gordon';
  this.detail.className='cmd-brief';
  const heading=el('div','','cmd-panel-heading');
  heading.append(this.back,this.ask,this.close);
  this.panel.setAttribute('aria-label','Decisions');
  this.error.setAttribute('role','status');
  this.panel.append(heading,this.error,this.list,this.detail,this.copyDetail);
  this.copyDetail.hidden=true;
  this.panel.onclose=()=>{this.copyId='';this.copyDetail.hidden=true;this.approvals.collapse();this.main.classList.remove('reviewing');this.syncOrbit()};
  this.main.append(this.orbit.element,this.capacity.toggle);
  const stage=el('div','','cmd-stage');stage.append(this.main,this.telemetry.panel);
  body.append(bar,stage);this.root.append(this.status,body,this.panel,this.wakes.dialog,this.capacity.dialog);
 }
 private syncOrbit(){
  this.orbit.setVisible(this.visible&&!this.full&&!this.panel.open);
 }
 private showHistory(value:boolean){
  const history=this.queue.querySelector<HTMLElement>('.agent-history');
  const bottom=history&&history.scrollHeight-history.clientHeight-history.scrollTop<60;
  this.full=value;
  this.main.classList.toggle('full-history',value);
  this.history.textContent=value?'Gordon':'History';
  this.history.setAttribute('aria-pressed',String(value));
  this.syncOrbit();
  if(history&&bottom)history.scrollTop=history.scrollHeight;
 }
 private showDecisions(d?:Decision){
  this.copyId='';this.copyDetail.hidden=true;
  this.approvals.collapse();
  if(d){
   this.shelf=group(d);this.selected=d.id;this.render();
  }
  this.list.hidden=!!d;this.detail.hidden=!d;
  this.back.hidden=!d;this.ask.hidden=!d||!this.active;
  this.error.textContent='';
  this.main.classList.add('reviewing');
  if(!this.panel.open)this.panel.showModal();
  this.syncOrbit();this.close.focus();
 }
 setVisible(value:boolean){
  if(this.visible===value)return;
  this.visible=value;
  clearInterval(this.timer);this.generation++;
  if(!value){
   this.telemetry.show(false);this.capacity.dialog.close();this.wakes.dialog.close();
   this.panel.close();
   this.main.append(this.orbit.element,this.capacity.toggle);
   this.syncOrbit();
   this.anchor.after(this.queue);

   return;
  }
  this.main.prepend(this.queue);this.syncOrbit();
  this.refresh();
  this.timer=window.setInterval(()=>{if(!document.hidden&&!this.busy){void this.load();void this.wakes.refresh();void this.capacity.refresh()}},12000);
 }
 private refresh(){
  void this.capacity.refresh();
  void this.wakes.refresh();
  this.status.textContent='';
  void this.load();
 }
 choose(choices:{id:string;key:string;label:string}[],loaded:boolean){
  // A stale preference only needs human resolution when there are multiple candidates.
  if(choices.length&&(!this.preferred||(choices.length===1&&choices[0].key!==this.preferred))){
   this.preferred=choices[0].key;
   try{localStorage.setItem('cc.command.coordinator',this.preferred)}catch{}
  }
  const current=choices.find(c=>c.key===this.preferred);
  const signature=JSON.stringify([choices,this.preferred,loaded]);
  if(signature!==this.choices){
   this.choices=signature;
   this.chats.replaceChildren();
   if(!current){
    const msg=!loaded?'Checking coordinators…':this.preferred?'Coordinator unavailable':'No coordinator found';
    const option=new Option(msg,'');option.disabled=true;this.chats.append(option);
   }
   for(const c of choices)this.chats.append(new Option(c.label,c.key));
   this.chats.value=current?.key||'';
   this.chats.disabled=!choices.length;
   this.main.dataset.prompt=msgForChat(this.preferred,choices.length,loaded);
  }
  return current;
 }
 mount(form:HTMLFormElement|null){
  if(form!==this.observedComposer){
   this.composerSize.disconnect();
   this.observedComposer=form;
   if(form)this.composerSize.observe(form,{box:'border-box'});
   else this.main.parentElement?.style.removeProperty('--composer-clearance');
  }
  const active=!!form;
  const strip=this.capacity.toggle;
  if(form){
   if(strip.parentElement!==form)form.prepend(strip);
  }else if(strip.parentElement!==this.main)this.main.append(strip);
  this.queue.hidden=!active;
  this.main.classList.toggle('has-chat',active);
  const history=form?.parentElement?.querySelector('.agent-history');
  if(history){
   if(history.previousElementSibling!==this.orbit.element)history.before(this.orbit.element);
  }else if(this.orbit.element.parentElement!==this.main)this.main.append(this.orbit.element);
  this.active=active;
  this.history.disabled=!active;
  if(!active&&this.full)this.showHistory(false);
  this.ask.hidden=!active||!this.list.hidden||!!this.copyId;
 }
 private discuss(){
  if(this.copyId)return;
  const d=this.selectedBrief,input=this.queue.querySelector<HTMLTextAreaElement>('.agent-composer textarea');
  if(!d||!input||input.disabled||input.readOnly){this.error.textContent='Wait for the coordinator chat to be ready.';return}
  if(input.value.trim()){
   this.panel.close();this.status.textContent='Finish or save the current chat draft before starting a discussion.';
   input.focus();return;
  }
  this.status.textContent='';
  input.value=['Let’s discuss this Command decision before taking action.',d.brief.question,
   'Source: '+d.brief.source,'Decision '+d.id+' · revision '+d.revision,''].join('\n');
  input.dispatchEvent(new Event('input',{bubbles:true}));
  this.panel.close();input.focus();
 }
 private request=0;
 private async load(){
  const gen=this.generation, request=++this.request;
  void this.loadCopies(gen,request);
  try{
   const items=await read<Decision[]>('decisions');
   if(gen!==this.generation||request!==this.request)return;
   if(this.status.textContent==='Refresh failed. Check your connection.')this.status.textContent='';
   const selected=items.find(d=>d.id===this.selected);
   if(selected&&group(selected)!==this.shelf&&this.drafts.has(selected.id))this.shelf=group(selected);
   const fresh=this.initialized?items.find(d=>d.status==='open'&&!this.items.some(p=>p.id===d.id&&p.status==='open')):undefined;
   this.initialized=true;
   const previous=this.selectedBrief;
   this.items=items;this.render();
   if(!this.copyId&&this.panel.open&&this.list.hidden&&previous&&previous.id!==this.selected)this.showDecisions();
   const input=this.queue.querySelector<HTMLTextAreaElement>('.agent-composer textarea');
   if(fresh&&this.visible&&!this.full&&!document.hidden&&document.hasFocus()&&!this.busy&&
      !document.querySelector('dialog[open]')&&!this.queue.querySelector('.agent-approval:not([hidden])')&&
      !input?.value&&!document.activeElement?.matches('input,select,textarea,[contenteditable]'))this.showDecisions(fresh);
  }catch{if(gen===this.generation&&request===this.request)this.status.textContent='Refresh failed. Check your connection.'}
 }
 private render(){
  const rows=this.items.filter(d=>group(d)===this.shelf);
  const current=rows.find(d=>d.id===this.selected)??rows[0];
  this.selected=current?.id??'';
  const listSignature=[this.shelf,this.selected,this.copyUnavailable,...this.copies.map(c=>c.request.id),...this.items.map(d=>d.id+d.revision+d.status)].join('/');
  if(this.listSignature===listSignature)return;
  this.listSignature=listSignature;
  this.updateCount();
  this.list.replaceChildren(this.approvals.element);
  groups.forEach((label,index)=>{
   const b=button(label+'  '+(this.items.filter(d=>group(d)===index).length+(index===0?this.copies.length:0)),()=>{
    this.shelf=index;this.selected='';this.render();
   });
   b.setAttribute('aria-pressed',String(index===this.shelf));this.list.append(b);
  });
  const setup=el('details','','cmd-key-setup');
  setup.append(el('summary','File copy key'));
  setup.ontoggle=()=>{if(setup.open&&setup.childElementCount===1)setup.append(transferControls())};
  this.list.append(setup);
  const cards=el('div','','cmd-cards');
  if(this.shelf===0){
   if(this.copyUnavailable)cards.append(el('small','File copies unavailable'));
   for(const copy of this.copies){
    const b=button('',()=>this.showCopy(copy));
    b.className='cmd-copy-card';
    b.append(el('small','File copy · '+copy.source_name+' → '+copy.destination_name),
     el('span',copy.request.source.path.split('/').pop()),
     el('p',copy.request.size.toLocaleString()+' bytes · Requires your confirmation','cmd-preview'));
    cards.append(b);
   }
  }
  for(const d of rows){
   const b=button('',()=>this.showDecisions(d));
   b.append(el('small',d.brief.kind+' · '+time(d.updated_at)),el('span',d.brief.question));
   if(d.brief.about)b.append(el('p',d.brief.about,'cmd-preview'));
   b.setAttribute('aria-current',String(d===current));cards.append(b);
  }
  this.list.append(cards);
  if(!cards.childElementCount)this.list.append(el('p',['No open decisions','No pending follow-up','Nothing deferred','No completed decisions'][this.shelf]));
  this.selectedBrief=current;
  const signature=[this.shelf,current?.id,current?.revision,current?.status].join('/');
  if(this.signature===signature)return;

  this.signature=signature;this.detail.replaceChildren();this.detail.scrollTop=0;
  if(!current)return;
  const d=current,b=d.brief;
  this.detail.append(el('small',b.kind+'  /  '+d.status,'cmd-kicker'));
  if(b.about){
   this.detail.append(el('strong','What this is about','cmd-label'),el('p',b.about,'cmd-about'),
    el('strong','Where things stand','cmd-label'),el('p',b.context),
    el('strong','Your decision','cmd-label'),el('h2',b.question));
   if(b.if_deferred){
    const wait=el('p','','cmd-wait');wait.append(el('strong','If you wait '),document.createTextNode(b.if_deferred));this.detail.append(wait);
   }
   const details=el('details','','cmd-evidence');
   details.append(el('summary',b.request?'Original request and sources':'Sources'));
   if(b.request)details.append(el('p',b.request,'cmd-request'));
   details.append(el('p',b.source,'cmd-source'));
   for(const ref of b.references||[]){
    try{
     const url=new URL(ref.url);
     if(!['https:','http:'].includes(url.protocol)||url.username||url.password)continue;
     const link=el('a',ref.title+' · '+url.host);
     link.href=url.href;link.target='_blank';link.rel='noopener noreferrer';details.append(link);
    }catch{/* Ignore malformed links without hiding the brief. */}
   }
   this.detail.append(details);
  }else{
   this.detail.append(el('h2',b.question));
   if(b.request)this.detail.append(el('small','You asked'),el('p',b.request,'cmd-request'));
   this.detail.append(el('p',b.context),el('small',b.source,'cmd-source'));
  }
  previews(this.detail,this.panel,d.id,b.images);
  const rec=el('blockquote');rec.append(el('strong','Recommendation'),el('p',b.recommendation));this.detail.append(rec);
  if(d.answer)this.detail.append(el('strong','Answer'),el('p',d.answer));
  if(d.evidence)this.detail.append(el('strong','Outcome'),el('p',d.evidence));
  if(d.status==='answered')this.detail.append(el('p','Recorded for coordinator follow-up. No action has been sent.'));
  if(d.status==='snoozed')this.detail.append(button('Reopen now',()=>this.save(d,{action:'reopen'})),el('p','Returns '+time(d.until!)));
  const draft=this.drafts.get(d.id);
  if(draft&&draft.revision!==d.revision){
   const warning=el('blockquote');
   warning.append(el('strong','Unsent draft from revision '+draft.revision),el('p',draft.text));
   if(d.status==='open')warning.append(button('Use draft for revised question',()=>{
    this.drafts.set(d.id,{revision:d.revision,text:draft.text});
    this.signature='';this.listSignature='';this.render();
   }));
   this.detail.append(warning);
  }
  if(d.status==='open')this.compose(d);
  const history=el('details');history.append(el('summary',d.actor+' · '+time(d.updated_at)+' · Revision '+d.revision));
  history.ontoggle=async()=>{
   if(!history.open||history.childElementCount>1)return;
   try{for(const v of await read<Decision[]>('decisions/'+d.id+'/history')){
    history.append(el('p',[time(v.updated_at),v.actor,v.status,v.answer||v.evidence||v.brief.question].join(' · ')));
    previews(history,this.panel,d.id,v.brief.images);
   }}
   catch{history.append(el('p','History unavailable'))}
  };
  this.detail.append(history);
 }
 private compose(d:Decision){
  const choices=el('div','','cmd-options'),input=el('textarea'),actions=el('div','','cmd-actions');
  const draft=this.drafts.get(d.id);
  const save=button('Record answer',()=>this.save(d,{action:'answer',answer:input.value.trim()}));
  save.className='cmd-primary';
  input.placeholder='Choose an option or write your own answer…';input.setAttribute('aria-label','Your answer');
  input.value=draft?.revision===d.revision?draft.text:'';
  const update=()=>{
   save.disabled=!input.value.trim();
   for(const b of choices.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.answer===input.value));
  };
  input.oninput=()=>{if(input.value)this.drafts.set(d.id,{revision:d.revision,text:input.value});else this.drafts.delete(d.id);update()};
  const choose=(option:string)=>{
   input.value=option;this.drafts.set(d.id,{revision:d.revision,text:option});update();
  };
  d.brief.options.forEach((option,i)=>{
   const row=button('',()=>choose(option));row.dataset.answer=option;
   const title=el('span',option);
   const explanation=el('div','','cmd-choice');
   explanation.append(title);
   if(i===d.brief.recommended_index)explanation.append(el('strong','Recommended'));
   const effect=d.brief.consequences?.[i];
   if(effect)explanation.append(el('p',effect));
   row.append(explanation);
   if(d.brief.comparison?.length){
    const values=el('div','','cmd-values');
    for(const c of d.brief.comparison){
     const col=el('span');col.append(el('small',c.label),el('b',c.values[i]));values.append(col);
    }
    row.append(values);
   }
   choices.append(row);
  });
  update();
  actions.append(save,button('Decline',()=>choose('Decline')),button('In 2 hours',()=>this.save(d,{action:'snooze',until:Math.floor(Date.now()/1000)+7200})),
   button('Tomorrow',()=>{const t=new Date();t.setDate(t.getDate()+1);t.setHours(9,0,0,0);void this.save(d,{action:'snooze',until:t.getTime()/1000})}));
  this.detail.append(choices,input,actions,el('small','Records your choice. Enabled wakes may prompt a review. No tool approval.'));
 }
 private async save(d:Decision,change:object){
  if(this.busy)return;
  this.busy=true;this.request++;this.detail.inert=true;
  try{
   const r=await fetch('/api/v1/decisions',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({id:d.id,revision:d.revision,actor:'human',...change}),signal:AbortSignal.timeout(15000)});
   if(!r.ok){
    this.error.textContent=r.status===409?'Decision changed. Review the latest revision before answering.':r.status===400?'Check your answer (maximum 2,000 UTF-8 bytes).':'Save unconfirmed. Refresh to check before retrying.';
    if(r.status===409)await this.load();
    return;
   }
   const updated:Decision=await r.json();
   if(updated.status==="answered"){this.drafts.delete(d.id);void this.wakes.refresh()}
   else if(this.drafts.get(d.id)?.revision===d.revision)this.drafts.get(d.id)!.revision=updated.revision;
   this.status.textContent=updated.status==='answered'?'Answer recorded for coordinator follow-up.':updated.status==='snoozed'?'Decision deferred.':'Decision reopened.';
   this.items=this.items.map(v=>v.id===d.id?updated:v);
   // A slow save must not redirect someone who already left this card.
   if(this.selected===d.id&&this.panel.open&&this.list.hidden){
    if(updated.status==='answered'){
     const index=this.items.findIndex(v=>v.id===d.id);
     const next=this.items.find((v,i)=>i>index&&v.status==='open')??this.items.find(v=>v.status==='open');
     if(next){
      this.showDecisions(next);
      this.detail.inert=false;
      const heading=this.detail.querySelector('h2')!;
      heading.tabIndex=-1;
      heading.focus({preventScroll:true});
      return;
     }
    }
    if(updated.status!=='open'){
     if(this.approvals.count||this.copies.length)this.showDecisions();else this.panel.close();
     this.shelf=0;this.selected='';
    }else this.shelf=group(updated);
   }
   this.render();
  }catch{this.error.textContent='Save unconfirmed. Refresh to check before retrying.'}
  finally{this.busy=false;this.detail.inert=false}
 }
}
