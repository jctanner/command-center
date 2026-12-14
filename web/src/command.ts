
import './command.css';

type Decision = {
 id:string; topic:string; revision:number; actor:string; updated_at:number;
 status:'open'|'snoozed'|'answered'|'applied'|'superseded';
 brief:{kind:'decision'|'review';question:string;context:string;source:string;options:string[];recommendation:string};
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
 private root=document.getElementById('command-pane')!;
 private list=el('aside');
 private detail=el('article');
 private status=el('div','','cmd-status');
 private chats=el('select');
 private queue=document.getElementById('queue-pane')!;
 private anchor=document.createComment('Agents');
 private main=el('div','','cmd-main');
 private panel=el('div','','cmd-panel');
 private sidebar=el('div','','cmd-sidebar');
 private toggle=button('Decisions',()=>this.sidebar.classList.toggle('expanded'));
 private collapse=button('Decision',()=>this.expand(this.detail.hidden));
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
 constructor(prompts:(button:HTMLButtonElement)=>void,select:()=>void,private refreshQueue:()=>void){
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
  bar.append(this.toggle,this.chats,live,button('Refresh',()=>{this.refresh();this.refreshQueue()}));
  this.sidebar.append(this.list);
  this.toggle.setAttribute('aria-label','Toggle decisions');
  this.detail.className='cmd-brief';
  this.collapse.className='cmd-collapse';
  const heading=el('div','','cmd-panel-heading');
  heading.append(this.collapse,this.ask);
  this.panel.append(heading,this.detail);
  this.main.append(this.panel);
  body.append(bar,this.sidebar,this.main);this.root.append(this.status,body);
 }
 setVisible(value:boolean){
  if(this.visible===value)return;
  this.visible=value;
  clearInterval(this.timer);this.generation++;
  if(!value){
   this.main.append(this.panel);
   this.anchor.after(this.queue);
   this.sidebar.classList.remove('expanded');
   return;
  }
  this.main.prepend(this.queue);
  this.refresh();
  this.timer=window.setInterval(()=>{if(!document.hidden&&!this.busy)void this.load()},12000);
 }
 private refresh(){
  this.status.textContent='';
  void this.load();
 }
 choose(choices:{id:string;key:string;label:string}[],loaded:boolean){
  // First visit only. Never switch a disconnected or replaced coordinator to another process.
  if(!this.preferred&&choices.length){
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
  return current?.id||'';
 }
 mount(form:HTMLFormElement|null){
  const active=!!form;
  this.queue.hidden=!active;
  this.main.classList.toggle('has-chat',active);
  if(form){
   if(form.previousElementSibling!==this.panel)form.before(this.panel);
  }else if(this.panel.parentElement!==this.main)this.main.append(this.panel);
  if(active!==this.active){
   this.active=active;
   this.expand(!active);
  }
  this.panel.hidden=active&&!this.selectedBrief;
 }
 private expand(open:boolean){
  this.detail.hidden=!open;
  this.collapse.setAttribute('aria-expanded',String(open));
 }
 private discuss(){
  const d=this.selectedBrief,input=this.queue.querySelector<HTMLTextAreaElement>('.agent-composer textarea');
  if(!d||!input||input.disabled||input.readOnly){this.status.textContent='Wait for the coordinator chat to be ready.';return}
  if(input.value.trim()){
   this.status.textContent='Finish or save the current chat draft before starting a discussion.';
   input.focus();return;
  }
  this.status.textContent='';
  input.value=['Let’s discuss this Command decision before taking action.',d.brief.question,
   'Source: '+d.brief.source,'Decision '+d.id+' · revision '+d.revision,''].join('\n');
  input.dispatchEvent(new Event('input',{bubbles:true}));
  this.expand(false);input.focus();
 }
 private request=0;
 private async load(){
  const gen=this.generation, request=++this.request;
  try{
   const items=await read<Decision[]>('decisions');
   if(gen!==this.generation||request!==this.request)return;
   if(this.status.textContent==='Refresh failed. Check your connection.')this.status.textContent='';
   const selected=items.find(d=>d.id===this.selected);
   if(selected&&group(selected)!==this.shelf&&this.drafts.has(selected.id))this.shelf=group(selected);
   this.items=items;this.render();
  }catch{if(gen===this.generation&&request===this.request)this.status.textContent='Refresh failed. Check your connection.'}
 }
 private render(){
  const rows=this.items.filter(d=>group(d)===this.shelf);
  const current=rows.find(d=>d.id===this.selected)??rows[0];
  this.selected=current?.id??'';
  const listSignature=[this.shelf,this.selected,...this.items.map(d=>d.id+d.revision+d.status)].join('/');
  if(this.listSignature===listSignature)return;
  this.listSignature=listSignature;
  this.toggle.textContent='Decisions · '+this.items.filter(d=>group(d)===0).length;
  this.list.replaceChildren();
  groups.forEach((label,index)=>{
   const b=button(label+'  '+this.items.filter(d=>group(d)===index).length,()=>{
    this.shelf=index;this.selected='';this.render();
   });
   b.setAttribute('aria-pressed',String(index===this.shelf));this.list.append(b);
  });
  const cards=el('div','','cmd-cards');
  for(const d of rows){
   const b=button('',()=>{this.selected=d.id;this.render();this.expand(true);this.sidebar.classList.remove('expanded')});
   b.append(el('small',d.brief.kind+' · '+time(d.updated_at)),el('span',d.brief.question));
   b.setAttribute('aria-current',String(d===current));cards.append(b);
  }
  this.list.append(cards);
  if(!rows.length)this.list.append(el('p',['No open decisions','No pending follow-up','Nothing deferred','No completed decisions'][this.shelf]));
  this.selectedBrief=current;
  this.panel.hidden=this.active&&!current;
  this.collapse.textContent=current?.brief.question||'';
  if(!current)this.expand(true);
  const signature=[this.shelf,current?.id,current?.revision,current?.status].join('/');
  if(this.signature===signature)return;
  if(this.active)this.expand(!!current&&this.drafts.has(current.id));
  this.signature=signature;this.detail.replaceChildren();this.detail.scrollTop=0;
  if(!current){
   this.detail.append(el('h2',['No open decisions','No answers awaiting follow-up','Nothing deferred','No completed decisions'][this.shelf]));
   if(!this.shelf)this.detail.append(el('p','Ask your coordinator to review recent work and bring the most important unanswered decisions here.'),
    el('blockquote','Use cc-decisions to review recent agent conversations and tickets. Publish up to three decisions that need my input. Include your recommendation and source. Leave the agents untouched.'));
   return;
  }
  const d=current,b=d.brief;
  this.detail.append(el('small',b.kind+'  /  '+d.status,'cmd-kicker'),el('h2',b.question),el('p',b.context),
   el('small',b.source,'cmd-source'));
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
   try{for(const v of await read<Decision[]>('decisions/'+d.id+'/history'))
    history.append(el('p',[time(v.updated_at),v.actor,v.status,v.answer||v.evidence||v.brief.question].join(' · ')))}
   catch{history.append(el('p','History unavailable'))}
  };
  this.detail.append(history);
 }
 private compose(d:Decision){
  const choices=el('div','','cmd-actions'),input=el('textarea'),actions=el('div','','cmd-actions');
  const draft=this.drafts.get(d.id);
  const save=button('Record answer',()=>this.save(d,{action:'answer',answer:input.value.trim()}));
  save.className='cmd-primary';
  input.placeholder='Choose an option or write your own answer…';input.setAttribute('aria-label','Your answer');
  input.value=draft?.revision===d.revision?draft.text:'';
  const update=()=>{
   save.disabled=!input.value.trim();
   for(const b of choices.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.textContent===input.value));
  };
  input.oninput=()=>{if(input.value)this.drafts.set(d.id,{revision:d.revision,text:input.value});else this.drafts.delete(d.id);update()};
  for(const option of d.brief.options)choices.append(button(option,()=>{
   input.value=option;this.drafts.set(d.id,{revision:d.revision,text:option});update();input.focus();
  }));
  update();
  actions.append(save,button('In 2 hours',()=>this.save(d,{action:'snooze',until:Math.floor(Date.now()/1000)+7200})),
   button('Tomorrow',()=>{const t=new Date();t.setDate(t.getDate()+1);t.setHours(9,0,0,0);void this.save(d,{action:'snooze',until:t.getTime()/1000})}));
  this.detail.append(choices,input,actions,el('small','Records your choice for the coordinator. Sends no commands or approvals.'));
 }
 private async save(d:Decision,change:object){
  if(this.busy)return;
  this.busy=true;this.request++;this.detail.inert=true;
  try{
   const r=await fetch('/api/v1/decisions',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({id:d.id,revision:d.revision,actor:'human',...change}),signal:AbortSignal.timeout(15000)});
   if(!r.ok){
    this.status.textContent=r.status===409?'Decision changed. Review the latest revision before answering.':r.status===400?'Check your answer (maximum 2,000 UTF-8 bytes).':'Save unconfirmed. Refresh to check before retrying.';
    if(r.status===409)await this.load();
    return;
   }
   const updated:Decision=await r.json();
   if(updated.status==='answered')this.drafts.delete(d.id);
   else if(this.drafts.get(d.id)?.revision===d.revision)this.drafts.get(d.id)!.revision=updated.revision;
   this.status.textContent='';
   this.items=this.items.map(v=>v.id===d.id?updated:v);
   if(this.selected===d.id&&!this.items.some(v=>group(v)===this.shelf))this.shelf=group(updated);
   this.render();
  }catch{this.status.textContent='Save unconfirmed. Refresh to check before retrying.'}
  finally{this.busy=false;this.detail.inert=false}
 }
}
