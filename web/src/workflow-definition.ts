import {highlightChatCode} from './chat-code';
import {chain} from './workflow-runs';
import './workflow-definition.css';

type Pins={markov_revision:string;binary_sha256:string;sources:Record<string,string>;targets_sha256:string};
type Definition={archived?:boolean;execution?:unknown;profile:string;version:number;revision:number;host:string;pins:Pins;files:Record<string,string>;
 targets:Target[];follow_until_closed?:string[];previous:List|null;editable_targets:boolean};
export type DraftLocation={host:string;connection:string;folder:string};
const node=<K extends keyof HTMLElementTagNameMap>(tag:K,text='',cls='')=>{
 const n=document.createElement(tag);n.textContent=text;if(cls)n.className=cls;return n;
};
const button=(label:string,click:()=>void)=>{
 const b=node('button',label);b.type='button';b.onclick=click;return b;
};
export async function workflowRequest<T>(id:string,revision?:number):Promise<T>{
 const response=await fetch('/api/v1/schedules/'+encodeURIComponent(id)+'/workflow',{
  method:revision===undefined?'GET':'POST',cache:'no-store',signal:AbortSignal.timeout(10000),
  headers:{'X-CC-Workflow-View':'1','Content-Type':'application/json'},
  body:revision===undefined?undefined:JSON.stringify({revision})
 });
 const data=await response.json();
 if(!response.ok)throw Error(data.error||'Workflow unavailable');
 return data;
}

type Target={target:string;repo:string;number:number;ticket:number;gitlab?:boolean;note?:string;until_closed?:boolean};
type List={targets:Target[];sha256:string};
const describe=(t:Target)=>(t.gitlab?'GitLab ':'')+t.repo+(t.gitlab?' !':' #')+t.number;
const format=(t:Target)=>JSON.stringify({target:t.target,repo:t.repo,number:t.number,ticket:t.ticket,gitlab:t.gitlab,note:t.note,until_closed:t.until_closed});
function diff(from:Target[],to:Target[]){
 const panel=node('div','','wd-diff');
 const rows=(list:Target[],other:Target[],add:boolean)=>{
  for(const t of list){
   if(other.some(v=>format(v)===format(t)))continue;
   const row=node('div','',add?'wd-plus':'wd-minus');
   row.append(node('b',add?'+':'−'),node('span',[describe(t),t.note,t.until_closed?'Until merged or closed':''].filter(Boolean).join(' · ')),node('code',t.target),node('strong','CC-'+t.ticket));
   panel.append(row);
  }
 };
 rows(from,to,false);rows(to,from,true);
 if(!panel.childElementCount)panel.append(node('p','Only target order changes.'));
 return panel;
}
function reviews(d:Definition,id:string,changed:(revision:number)=>void){
 const root=node('section','','wd-review'),preview=node('div'),status=node('p','','wd-note');
 status.setAttribute('role','status');
 let busy=false;
 async function request(action:'preview'|'apply'|'rollback',sha256?:string){
  if(busy)return;
  busy=true;
  preview.replaceChildren();status.textContent=action==='preview'?'Validating saved draft…':'Updating watch list…';
  try{
   const res=await fetch('/api/v1/schedules/'+encodeURIComponent(id)+'/workflow/targets',{
    method:'POST',headers:{'X-CC-Workflow-View':'1','Content-Type':'application/json'},
    body:JSON.stringify({action,revision:d.revision,sha256}),signal:AbortSignal.timeout(10000)
   });
   const data=await res.json();
   if(!res.ok)throw Error(data.error||'Refresh Schedules and review again.');
   if(action!=='preview'){changed(data.revision);return;}
   if(data.sha256===d.pins.targets_sha256){status.textContent='Saved targets match the live list.';return;}
   status.textContent='Saved targets.json · '+d.targets.length+' → '+data.targets.length+' targets. Applies at the next slot. Steps stay pinned.';
   const apply=button('Apply',()=>void request('apply',data.sha256));apply.className='schedule-primary';
   preview.append(diff(d.targets,data.targets),apply);
  }catch(e){status.textContent=String(e)+(action==='preview'?'':' Refresh and check the live version before trying again.');}
  finally{busy=false;}
 }
 root.append(node('h3','Watch list · revision '+d.revision),
  node('p','Save targets.json in Files, then review it here. Keep each approved target ID with its original repository and PR.','wd-note'),
  button('Review saved changes',()=>void request('preview')),status,preview);
 if(d.previous){
  const previous=d.previous;
  root.append(node('h3','Rollback preview · previous watch list'),diff(d.targets,previous.targets),
    button('Roll back to previous list',()=>void request('rollback',previous.sha256)));
 }
 return root;
}

export function inspectWorkflow(item:{id:string;revision:number;host:string;title:string},host:string,edit:()=>void,updated:(revision:number)=>void){
 const dialog=node('dialog','','workflow-definition');
 dialog.setAttribute('aria-label','Workflow definition');
 const top=node('div','','wd-header'),title=node('div'),close=button('Close',()=>dialog.close());
 title.append(node('small','MARKOV   /   WORKFLOW'),node('h2',item.title));
 top.append(chain(-1),title,close);
 const content=node('div','Loading workflow…','wd-content');
 content.tabIndex=0;
 dialog.append(top,content);document.body.append(dialog);
 dialog.onclose=()=>dialog.remove();dialog.showModal();
 void workflowRequest<Definition>(item.id).then(d=>{
  if(!dialog.open)return;
  if(d.profile!=='pr-watch'||d.version!==1||d.revision!==item.revision||d.host!==item.host)throw Error('Workflow changed. Refresh Schedules.');
  const nav=node('div','','wd-nav'),body=node('div','','wd-body');
  const select=(name:string)=>{
   for(const child of nav.children)child.setAttribute('aria-pressed',String(child.textContent===name));
   body.replaceChildren();
   if(name==='Overview'&&d.archived){
    body.append(node('p','Paused operator schedule. The manifest is unavailable. These are the stored bindings and current bundled sources. Historical pins cannot be verified.','wd-note'),node('pre',JSON.stringify(d.execution,null,2)));
   }else if(name==='Overview'){
    const grid=node('div','','wd-grid'),steps=node('section'),targets=node('section');
    const label=node('h3','Steps in order');steps.append(label);
    const list=node('ol');
    const step=(title:string,type:string,where:string,description:string,file?:string)=>{
     const li=node('li'),line=node('div','','wd-step');
     line.append(node('strong',title),node('span',where));
     li.append(line,node('code',type),node('p',description));
     if(file)li.append(button(file,()=>select(file)));
     list.append(li);
    };
    step('Preflight','ssh_shell_exec','SSH · '+host,'Check Python with /usr/bin/python3 --version. Timeout 10 s.');
    step('Manifest','set_fact','Local','Load the '+d.targets.length+' watched targets.');
    step('Inspect','ssh_script_exec','SSH · '+host,'Run the fixed GitHub GraphQL queries via ~/bin/gh.'+(d.targets.some(t=>t.gitlab)?' GitLab MRs use fixed GETs via ~/bin/glab.':'')+' Two targets at a time, 30 s each. Register readings.','read.py');
    step('Assemble','script_exec','Local','Combine readings into a single report for this time slot. Register report.','assemble.py');
    step('Publish','write_file','Local','Write report.stdout to private report.json (0600) for CC to compare.');
    steps.append(list,node('p','No step marks its output as secret. This view contains no runtime output.','wd-note'));
    targets.append(node('h3','Watch list · '+d.targets.length));
    for(const t of d.targets){
     const row=node('div','','wd-target');
     row.append(node('span',(t.gitlab?'GitLab · ':'')+t.repo),node('strong',(t.gitlab?'!':'#')+t.number),node('span','CC-'+t.ticket));targets.append(row);
     const details=[t.note,t.until_closed||d.follow_until_closed?.includes(t.target)?'Until merged or closed':''].filter(Boolean);
     if(details.length)targets.append(node('div',details.join(' · '),'wd-note'));
    }
    const pins=node('div','','wd-pins');
    pins.append(node('h3','Version & integrity'));
    for(const [name,value] of [['Markov commit',d.pins.markov_revision],['CLI binary',d.pins.binary_sha256],...Object.entries(d.pins.sources),['Watch list',d.pins.targets_sha256]]){
     const entry=node('div');entry.append(node('span',name),node('code',value));pins.append(entry);
    }
    pins.append(node('p','SHA-256 for the pinned CLI, bundled files and target list.','wd-note'));
    targets.append(pins);grid.append(steps,targets);body.append(grid);
   }else if(name==='Changes'){
    body.append(reviews(d,item.id,revision=>{dialog.close();updated(revision);}));
   }else{
    const lang=name.endsWith('.py')?'python':name.endsWith('.json')?'json':'yaml';
    const pre=node('pre'),code=node('code',name==='schedule.json'?JSON.stringify(item,(key,value)=>['latest_run','endpoint'].includes(key)?undefined:value,2):lang==='json'?JSON.stringify(d.targets,null,2):d.files[name],'language-'+lang);
    pre.append(code);
    body.append(node('p',name==='watch.yaml'?'Raw template. CC fills in the SSH destination, targets and time slot at dispatch.':lang==='json'?'Saved definition · read only':'Bundled Python source · read only','wd-note'),pre);
    highlightChatCode(body);
   }
   content.scrollTop=0;
  };
  for(const name of ['Overview',...(d.editable_targets?['Changes']:[]),'watch.yaml',...(d.archived?[]:['targets.json']),'read.py','assemble.py','schedule.json'])nav.append(button(name,()=>select(name)));
  const bar=node('div','','wd-meta');
  bar.append(node('strong',d.profile+' v'+d.version),node('span','Markov '+d.pins.markov_revision.slice(0,7)),node('span',d.archived?'Unbound · read only':'Steps pinned'));
  if(!d.archived)bar.append(button('Edit draft',()=>{dialog.close();edit();}));
  content.replaceChildren(nav,body);dialog.insertBefore(bar,content);select('Overview');
 }).catch(e=>{content.textContent=String(e);});
}
