import {agentSummary,WorkerPreview,type PreviewAgent} from './command-preview';
import type {WorkflowRuns} from './workflow-runs';
import {CommandSignals} from './command-signals';
import {Gordon,newOrbit,projectOrbit,type Orbit} from './gordon';
import type {QueueTarget} from './queue';
import {Swarm} from './butterfly';

type Agent=PreviewAgent&{schedule?:{id:string;title:string;due:number};members?:QueueTarget[];watch?:'paused'|'watched'|'muted';ticket?:number;fill?:number};
type Host={id:string;connection_revision:string;error?:string;limited:boolean;items:{pane:string;attention?:{instance:string}}[]};

type Flight={id:string;agent:Agent;button:HTMLButtonElement;phase:number;orbit:Orbit;shared?:{orbit:Orbit;runtime:number};time:number;pace:number;forecast:{x:number;y:number;z:number};swarm:Swarm};
const tau=2*Math.PI;
const needsInput=(s:string)=>s==='approval'||s==='awaiting_trust';
const key=(t:QueueTarget)=>JSON.stringify([t.host,t.connection,t.session,t.window,t.pane,t.instance]);

// Place a new arrival in the largest gap without moving existing butterflies.
function nextPhase(flights:Map<string,Flight>){
 const phases=Array.from(flights.values(),f=>f.phase).sort((a,b)=>a-b);
 if(!phases.length)return .38;
 let gap=0,phase=0;
 phases.forEach((a,i)=>{
  const distance=(phases[i+1]??phases[0]+tau)-a;
  if(distance>gap){gap=distance;phase=a+gap/2}
 });
 return phase%tau;
}
export class CommandOrbit {
 readonly element=document.createElement('div');
 private canvas=document.createElement('canvas');
 private label=document.createElement('span');
 private field=document.createElement('div');
 private scene=new Gordon(this.canvas.getContext('2d')!);
 private reduce=matchMedia('(prefers-reduced-motion: reduce)');
 private workflows?:WorkflowRuns;
 attachWorkflows(runs:WorkflowRuns){this.workflows=runs;runs.attach(this.field)}
 private flights=new Map<string,Flight>();
 private coordinator?:{host:string;instance:string};
 private signals=new CommandSignals(target=>Array.from(this.flights.values()).find(f=>
  (f.agent.members||[f.agent.target]).some(t=>t.host===target.host&&t.instance===target.instance))?.id);
 private holdUntil=0;
 private height=0;
 private mode='';
 private size=0;
 private width=0;
 private frame=0;
 private last=0;
 private visible=false;
 private paused=false;
 private preview:WorkerPreview;
 private hint=document.createElement('div');
 constructor(open:(target:QueueTarget)=>void){
  this.preview=new WorkerPreview(open);
  this.hint.className='cmd-hover';this.hint.hidden=true;
  this.element.append(this.hint);
  this.element.className='cmd-orbit';
  this.field.className='cmd-field';
  this.label.className='cmd-counts';
  this.canvas.setAttribute('aria-hidden','true');
  this.field.append(this.canvas,this.signals.layer);
  this.field.addEventListener('pointermove',e=>{
   if(e.target instanceof Element&&e.target.closest('.workflow-symbol'))this.holdUntil=performance.now()+1200;
  });this.element.append(this.field,this.label);
  new ResizeObserver(([entry])=>{
   const {width,height}=entry.contentRect;
   this.width=width;this.height=height;
   this.size=Math.max(0,Math.min(width-12,height,740));
   const n=Math.round(this.size*Math.min(devicePixelRatio,2));
   if(n!==this.canvas.width)this.canvas.width=this.canvas.height=n;
   this.canvas.style.width=this.size+'px';
   this.sync();
  }).observe(this.field);
  this.reduce.onchange=()=>this.sync();
  document.addEventListener('visibilitychange',()=>this.sync());
 }
 update(state:string,all:Agent[],hosts:Host[],coordinator?:{host:string;instance:string}){
  this.coordinator=coordinator;
  const mode=state==='working'?'thinking':needsInput(state)?'waiting':state==='offline'?'offline':'idle';
  if(mode!==this.mode){this.mode=mode;this.scene.set(mode,0)}
  const current=new Map<string,Agent>();
  const priority=(a:Agent)=>needsInput(a.state)?4:a.state==='working'?3:a.state==='rate_limited'?2:a.state==='disconnected'?0:1;
  for(const agent of all){
   const group=agent.schedule;
   if(!group){current.set(key(agent.target),agent);continue}
   const id='schedule:'+group.id,prior=current.get(id);
   const members=[...(prior?.members||[]),agent.target];
   const best=prior&&(priority(prior)>priority(agent)||priority(prior)===priority(agent)&&prior.schedule!.due>group.due)?prior:agent;
   current.set(id,{...best,members,name:members.length+' run'+(members.length===1?'':'s')+' · '+group.title});
  }
  // Absence on a failed or partial scan is not evidence of closure.
  for(const [id,f] of this.flights){
   if(current.has(id))continue;
   const t=f.agent.target,h=hosts.find(h=>h.id===t.host&&h.connection_revision===t.connection);
   if(h&&(h.error||h.limited)&&!h.items.some(item=>item.pane===t.pane&&item.attention?.instance)){
    current.set(id,{...f.agent,state:'disconnected'});
   }else{
    f.button.remove();this.flights.delete(id);
   }
  }
  this.preview.check([...current.values()]);
  this.hint.hidden=true;
  let working=0,waiting=0,offline=0;
  const initial=!this.flights.size;
  let orangeCount=Array.from(this.flights.values()).filter(f=>f.button.dataset.hue==='orange').length;
  for(const [id,agent] of current){
   let flight=this.flights.get(id);
   if(!flight){
    const button=document.createElement('button');
    button.className='cmd-butterfly';button.type='button';
    const seed=Math.random(),phase=initial?(.38+tau*this.flights.size/current.size)%tau:nextPhase(this.flights);
    const orange=orangeCount*2<this.flights.size;
    if(orange)orangeCount++;
    const pair=this.flights.size===1?this.flights.values().next().value:undefined;
    flight={id,agent,button,phase,time:0,pace:0,forecast:{x:0,y:0,z:0},orbit:newOrbit(pair?.orbit),swarm:new Swarm(button,orange,seed)};
    this.flights.set(id,flight);
    // Hold targets steady while aiming. A parked pointer must not stop the orbit.
    button.onpointermove=button.onpointerdown=()=>{this.holdUntil=performance.now()+1200};
    const hint=()=>{
     const a=this.flights.get(id)?.agent;if(!a||button.disabled)return;
     const rect=button.getBoundingClientRect();
     this.hint.textContent=a.name+'\n'+agentSummary(a);
     this.hint.hidden=false;
     this.hint.style.left=Math.max(8,Math.min(innerWidth-this.hint.offsetWidth-8,rect.left+21-this.hint.offsetWidth/2))+'px';
     this.hint.style.top=(rect.top>this.hint.offsetHeight+16?rect.top-this.hint.offsetHeight-8:rect.bottom+8)+'px';
    };
    button.onfocus=hint;
    button.onpointerenter=e=>{if(e.pointerType==='mouse')hint()};
    button.onblur=button.onpointerleave=()=>{this.hint.hidden=true};
    button.onclick=()=>{
     this.hint.hidden=true;
     const a=this.flights.get(id)?.agent;
     if(a&&!button.disabled)void this.preview.show(a);
    };
    this.field.append(button);
   }
   flight.agent=agent;
   const b=flight.button,unavailable=agent.state==='disconnected',input=needsInput(agent.state);
   if(agent.state==='working')working++;
   if(input)waiting++;
   if(unavailable)offline++;
   const status=input?'Needs input':agent.state==='rate_limited'?'Usage limited':agent.state[0].toUpperCase()+agent.state.slice(1);
   b.dataset.watch=unavailable?'':agent.watch||'';
   const watch=b.dataset.watch==='muted'?'Coordinator notifications muted':b.dataset.watch==='watched'?'Watched by coordinator':b.dataset.watch==='paused'?'Coordinator watch paused':'';
   b.title=[agent.name,agent.machine,status,watch,agent.fill==null?'':Math.round(agent.fill*100)+'% context'].filter(Boolean).join(' · ');
   b.setAttribute('aria-label',b.title);b.dataset.name=agent.name;
   b.disabled=unavailable;b.dataset.waiting=String(input);b.dataset.state=agent.state;
   flight.swarm.update(unavailable?'offline':input?'waiting':agent.state==='working'?'working':'idle',agent.fill);
  }
  this.groupTickets();
  this.label.textContent=[current.size+(current.size===1?' agent':' agents'),working+' working',waiting?waiting+' awaiting input':'',
   offline?offline+' offline':'',hosts.some(h=>h.error||h.limited)?'Partial inventory':''].filter(Boolean).join(' · ');
  this.sync();
 }
 private groupTickets(){
  const groups=new Map<number,Flight[]>();
  for(const flight of this.flights.values()){
   if(flight.button.disabled)continue;
   flight.shared=undefined;
   const ticket=flight.agent.ticket;
   if(!ticket)continue;
   const group=groups.get(ticket)??[];
   group.push(flight);groups.set(ticket,group);
  }
  for(const [ticket,group] of groups){
   if(group.length<2)continue;
   // Map insertion order is stable across inventory polls. Keep the first swarm
   // on its path and space the others around it, retaining independent buttons.
   const first=group[0];
   const shared={orbit:first.orbit,runtime:Math.max(...group.map(f=>f.agent.runtime??0))};
   group.forEach((f,i)=>{
    f.shared=shared;f.time=first.time;f.pace=0;
    f.phase=(first.phase+tau*i/group.length)%tau;
    f.button.title+=' · Shared orbit CC-'+ticket;
    f.button.setAttribute('aria-label',f.button.title);
   });
  }
 }
 setVisible(visible:boolean){if(!visible){this.preview.close();this.hint.hidden=true}this.visible=visible;this.sync()}
 setPaused(paused:boolean){this.paused=paused;this.sync()}
 private sync(){
  cancelAnimationFrame(this.frame);this.last=0;
  const visible=this.visible&&!document.hidden&&this.size>0;
  const still=this.paused||this.reduce.matches;
  this.signals.sync(visible&&!still?this.coordinator:undefined);
  if(!visible)return;
  this.paint(0,still);
  if(!still)this.frame=requestAnimationFrame(this.tick);
 }
 private tick=(now:number)=>{
  if(now-this.last>=1000/30){
   this.paint(this.last?(now-this.last)/1000:0,false);
   this.last=now;
  }
  this.frame=requestAnimationFrame(this.tick);
 };
 private paint(dt:number,still:boolean){
  const positions=new Map<string,{x:number;y:number;z:number}>();
  const step=performance.now()>this.holdUntil&&!this.field.contains(document.activeElement)?Math.min(dt,.065):0;
  const compact=this.width<720||this.height<360;
  const halfWidth=Math.max(0,this.width/2-(compact?44:60)),halfHeight=Math.max(0,this.height/2-(compact?60:78));
  this.field.classList.toggle('compact-swarms',compact);
  this.workflows?.paint(still?0:step,compact,halfWidth,halfHeight);
  const limit=Math.max(0,this.width/2-60);
  const flights=Array.from(this.flights.values());
  // Keep the eye clear on the short phone strip. Retain each swarm's
  // phase, depth, event endpoint and agent target on either side.
  const band=this.height<240||this.element.closest('#command-pane[data-phone]:not([data-phone=Gordon])');
  this.field.classList.toggle('cmd-short',this.height<134);
  let slot=0;
  for(const flight of flights){
   const {agent,button,shared}=flight;
   const orbit=shared?.orbit??flight.orbit;
   if(!button.disabled){
    flight.time+=step;
    flight.phase=(flight.phase+step*orbit.velocity*(1+flight.pace)+tau)%tau;
   }
   const age=Math.min(1,Math.log1p(Math.max(0,shared?.runtime??agent.runtime??0)/600)/Math.log(145));
   const radius=(max:number,variation:number,lane:number)=>{
    const inner=Math.min(max,this.size*.42)*(.88+.12*variation);
    return inner+(max-inner)*lane;
   };
   const rx=radius(halfWidth,orbit.width,.29+.30*orbit.width+.41*age);
   const ry=radius(halfHeight,orbit.height,.06+.79*orbit.height+.15*age);
   const projected=projectOrbit(orbit,flight.phase,flight.time,rx,ry);
   const z=projected.z;
   let {x,y}=projected;
   if(band){
    const side=slot%2;
    const lanes=Math.ceil((flights.length-side)/2);
    const fraction=(Math.floor(slot/2)+.5)/lanes;
    const inner=Math.max(38,this.size*.48);
    const spread=Math.max(0,this.width/2-inner-20);
    x=(side?1:-1)*(inner+fraction*spread)+Math.sin(flight.phase)*4;
    y=Math.cos(flight.phase)*9;
    slot++;
   }
   positions.set(flight.id,{x,y,z});
   const lead=button.disabled?0:1.8;
   flight.forecast=projectOrbit(orbit,flight.phase+lead*orbit.velocity,flight.time+lead,rx,ry);
   button.style.transform='translate('+x+'px,'+y+'px)';
   button.style.setProperty('--offset',Math.max(-limit,Math.min(limit,x))-x+'px');
   flight.swarm.draw(dt,compact,z);
  }
  this.scene.draw(dt,still,false,this.signals.draw(dt,positions));
  if(step)this.steer(flights,step,compact?92:140);
 }
 private steer(flights:Flight[],step:number,range:number){
  // Look ahead for close passes in 3D. Ease the arrival times apart instead
  // of pushing the projected positions. Shared tracks keep their common clock.
  const ease=1-Math.exp(-step/1.35);
  for(const f of flights){
   if(f.shared||f.button.disabled)continue;
   let adjustment=0;
   const a=f.forecast;
   for(const other of flights){
    if(other===f)continue;
    const b=other.forecast;
    const dz=(a.z-b.z)/.32;
    if(Math.abs(dz)>=1)continue;
    const dx=(a.x-b.x)/range,dy=(a.y-b.y)/range;
    const weight=1-dx*dx-dy*dy-dz*dz;
    if(weight>0){
     const yieldWay=other.shared||other.button.disabled||f.id<other.id;
     adjustment+=(yieldWay?-.24:.12)*weight*weight;
    }
   }
   f.pace+=(Math.max(-.24,Math.min(.12,adjustment))-f.pace)*ease;
  }
 }
}
