import {newOrbit,projectOrbit} from './gordon';
import './workflow-runs.css';

type Opinion={head?:string;verdict:string};
type Fact={
 source?:string;
 activity?:{key?:string;gist:string;author?:string;at:number}[];
 reviewers?:Record<string,{latest?:Opinion;opinion?:Opinion}>;
 current?:{head?:string;review_decision?:string;state?:string;checks?:string};
 exclusions?:string[];
 target:string;ticket:number;changes:string[];exceptions:string[];gaps:string[]};
const priority=(d:Fact)=>d.exceptions.length?3:d.gaps.length?2:d.changes.length?1:0;
type Outcome='Quiet'|'Routine'|'Exception'|'Coverage gap';
export type WorkflowRun={
 schedule:string;title:string;started:number;ended?:number;sequence:number;
 phase:string;step?:string;step_index?:number;complete?:number;total?:number;last?:Outcome;
 workflow:{id:string;job_digest?:{outcome:string;reason:string;run_id?:string|null;harnesses?:Record<string,{method:string;status:string;before:string|null;after:string|null}>};digest:Fact[];result_sha256?:string;profile_revision?:number;schedule_revision?:number;pins?:{markov_revision:string;binary_sha256:string;targets_sha256:string;sources:Record<string,string>}};
};
const key=(r:WorkflowRun)=>r.schedule+'/'+r.workflow.id;
const colors=['#63aeff','#43d6d9','#8addaa','#ffd363','#ffa052','#be9cf6'];
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text='',cls='')=>{
 const n=document.createElement(tag);n.className=cls;n.textContent=text;return n;
};
function outcome(r:WorkflowRun):Outcome {
 const rows=r.workflow.digest;
 if(rows.some(d=>d.exceptions.length))return 'Exception';
 if(!rows.length||rows.some(d=>d.gaps.length))return 'Coverage gap';
 return rows.some(d=>d.changes.length)?'Routine':'Quiet';
}
function status(r:WorkflowRun){
 return r.ended==null?'Running':r.phase==='failed'?'Failed':outcome(r);
}
function progress(r:WorkflowRun){
 if(r.ended!=null){
  const rows=r.workflow.digest;
  return rows.length?rows.filter(d=>!d.gaps.length).length+' / '+rows.length+' targets complete':'No observations';
 }
 return [r.step,r.total&&r.complete!=null?r.complete+' / '+r.total+' targets':''].filter(Boolean).join(' · ')||'Progress unavailable';
}
function timing(r:WorkflowRun){
 const seconds=Math.max(0,Math.floor((r.ended??Date.now()/1000)-r.started));
 return new Date(r.started*1000).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})+' · '+Math.floor(seconds/60)+'m '+seconds%60+'s';
}
// The node ordinal comes from observed step transitions, never the animation clock.
export function chain(index:number){
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
 svg.setAttribute('viewBox','-15 -15 30 30');svg.setAttribute('aria-hidden','true');
 for(const [i,color] of colors.entries()){
  const arc=document.createElementNS(svg.namespaceURI,'path');
  arc.setAttribute('d','M0 -11 A11 11 0 0 1 9.526 -5.5');
  arc.setAttribute('stroke',color);arc.setAttribute('stroke-width','1.9');
  arc.setAttribute('fill','none');arc.setAttribute('transform','rotate('+i*60+')');svg.append(arc);
 }
 for(const [i,color] of colors.entries()){
  const dot=document.createElementNS(svg.namespaceURI,'circle'),on=i===index%6;
  dot.setAttribute('cy','-11');dot.setAttribute('r',on?'3.23':'2.45');
  dot.setAttribute('stroke',color);dot.setAttribute('stroke-width','1.7');
  dot.setAttribute('fill',on?'white':'#091423');dot.setAttribute('transform','rotate('+i*60+')');svg.append(dot);
 }
 return svg;
}

type Output={id:string;lines:{stream:'stdout'|'stderr';text:string}[];truncated:boolean;sealed:boolean};
// Only opened human views get output. Never attach it to /queue or a digest.
const sensitive=/authorization|bearer\s|password|passwd|secret|token|api[_-]?key|cookie|xox[bp]-|eyJ|private key|gh[pousr]_|github_pat_|glpat-|sk-|AKIA[A-Z0-9]{16}|:\/\/[^\s/]+@|[a-z0-9_+/-]{36,}/i;
function renderOutput(log:HTMLElement,out:Output){
 const nodes:HTMLElement[]=[];
 const privateKey=new Set<string>();
 let bytes=0,limited=out.truncated;
 const encoder=new TextEncoder();
 for(const line of out.lines){
  if(line.stream!=='stdout'&&line.stream!=='stderr')continue;
  if(nodes.length>=400||line.text.length>4096){limited=true;break}
  const clean=line.text.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,'');
  if(/-----BEGIN .*PRIVATE KEY/i.test(clean))privateKey.add(line.stream);
  const text=privateKey.has(line.stream)||sensitive.test(clean)?'[redacted]':clean;
  if(/-----END .*PRIVATE KEY/i.test(clean))privateKey.delete(line.stream);
  bytes+=encoder.encode(text).length+1;
  if(bytes>32768){limited=true;break}
  const row=el('div','',line.stream);
  row.append(el('b',line.stream),el('span',text));nodes.push(row);
 }
 if(limited)nodes.push(el('small','Output capped · remaining lines omitted'));
 if(!nodes.length)nodes.push(el('small',out.sealed?'No output recorded':'Waiting for output…'));
 const follow=log.scrollHeight-log.scrollTop-log.clientHeight<24;
 log.replaceChildren(...nodes);
 if(follow)log.scrollTop=log.scrollHeight;
}

class RunView {
 readonly root=el('section','','workflow-view');
 private summary=el('div','','workflow-summary');
 private log=el('div','','workflow-log');
 private digest=el('div','','workflow-digest');
 private controller=new AbortController();
 private timer=0;
 private rendered=-1;
 private run:WorkflowRun;
 constructor(r:WorkflowRun,close:()=>void){
  this.run=r;
  const top=el('div','','workflow-top'),back=el('button','Close');
  back.type='button';back.onclick=close;
  top.append(el('strong','Markov  /  '+r.title),back);
  this.log.setAttribute('role','log');this.log.setAttribute('aria-label','Workflow output');
  this.log.tabIndex=0;
  this.root.append(top,this.summary,el('h3','Run output'),this.log,el('h3','Receipt & digest'),this.digest);
  this.update(r);void this.poll();
 }
 update(r:WorkflowRun){
  if(key(this.run)!==key(r)||r.sequence<this.run.sequence)return;
  this.run=r;this.tick();this.root.classList.toggle("has-digest",r.workflow.digest.length>0);
  const pins=r.workflow.pins;
  const version=el('details');
  version.append(el('summary','pr-watch v'+(r.workflow.profile_revision??'?')+' · schedule revision '+(r.workflow.schedule_revision??'?')+(pins?' · Markov '+pins.markov_revision.slice(0,7):' · hashes not recorded')));
  if(pins)for(const [label,value] of Object.entries({'Markov commit':pins.markov_revision,'CLI SHA-256':pins.binary_sha256,'Targets SHA-256':pins.targets_sha256,...pins.sources}))version.append(el('div',label+' · '+value));
  this.digest.replaceChildren(...r.workflow.digest.slice().sort((a,b)=>priority(b)-priority(a)).map(d=>{
   const row=el('div','','workflow-target');
   row.append(el('strong',d.target+' · CC-'+d.ticket+'   '),
    el('span',[...d.exceptions,...d.changes,...d.gaps.map(g=>'Gap: '+g)].join(' · ').replaceAll('_',' ')||'No changes'));
   for(const a of d.activity??[]){
    const event=el('span',new Date(a.at*1000).toLocaleString()+' · '+(a.author||'Unknown author')+' · '+a.gist,'workflow-event');
    const match=a.key?.match(/^(review|comment)\/(\d+)\/\d+$/);
    if(match&&d.source&&/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(d.source)){
     const link=el('a','View '+match[1]);
     link.href=d.source+(match[1]==='review'?'#pullrequestreview-':'#issuecomment-')+match[2];
     link.target='_blank';link.rel='noopener noreferrer';event.append(' · ',link);
    }
    row.append(event);
   }
   if(d.current?.head){
    const info=el('details'),c=d.current;
    info.append(el('summary',[c.head?.slice(0,8),c.state,c.checks,'GitHub decision: '+(c.review_decision||'none')].filter(Boolean).join(' · ').replaceAll('_',' ')));
    const describe=(v:Opinion)=>v.verdict.replaceAll('_',' ')+' @ '+(v.head?.slice(0,8)||'unknown');
    for(const [name,r] of Object.entries(d.reviewers??{})){
     if(r.latest)info.append(el('span',name+' · '+describe(r.latest)+(r.opinion&&describe(r.opinion)!==describe(r.latest)?' · last opinion: '+describe(r.opinion):''),'workflow-event'));
    }
    if(d.exclusions?.includes('bot_finding_counts'))info.append(el('small','Bot finding counts are not measured.'));
    row.append(info);
   }
   return row;
  }),version,el('small','Run '+r.workflow.id+(r.workflow.result_sha256?' · SHA-256 '+r.workflow.result_sha256:' · Digest pending')));
 }
 tick(){
  const r=this.run;
  this.summary.textContent=status(r)+' · '+timing(r)+' · '+progress(r);
 }
 private async poll(){
  const {workflow,schedule}=this.run;
  try{
   if(!/^[a-z0-9_-]+$/i.test(schedule)||!/^[a-f0-9-]{36}$/i.test(workflow.id))throw Error();
   const response=await fetch('/api/v1/schedules/'+schedule+'/runs/'+workflow.id+'/output',
    {cache:'no-store',headers:{'X-CC-Workflow-View':'1'},signal:AbortSignal.any([this.controller.signal,AbortSignal.timeout(8000)])});
   if(!response.ok)throw Error();
   const out:Output=await response.json();
   if(out.id!==workflow.id||this.controller.signal.aborted)throw Error();
   // Snapshots append complete lines. Avoid disrupting selection while idle.
   if(this.rendered!==out.lines.length||out.sealed||out.truncated)renderOutput(this.log,out);
   this.rendered=out.lines.length;
   if(!out.sealed&&!out.truncated)this.timer=window.setTimeout(()=>void this.poll(),750);
  }catch{if(!this.controller.signal.aborted)this.log.append(el('small','Output unavailable'))}
 }
 stop(){clearTimeout(this.timer);this.controller.abort();this.root.remove()}
}

let modal:RunView|undefined;
export function openWorkflow(r:WorkflowRun){
 const dialog=el('dialog','','workflow-dialog');
 dialog.setAttribute('aria-label','Workflow receipt');
 const view=new RunView(r,()=>dialog.close());modal=view;
 dialog.onclose=()=>{if(modal===view)modal=undefined;view.stop();dialog.remove()};
 dialog.append(view.root);document.body.append(dialog);dialog.showModal();
}

class Marker {
 card=el('button','','workflow-card');
 symbol=el('button','','workflow-symbol');
 path=newOrbit();
 phase:number;
 time=0;
 clock=el('span');
 constructor(public run:WorkflowRun,select:()=>void,phase:number){
  this.phase=phase;this.card.type=this.symbol.type='button';
  this.card.onclick=select;this.symbol.onclick=()=>openWorkflow(this.run);
  this.render();
 }
 update(r:WorkflowRun){
  if(this.run.sequence>=r.sequence||this.run.ended!=null)return;
  this.run=r;this.render();
 }
 private render(){
  const r=this.run;
  const state=status(r),title=el('strong',r.title),action=el('span','Receipt & digest ›');
  const head=el('span','','wf-row'),foot=el('span','','wf-row');
  head.append(el('b','Markov · '+state),this.clock);
  foot.append(el('span','Last run · '+(r.last||'—')),action);
  this.card.replaceChildren(chain(r.step_index??-1),head,title,el('span',progress(r)),foot);
  this.symbol.replaceChildren(chain(r.step_index??-1));
  this.symbol.dataset.name=r.title;
  this.symbol.title=['Markov',r.title,state,progress(r),'Receipt & digest'].join(' · ');
  this.symbol.setAttribute('aria-label',this.symbol.title);
  this.card.dataset.state=this.symbol.dataset.state=state;
 }
 paint(dt:number,compact:boolean,rx:number,ry:number){
  this.time+=dt;this.phase+=dt*this.path.velocity;
  const {x,y,z}=projectOrbit(this.path,this.phase,this.time,rx*.89,ry*.85);
  const depth=Math.max(-1,Math.min(1,z)),s=this.symbol.style;
  s.transform='translate('+x+'px,'+y+'px)';
  s.zIndex=String(1001+Math.round(depth*1000));
  s.setProperty('--diameter',Math.max(compact?24:26,(compact?20.88:29)*(1+.34*depth))+'px');
  s.filter='brightness('+(1+.2*depth)+')';
 }
}

// Both surfaces use one completion timestamp even across refreshes and tab switches.
export class WorkflowRuns {
 private entries=new Map<string,Marker>();
 private timer=0;
 private selected?:RunView;
 private orbit?:HTMLElement;
 private reduced=matchMedia('(prefers-reduced-motion: reduce)');
 get open(){return !!this.selected}
 constructor(private body:HTMLElement){}
 close(){
  if(!this.selected)return;
  this.selected.stop();this.selected=undefined;
  for(const entry of this.entries.values())entry.card.removeAttribute('aria-current');
  this.body.classList.remove('workflow-open');
 }
 private select(r:WorkflowRun){
  this.close();
  this.selected=new RunView(r,()=>this.close());
  this.entries.get(key(r))?.card.setAttribute('aria-current','true');
  this.body.classList.add('workflow-open');this.body.append(this.selected.root);
  this.selected.root.querySelector('button')?.focus({preventScroll:true});
 }
 observe(runs:WorkflowRun[]){
  const seen=new Set<string>();
  for(const r of runs){
   const id=key(r);seen.add(id);
   let entry=this.entries.get(id);
   if(!entry){
    entry=new Marker(r,()=>this.select(entry!.run),-.75+this.entries.size*2.4);
    this.entries.set(id,entry);
   }else entry.update(r);
   this.selected?.update(entry.run);modal?.update(entry.run);
   if(this.orbit&&entry.symbol.parentElement!==this.orbit)this.orbit.append(entry.symbol);
  }
  for(const [id,e] of this.entries)if(!seen.has(id))this.remove(id,e);
  this.tick();
 }
 private remove(id:string,e:Marker){e.symbol.remove();e.card.remove();this.entries.delete(id)}
 private tick=()=>{
  clearTimeout(this.timer);
  this.selected?.tick();modal?.tick();
  let delay=1000;
  for(const [id,e] of this.entries){
   const r=e.run;e.clock.textContent=timing(r);
   if(r.ended==null)continue;
   const age=Date.now()-r.ended*1000-(outcome(r)==='Exception'?30000:0);
   const fade=this.reduced.matches?0:2500;
   if(age>=fade){this.remove(id,e);continue}
   const opacity=String(age<=0?1:1-age/fade);
   e.card.style.opacity=e.symbol.style.opacity=opacity;
   delay=Math.min(delay,age<0?-age:50);
  }
  if(this.entries.size)this.timer=window.setTimeout(this.tick,delay);
 };
 cards(search:string){
  return [...this.entries.values()].filter(e=>('markov '+e.run.title).toLowerCase().includes(search.toLowerCase().trim())).map(e=>e.card);
 }
 attach(field:HTMLElement){
  this.orbit=field;
  for(const e of this.entries.values())if(e.symbol.parentElement!==field)field.append(e.symbol);
 }
 paint(dt:number,compact:boolean,x:number,y:number){
  for(const e of this.entries.values())e.paint(dt,compact,x,y);
 }
}
