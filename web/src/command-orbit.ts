import {Parallax} from './parallax';
import type {QueueTarget} from './queue';

type Agent={name:string;machine:string;waiting:boolean;color?:string;target:QueueTarget};
export class CommandOrbit {
 readonly element=document.createElement('div');
 private canvas=document.createElement('canvas');
 private label=document.createElement('span');
 private field=document.createElement('div');
 private scene=new Parallax(this.canvas.getContext('2d')!);
 private reduce=matchMedia('(prefers-reduced-motion: reduce)');
 private agents:Agent[]=[];
 private signature='';
 private buttons:HTMLButtonElement[]=[];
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
   this.width=width;
   this.size=Math.max(0,Math.min(width-12,height,740));
   const n=Math.round(this.size*Math.min(devicePixelRatio,2));
   if(n!==this.canvas.width)this.canvas.width=this.canvas.height=n;
   this.canvas.style.width=this.size+'px';
   this.sync();
  }).observe(this.field);
  this.reduce.onchange=()=>this.sync();
  document.addEventListener('visibilitychange',()=>this.sync());
 }
 update(state:string,all:Agent[],limited:boolean){
  const sorted=all.sort((a,b)=>Number(b.waiting)-Number(a.waiting)||a.name.localeCompare(b.name)||a.machine.localeCompare(b.machine));
  const waiting=all.filter(a=>a.waiting).length;
  const mode=state==='working'?'thinking':state==='approval'||state==='awaiting_trust'?'waiting':state==='offline'?'offline':'idle';
  this.label.textContent=[all.length-waiting+' working',waiting?waiting+(waiting===1?' needs input':' need input'):'',all.length>8?'8 shown':'',limited?'Partial inventory':''].filter(Boolean).join('   ·   ');
  const agents=sorted.slice(0,8);
  const signature=JSON.stringify([mode,agents]);
  if(signature===this.signature)return;
  this.signature=signature;this.agents=agents;this.scene.set(mode,0);
  this.buttons.forEach(b=>b.remove());
  this.buttons=agents.map(agent=>{
   const b=document.createElement('button');
   b.dataset.name=agent.name;
   b.className='cmd-star';
   b.title=[agent.name,agent.machine,agent.waiting?'Needs input':'Working'].join(' · ');
   b.setAttribute('aria-label',b.title);
   b.onclick=()=>this.open(agent.target);
   b.dataset.waiting=String(agent.waiting);
   this.field.append(b);return b;
  });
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
  const lights=this.scene.draw(dt,still,this.agents);
  const limit=Math.max(0,this.width/2-58);
  this.buttons.forEach((button,i)=>{
   const {x,y}=lights[i];
   const dx=x*this.size/600,dy=y*this.size/600;
   button.style.transform='translate('+dx+'px,'+dy+'px)';
   button.style.setProperty('--offset',Math.max(-limit,Math.min(limit,dx))-dx+'px');
   button.dataset.top=String(y<0);
  });
 }
}
