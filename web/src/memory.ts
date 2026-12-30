import {editor,field,disclosure} from './ui/dialog';
function uuid(){
 const bytes=crypto.getRandomValues(new Uint8Array(16));bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
 return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('').replace(/^(........)(....)(....)(....)(............)$/,'$1-$2-$3-$4-$5');
}

type Relation={kind:string;target:string;source:string;effective_at?:number|null};
type Fields={type:string;title:string;aliases:string[];tags:string[];body:string;sources:string[];relationships:Relation[];archived:boolean;observation?:{summary:string;source:string;observed_at:number}|null};
type Entry=Fields&{id:string;revision:number;recorded_at:number};
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text='')=>{const node=document.createElement(tag);node.textContent=text;return node;};
const button=(text:string,click:()=>void)=>{const node=el('button',text);node.type='button';node.onclick=click;return node;};
async function request<T>(path='',body?:unknown):Promise<T>{
 const res=await fetch('/api/v1/memory'+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{cache:'no-store'});
 const data=await res.json();if(!res.ok)throw Error(data.error||'Memory request failed');return data as T;
}
const types=['host','vm','service','note'], kinds=['hosted_on','runs_on','backed_up_to','related_to'];
const date=(seconds:number)=>new Date(seconds*1000).toISOString().slice(0,10);
export class MemoryWorkspace {
 private root=document.getElementById('memory-pane')!;
 private query=el('input');private results=el('div');private detail=el('section');private feedback=el('p');
 private dialog=el('dialog');private latest=0;private selection=0;private visible=false;
 constructor(){
  const toolbar=el('form');toolbar.className='memory-toolbar';this.query.type='search';this.query.placeholder='Search names, tags, notes…';this.query.setAttribute('aria-label','Search memory');
  toolbar.append(this.query,el('button','Search'),button('New record',()=>this.edit()));toolbar.onsubmit=e=>{e.preventDefault();void this.search();};
  this.feedback.setAttribute('role','status');this.results.className='memory-results';const body=el('div');body.className='memory-body';body.append(this.results,this.detail);
  this.root.append(el('h2','Memory'),toolbar,this.feedback,body,this.dialog);

 }
 setVisible(value:boolean){if(value===this.visible)return;this.visible=value;if(value)void this.search();}
 private async search(){
  const version=++this.latest;this.feedback.textContent='Searching…';
  try{const entries=await request<Entry[]>('?'+new URLSearchParams({q:this.query.value.trim()}));if(version!==this.latest)return;
   this.results.replaceChildren(...entries.map(e=>button(e.title+' · '+e.type,()=>void this.open(e.id))));
   this.feedback.textContent=entries.length===50?'Showing up to 50 records. Refine your search.':entries.length?'':'No memory records found.';
  }catch(e){if(version===this.latest)this.feedback.textContent=String(e);}
 }
 private async open(id:string){
  const version=++this.selection;
  try{const {entry,incoming}=await request<{entry:Entry;incoming:Entry[]}>('/'+id);if(version!==this.selection)return;
   this.detail.replaceChildren(el('h3',entry.title),el('p',entry.type+' · Recorded '+date(entry.recorded_at)+(entry.archived?' · Archived':'')),button('Edit record',()=>this.edit(entry)),button('Revision history',()=>void this.history(entry.id)));
   if(entry.aliases.length||entry.tags.length)this.detail.append(el('p',[...entry.aliases,...entry.tags].join(' · ')));
   this.detail.append(el('p','Record ID '+entry.id));
   if(entry.type!=='note'){const o=entry.observation;this.detail.append(el('p',o?'Last observed '+date(o.observed_at)+' · '+o.summary+' · '+o.source:'Current operational state has not been verified.'));}
   const note=el('div');note.className='memory-note';note.textContent=entry.body;this.detail.append(note);
   if(entry.sources.length){const list=el('ul');list.append(...entry.sources.map(s=>el('li',s)));this.detail.append(el('h4','Sources'),list);}
   if(entry.relationships.length||incoming.length)this.detail.append(el('h4','Relationships'));
   for(const r of entry.relationships){const row=el('p',r.kind.replaceAll('_',' ')+' · ');const link=button('Open linked record',()=>void this.open(r.target));row.append(link,document.createTextNode(' · '+r.source+(r.effective_at!=null?' · effective '+date(r.effective_at):'')));this.detail.append(row);void request<{entry:Entry}>('/'+r.target).then(d=>{link.textContent=d.entry.title;}).catch(()=>{});}
   for(const e of incoming)for(const r of e.relationships.filter(r=>r.target===id)){const row=el('p');row.append(button(e.title,()=>void this.open(e.id)),document.createTextNode(' · '+r.kind.replaceAll('_',' ')+' · '+r.source+(r.effective_at!=null?' · effective '+date(r.effective_at):'')));this.detail.append(row);}
  }catch(e){if(version===this.selection)this.feedback.textContent=String(e);}
 }
 private async history(id:string){
  const version=this.selection;
  try{const revisions=await request<Entry[]>('/'+id+'/history');if(version!==this.selection)return;const section=el('section');section.append(el('h4','Revision history'));
   for(const r of revisions){const fold=el('details');fold.append(el('summary','Revision '+r.revision+' · '+new Date(r.recorded_at*1000).toLocaleString()),el('pre',JSON.stringify(r,null,2)));section.append(fold);}this.detail.querySelector('.memory-history')?.remove();section.className='memory-history';this.detail.append(section);
  }catch(e){this.feedback.textContent=String(e);}
 }
 private edit(entry?:Entry){
  const form=el('form'), error=el('p');error.setAttribute('role','alert');
  const title=el('input');title.value=entry?.title||'';title.required=true;title.maxLength=240;
  const type=el('select');for(const t of types){const option=el('option',t);option.value=t;type.append(option);}type.value=entry?.type||'note';
  const lines=(items:string[]=[])=>{const area=el('textarea');area.value=items.join('\n');area.rows=2;return area;};
  const aliases=lines(entry?.aliases),tags=lines(entry?.tags),sources=lines(entry?.sources);
  const body=el('textarea');body.value=entry?.body||'';body.rows=6;body.maxLength=24000;
  const observed=el('input');observed.type='date';observed.value=entry?.observation?date(entry.observation.observed_at):'';
  const observedSummary=el('input');observedSummary.value=entry?.observation?.summary||'';
  const observedSource=el('input');observedSource.value=entry?.observation?.source||'';
  const links=el('fieldset');links.append(el('legend','Relationships'));
  const relations:{kind:HTMLSelectElement;target:HTMLInputElement;source:HTMLInputElement;effective:HTMLInputElement}[]=[];
  const add=(r?:Relation)=>{
   const row=el('div');row.className='memory-relation-edit';const kind=el('select');kind.setAttribute('aria-label','Relationship type');for(const k of kinds){const option=el('option',k);option.value=k;kind.append(option);}kind.value=r?.kind||'related_to';
   const input=(label:string,value:string)=>{const node=el('input');node.setAttribute('aria-label',label);node.placeholder=label;node.value=value;return node;};
   const target=input('Target record ID',r?.target||''),source=input('Relationship source',r?.source||''),effective=input('Effective date',r?.effective_at!=null?date(r.effective_at):'');effective.type='date';target.required=true;source.required=true;
   const rel={kind,target,source,effective};relations.push(rel);row.append(kind,target,source,effective,button('Remove relationship',()=>{relations.splice(relations.indexOf(rel),1);row.remove();}));links.insertBefore(row,addButton);
  };
  const addButton=button('Add relationship',()=>add());links.append(addButton);entry?.relationships.forEach(add);
  const archived=el('input');archived.type='checkbox';archived.checked=entry?.archived||false;
  const nameField=field('Title',title),typeField=field('Type',type);
  nameField.classList.add('wide');typeField.classList.add('third');
  const observation=disclosure('Observation',field('Last observed date (optional)',observed),field('Observed state',observedSummary),field('Observation source',observedSource));
  observation.open=!!entry?.observation;
  const meta=disclosure('Aliases, tags and sources',field('Aliases (one per line)',aliases),field('Tags (one per line)',tags),field('Sources (ticket, file or URL, one per line)',sources));
  meta.open=!!(aliases.value||tags.value||sources.value);
  form.append(nameField,typeField,field('Notes (Markdown source)',body),meta,observation,links);
  if(entry)form.append(field('Archive record',archived));
  const save=el('button','Save record');
  const busy=editor(this.dialog,entry?'Edit memory record':'New memory record',form,save,error);
  const id=entry?.id||uuid();
  form.onsubmit=async e=>{e.preventDefault();if(save.disabled)return;busy(true);error.textContent='';const values=(n:HTMLTextAreaElement)=>n.value.split('\n').map(s=>s.trim()).filter(Boolean);
   try{await request('',{id,revision:entry?.revision??null,entry:{title:title.value.trim(),type:type.value,aliases:values(aliases),tags:values(tags),sources:values(sources),body:body.value,observation:observed.value||observedSummary.value||observedSource.value?{summary:observedSummary.value.trim(),source:observedSource.value.trim(),observed_at:observed.value?(entry?.observation&&observed.value===date(entry.observation.observed_at)?entry.observation.observed_at:Date.parse(observed.value)/1000):0}:null,archived:archived.checked,relationships:relations.map(r=>({kind:r.kind.value,target:r.target.value.trim(),source:r.source.value.trim(),effective_at:r.effective.value?Date.parse(r.effective.value)/1000:null}))}});this.dialog.close();await Promise.all([this.search(),this.open(id)]);}catch(e){error.textContent=String(e);}finally{busy(false);}
  };

 }
}
