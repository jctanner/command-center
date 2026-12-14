import {Gordon} from './gordon';
import type {QueueTarget} from './queue';
import {Swarm} from './butterfly';

type Agent={name:string;machine:string;state:string;runtime?:number|null;fill?:number;target:QueueTarget};
type Host={id:string;connection_revision:string;error?:string;limited:boolean;items:{pane:string;attention?:{instance:string}}[]};
type Flight={agent:Agent;button:HTMLButtonElement;phase:number;seed:number;swarm:Swarm;frozenAt?:number};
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
 private flights=new Map<string,Flight>();
 private elapsed=0;
 private holdUntil=0;
 private height=0;
 private mode='';
 private size=0;
 private width=0;
 private frame=0;
 private last=0;
 private visible=false;
 private paused=false;
 constructor(private open:(target:QueueTarget)=>void){
  this.element.className='cmd-orbit';
  this.field.className='cmd-field';
  this.label.className='cmd-counts';
  this.canvas.setAttribute('aria-hidden','true');
  this.field.append(this.canvas);this.element.append(this.field,this.label);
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
 update(state:string,all:Agent[],hosts:Host[]){
  const mode=state==='working'?'thinking':needsInput(state)?'waiting':state==='offline'?'offline':'idle';
  if(mode!==this.mode){this.mode=mode;this.scene.set(mode,0)}
  const current=new Map(all.map(a=>[key(a.target),a]));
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
    flight={agent,button,seed,phase,swarm:new Swarm(button,orange,seed)};
    this.flights.set(id,flight);
    // Hold targets steady while aiming. A parked pointer must not stop the orbit.
    button.onpointermove=button.onpointerdown=()=>{this.holdUntil=performance.now()+1200};
    button.onclick=()=>this.open(agent.target);
    this.field.append(button);
   }
   flight.agent=agent;
   const b=flight.button,unavailable=agent.state==='disconnected',input=needsInput(agent.state);
   if(agent.state==='working')working++;
   if(input)waiting++;
   if(unavailable)offline++;
   const status=input?'Needs input':agent.state==='rate_limited'?'Usage limited':agent.state[0].toUpperCase()+agent.state.slice(1);
   b.title=[agent.name,agent.machine,status,agent.fill==null?'':Math.round(agent.fill*100)+'% context'].filter(Boolean).join(' · ');
   b.setAttribute('aria-label',b.title);b.dataset.name=agent.name;
   b.disabled=unavailable;b.dataset.waiting=String(input);b.dataset.state=agent.state;
   if(unavailable)flight.frozenAt??=this.elapsed;
   else flight.frozenAt=undefined;
   flight.swarm.update(unavailable?'offline':input?'waiting':agent.state==='working'?'working':'idle',agent.fill);
  }
  this.label.textContent=[current.size+(current.size===1?' agent':' agents'),working+' working',waiting?waiting+' awaiting input':'',
   offline?offline+' offline':'',hosts.some(h=>h.error||h.limited)?'Partial inventory':''].filter(Boolean).join(' · ');
  this.sync();
 }
 setVisible(visible:boolean){this.visible=visible;this.sync()}
 setPaused(paused:boolean){this.paused=paused;this.sync()}
 private sync(){
  cancelAnimationFrame(this.frame);this.last=0;
  if(!this.visible||document.hidden||this.size<1)return;
  const still=this.paused||this.reduce.matches;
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
  this.scene.draw(dt,still);
  if(performance.now()>this.holdUntil&&!this.field.contains(document.activeElement))this.elapsed+=Math.min(dt,.065);
  const compact=this.width<720||this.height<360;
  const halfWidth=Math.max(0,this.width/2-(compact?34:48)),halfHeight=Math.max(0,this.height/2-(compact?54:66));
  this.field.classList.toggle('compact-swarms',compact);
  const limit=Math.max(0,this.width/2-60);
  const inner=this.size*.40;
  for(const {agent,button,phase,seed,swarm,frozenAt} of this.flights.values()){
   // Spread the first day across the available extra space. Jitter stays fixed across polls.
   const age=Math.min(1,Math.log1p(Math.max(0,agent.runtime??0)/600)/Math.log(145));
   const lane=.22+seed*.32+age*.46;
   const radius=(max:number)=>Math.min(max,inner+Math.max(0,max-inner)*lane);
   const angle=phase+(frozenAt??this.elapsed)*.055;
   const dx=radius(halfWidth)*Math.cos(angle),dy=radius(halfHeight)*Math.sin(angle);
   button.style.transform='translate('+dx+'px,'+dy+'px)';
   button.style.setProperty('--offset',Math.max(-limit,Math.min(limit,dx))-dx+'px');
   if(button.dataset.top!==String(dy<0))button.dataset.top=String(dy<0);
   swarm.draw(dt,compact);
  }
 }
}
