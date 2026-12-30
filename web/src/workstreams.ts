import {confirmAction, notify, panel, field as labeled} from './ui/dialog';
import './workstreams.css';
import {uuid} from './uuid';

type Group={id:string;name:string;status:string;ticket:number|null;members:string[]};
type Decision={id:string;ticket:number;question:string};
type Snapshot={revision:number;groups:Group[];decisions:Decision[]};
export type Member={key:string;label:string;state:string};
const endpoint='/api/v1/agents/workstreams';
function el<K extends keyof HTMLElementTagNameMap>(tag:K,text=''){
 const n=document.createElement(tag);n.textContent=text;return n;
}

export class Workstreams {
 private data?:Snapshot;
 private collapsed=new Set<string>();
 private loading=false;
 private dirty=false;
 private moving='';
 private error='';
 members:Member[]=[];
 constructor(private render:()=>void){}
 get dragging(){return !!this.moving;}
 async refresh(){
  if(this.loading)return;
  this.loading=true;
  try{
   const res=await fetch(endpoint,{cache:'no-store',signal:AbortSignal.timeout(8000)});
   if(!res.ok)throw Error();
   const next:Snapshot=await res.json();
   if(next.revision<(this.data?.revision??0))return;
   const changed=this.error||JSON.stringify(next)!==JSON.stringify(this.data);
   this.data=next;this.error='';
   if(changed)this.render();
  }catch{if(this.data){this.error='Workstreams unavailable · showing saved groups';this.render();}}
  finally{this.loading=false;}
 }
 private async save(original:Snapshot,groups:Group[]){
  if(this.dirty)throw Error('Another change is pending.');
  this.dirty=true;
  try{
   const res=await fetch(endpoint,{method:'PUT',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({revision:original.revision,groups}),signal:AbortSignal.timeout(10000)});
   const value=await res.json();
   if(!res.ok)throw Error(value.error||'Could not save workstreams.');
   if(value.revision>=(this.data?.revision??0))this.data={...value,decisions:original.decisions};
   this.error='';this.render();
  }finally{this.dirty=false;void this.refresh();}
 }
 group(key:string){return this.data?.groups.find(g=>g.members.includes(key));}
 edit(key='',id=this.group(key)?.id){
  const original=this.data;
  if(!original){void this.refresh();void notify('Workstreams unavailable. Refresh the queue and try again.');return;}
  const dialog=el('dialog');dialog.className='ws-editor';dialog.setAttribute('aria-label','Workstreams');
  const pick=el('select');pick.setAttribute('aria-label','Choose workstream');
  pick.append(new Option('New workstream',''));
  for(const g of original.groups)pick.append(new Option(g.name,g.id));
  pick.value=id||'';
  const form=el('form');
  const close=el('button','Cancel');close.type='button';
  const fields=el('div'),title=el('h2','Workstreams');
  let dirty=false,busy=false,asking=false;
  const discard=async()=>{
   if(busy||asking)return false;
   if(!dirty)return true;
   asking=true;
   try{return await confirmAction('Your workstream edits will be lost.','Discard changes','Discard unsaved changes?',true);}
   finally{asking=false;}
  };
  fields.oninput=()=>{dirty=true;};
  close.onclick=async()=>{if(await discard())dialog.close();};
  dialog.oncancel=e=>{e.preventDefault();close.click();};
  function field(label:string,value:string,max:number){
   const input=el('input');input.value=value;input.maxLength=max;
   fields.append(labeled(label,input));return input;
  }
  const show=()=>{
   dirty=false;fields.replaceChildren();
   const current=original.groups.find(g=>g.id===pick.value);
   const name=field('Name',current?.name||'',80);name.required=true;
   const ticket=field('Ticket number (optional)',String(current?.ticket||''),10);
   ticket.type='number';ticket.min='1';ticket.max='4294967295';
   const status=field('Status or handoff',current?.status||'',240);
   status.placeholder='Who is waiting for what?';
   const members=el('fieldset');members.append(el('legend','Agent cards'));
   const options=new Map<string,HTMLInputElement>();
   const choices=new Map(this.members.map(m=>[m.key,m.label]));
   for(const k of current?.members||[])if(!choices.has(k))choices.set(k,'Offline · '+k.slice(0,10));
   for(const [k,label] of choices){
    const other=original.groups.find(g=>g.id!==current?.id&&g.members.includes(k));
    const row=el('label'),box=el('input');box.type='checkbox';
    box.disabled=!!other;
    box.checked=!other&&(!!current?.members.includes(k)||k===key);
    options.set(k,box);row.append(box,document.createTextNode(label+(other?' · '+other.name:'')));members.append(row);
   }
   const error=el('p');error.setAttribute('role','alert');
   const submit=el('button','Save workstream');submit.type='submit';
   submit.className='ui-button ui-primary';
   const controls=[close,submit];
   const persist=async(groups:Group[])=>{
    if(busy||asking)return;
    busy=true;form.inert=true;
    try{await this.save(original,groups);dialog.close();}
    catch(e){error.textContent=String(e)+' Check the list before trying again.';}
    finally{busy=false;form.inert=false;}
   };
   if(current){
    const remove=el('button','Remove group');remove.type='button';
    remove.onclick=async()=>{if(await confirmAction('Remove this group? All agents and tickets will stay unchanged.', 'Remove group','Remove group?',true))void persist(original.groups.filter(g=>g!==current));};
    remove.className='ui-button ui-danger';controls.unshift(remove);
   }
   fields.append(members);
   error.className='ui-feedback';
   const focused=document.activeElement===pick;
   panel(dialog,title,[labeled('Workstream',pick),fields,error],close,controls,'form',form);
   if(focused)pick.focus();
   form.onsubmit=e=>{
    e.preventDefault();
    const next:Group={id:current?.id||uuid(),name:name.value.trim(),ticket:ticket.value?ticket.valueAsNumber:null,
     status:status.value.trim(),members:[...options].filter(([,box])=>box.checked).map(([k])=>k)};
    void persist(current?original.groups.map(g=>g===current?next:g):[...original.groups,next]);
   };
  };
  let previous=pick.value;
  pick.onchange=async()=>{
   const next=pick.value;
   pick.value=previous;
   if(!await discard()||!dialog.open)return;
   previous=pick.value=next;
   show();
  };
  show();document.body.append(dialog);dialog.onclose=()=>dialog.remove();dialog.showModal();
 }
 bind(card:HTMLButtonElement,key:string){
  if(!key||!this.data?.groups.length)return;
  card.draggable=true;
  card.addEventListener('dragstart',e=>{
   this.moving=key;e.dataTransfer?.setData('application/x-cc-card',key);
  });
  card.addEventListener('dragend',()=>{this.moving='';});
 }
 warning(){return this.error? [el('p',this.error)]:[];}
 section(g:Group,cards:HTMLElement[],search:boolean){
  const snapshot=this.data!;
  const section=el('section');section.className='ws-group';
  const expanded=search||!this.collapsed.has(g.id);
  const header=el('header');
  const toggle=el('button',(expanded?'▾ ':'▸ ')+g.name);
  toggle.setAttribute('aria-expanded',String(expanded));toggle.disabled=search;
  toggle.onclick=()=>{if(expanded)this.collapsed.add(g.id);else this.collapsed.delete(g.id);this.render();};
  const edit=el('button','Edit');edit.setAttribute('aria-label','Edit '+g.name);edit.onclick=()=>this.edit('',g.id);
  header.append(toggle,edit);section.append(header);
  const status=[g.ticket?'CC-'+g.ticket:'',g.status].filter(Boolean).join(' · ');
  if(status)section.append(el('p',status));
  const people=g.members.map(k=>this.members.find(m=>m.key===k));
  const missing=people.filter(m=>!m).length;
  if(!expanded)for(const m of people)if(m)section.append(el('small',m.label+' · '+m.state));
  if(missing)section.append(el('small',missing+' offline or unavailable'));
  if(!people.length)section.append(el('small','Drop an agent card here'));
  for(const d of snapshot.decisions.filter(d=>d.ticket===g.ticket))section.append(el('strong','Decision · '+d.question));
  header.ondragover=e=>{if(this.moving){e.preventDefault();header.classList.add('drop');}};
  header.ondragleave=()=>header.classList.remove('drop');
  header.ondrop=e=>{
   header.classList.remove('drop');
   const k=this.moving;this.moving='';
   if(!k||g.members.includes(k))return;
   e.preventDefault();
   const groups=snapshot.groups.map(v=>({...v,members:v===g?[...v.members,k]:v.members.filter(key=>key!==k)}));
   void this.save(snapshot,groups).catch(e=>void notify(String(e)+' Check groups before trying again.'));
  };
  if(expanded)section.append(...cards);
  return section;
 }
 get groups(){return this.data?.groups||[];}
}
