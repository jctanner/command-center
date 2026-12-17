import {chain} from './workflow-runs';
import './workflow-definition.css';

type Pins={markov_revision:string;binary_sha256:string;sources:Record<string,string>;targets_sha256:string};
type Definition={profile:string;version:number;revision:number;host:string;pins:Pins;files:Record<string,string>;
 targets:{repo:string;number:number;ticket:number}[]};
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

export function inspectWorkflow(item:{id:string;revision:number;host:string;title:string},host:string,edit:()=>void){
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
   if(name==='Overview'){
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
    step('Manifest','set_fact','Local','Load the '+d.targets.length+' watched pull requests and their owner tickets.');
    step('Inspect','ssh_script_exec','SSH · '+host,'Run the fixed GitHub GraphQL queries via ~/bin/gh. Two PRs at a time, 30 s each. Register readings.','read.py');
    step('Assemble','script_exec','Local','Combine readings into a single report for this time slot. Register report.','assemble.py');
    step('Publish','write_file','Local','Write report.stdout to private report.json (0600) for CC to compare.');
    steps.append(list,node('p','No step marks its output as secret. This view contains no runtime output.','wd-note'));
    targets.append(node('h3','Watch list · '+d.targets.length));
    for(const t of d.targets){
     const row=node('div','','wd-target');
     row.append(node('span',t.repo),node('strong','#'+t.number),node('span','CC-'+t.ticket));targets.append(row);
    }
    const pins=node('div','','wd-pins');
    pins.append(node('h3','Version & integrity'));
    for(const [name,value] of [['Markov commit',d.pins.markov_revision],['CLI binary',d.pins.binary_sha256],...Object.entries(d.pins.sources),['Watch list',d.pins.targets_sha256]]){
     const entry=node('div');entry.append(node('span',name),node('code',value));pins.append(entry);
    }
    pins.append(node('p','SHA-256 for the pinned CLI, bundled files and target list.','wd-note'));
    targets.append(pins);grid.append(steps,targets);body.append(grid);
   }else{
    body.append(node('p',name==='watch.yaml'?'Raw template. CC fills in the SSH destination, targets and time slot at dispatch.':'Bundled Python source · read only','wd-note'),node('pre',d.files[name]));
   }
   content.scrollTop=0;
  };
  for(const name of ['Overview','watch.yaml','read.py','assemble.py'])nav.append(button(name,()=>select(name)));
  const bar=node('div','','wd-meta');
  bar.append(node('strong',d.profile+' v'+d.version),node('span','Markov '+d.pins.markov_revision.slice(0,7)),node('span','Read only'),button('Edit draft',()=>{dialog.close();edit();}));
  content.replaceChildren(nav,body);dialog.insertBefore(bar,content);select('Overview');
 }).catch(e=>{content.textContent=String(e);});
}
