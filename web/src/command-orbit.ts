import {Gordon,newOrbit,type Orbit} from './gordon';
import type {QueueTarget} from './queue';
import {Swarm} from './butterfly';

type Agent={ticket?:number;name:string;machine:string;state:string;runtime?:number|null;fill?:number;target:QueueTarget};
type Host={id:string;connection_revision:string;error?:string;limited:boolean;items:{pane:string;attention?:{instance:string}}[]};

type Flight={agent:Agent;button:HTMLButtonElement;phase:number;orbit:Orbit;shared?:{orbit:Orbit;runtime:number};x:number;y:number;swarm:Swarm};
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
    const pair=this.flights.size===1?this.flights.values().next().value:undefined;
    flight={agent,button,phase,x:0,y:0,orbit:newOrbit(pair?.orbit),swarm:new Swarm(button,orange,seed)};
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
    f.shared=shared;
    f.phase=(first.phase+tau*i/group.length)%tau;
    f.button.title+=' · Shared orbit CC-'+ticket;
    f.button.setAttribute('aria-label',f.button.title);
   });
  }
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
  const step=performance.now()>this.holdUntil&&!this.field.contains(document.activeElement)?Math.min(dt,.065):0;
  const compact=this.width<720||this.height<360;
  const halfWidth=Math.max(0,this.width/2-(compact?34:48)),halfHeight=Math.max(0,this.height/2-(compact?54:66));
  this.field.classList.toggle('compact-swarms',compact);
  const limit=Math.max(0,this.width/2-60);
  const flights=Array.from(this.flights.values());
  for(const flight of flights){
   const {agent,button,shared}=flight;
   const orbit=shared?.orbit??flight.orbit;
   // Integrate independently so a disconnected swarm resumes exactly where it stopped.
   if(!button.disabled)flight.phase=(flight.phase+step*orbit.velocity+tau)%tau;
   const angle=flight.phase;
   const age=Math.min(1,Math.log1p(Math.max(0,shared?.runtime??agent.runtime??0)/600)/Math.log(145));
   const radius=(max:number,variation:number,lane:number)=>{
    const inner=Math.min(max,this.size*.42)*(.88+.12*variation);
    return inner+(max-inner)*lane;
   };
   const rx=radius(halfWidth,orbit.width,.15+.44*orbit.width+.41*age);
   const ry=radius(halfHeight,orbit.height,.06+.79*orbit.height+.15*age);
   // A phase offset between the axes tilts the ellipse without exceeding either screen bound.
   flight.x=rx*Math.cos(angle);
   flight.y=ry*Math.sin(angle+orbit.tilt);
  }
  // Paths can cross. Separate nearby hit targets without changing their orbital clocks.
  // Resolve vertically crowded labels as well as overlapping butterfly groups.
  for(let i=0;i<flights.length;i++){
   const a=flights[i];
   for(let j=0;j<i;j++){
    const b=flights[j],x=a.x-b.x,y=a.y-b.y;
    const gap=compact?76:100;
    if(Math.abs(x)>=gap||Math.abs(y)>=gap)continue;
    const distance=Math.hypot(x,y);
    if(distance>=gap)continue;
    // Leave shared tracks exact. Independent neighbours yield at crossings.
    const moveA=!a.button.disabled&&!a.shared,moveB=!b.button.disabled&&!b.shared;
    if(!moveA&&!moveB)continue;
    const push=(gap-distance)/(moveA&&moveB?2:1);
    const px=distance?push*x/distance:push,py=distance?push*y/distance:0;
    if(moveA){a.x+=px;a.y+=py}
    if(moveB){b.x-=px;b.y-=py}
   }
  }
  for(const {button,swarm,x,y} of flights){
   const dx=Math.max(-halfWidth,Math.min(halfWidth,x)),dy=Math.max(-halfHeight,Math.min(halfHeight,y));
   button.style.transform='translate('+dx+'px,'+dy+'px)';
   button.style.setProperty('--offset',Math.max(-limit,Math.min(limit,dx))-dx+'px');
   if(button.dataset.top!==String(dy<0))button.dataset.top=String(dy<0);
   swarm.draw(dt,compact);
  }
 }
}
