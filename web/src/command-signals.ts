// Live, observational effects only. Reconnecting starts at the server's current tail.
type Process={host:string;instance:string};
type Signal=Process & {sender:Process;seq:number;message:string;phase:'send'|'received'|'reply'|'failed'};
type Point={x:number;y:number;z:number};
type Pulse={flight:string;message:string;phase:Signal['phase'];age:number;failed:boolean;node:SVGGElement};
const svg=<K extends keyof SVGElementTagNameMap>(tag:K)=>document.createElementNS('http://www.w3.org/2000/svg',tag);
const match=(a:Process,b:Process)=>a.host===b.host&&a.instance===b.instance;
const duration=1.35;
export class CommandSignals{
 readonly layer=svg('svg');
 private stream?:EventSource;
 private owner?:Process;
 private pulses:Pulse[]=[];
 constructor(private resolve:(target:Process)=>string|undefined){
  this.layer.classList.add('cmd-signals');
  this.layer.setAttribute('aria-hidden','true');
 }
 sync(owner?:Process){
  if(owner&&this.owner&&match(this.owner,owner))return;
  this.stream?.close();this.stream=undefined;
  this.owner=owner;this.pulses=[];this.layer.replaceChildren();
  if(!owner)return;
  const stream=this.stream=new EventSource('/api/v1/command/events');
  let last=0;
  stream.onmessage=e=>{
   if(stream!==this.stream)return;
   const batch:Signal[]=JSON.parse(e.data);
   for(const event of batch){
    if(event.seq<=last)continue;
    last=event.seq;
    // A directly addressed worker report arrives on its own receipt.
    if(match(owner,event)&&event.phase==='received'){
     const from=this.resolve(event.sender);
     if(from)this.add(from,{...event,phase:'reply'});
     continue;
    }
    if(!match(owner,event.sender))continue;
    const flight=this.resolve(event);
    if(flight)this.add(flight,event);
   }
  };
 }
 private add(flight:string,event:Signal){
  const {phase,message}=event;
  const send=this.pulses.find(p=>p.flight===flight&&p.message===message&&p.phase==='send');
  if(phase==='failed'&&send){
   send.failed=true;send.node.dataset.failed='true';return;
  }
  if(this.pulses.length>=32)this.pulses.shift()?.node.remove();
  const node=svg('g'),arc=svg('path'),trail=svg('path'),star=svg('circle');
  node.dataset.phase=phase;
  node.style.color=phase==='reply'?'#ff913a':'#42c6ff';
  for(const path of [arc,trail]){
   path.setAttribute('pathLength','1');path.setAttribute('stroke','currentColor');
   path.setAttribute('stroke-linecap','round');
  }
  arc.setAttribute('opacity','.37');trail.setAttribute('stroke-width','3.5');
  trail.setAttribute('stroke-dasharray','.1 2');
  star.setAttribute('r','5');star.setAttribute('fill','white');
  node.append(arc,trail,star);
  const delay=send?Math.max(0,duration-send.age):0;
  this.pulses.push({node,flight,message,phase,failed:phase==='failed',age:-delay-(phase==='reply'&&delay ? .45 : 0)});
 }
 draw(dt:number,positions:Map<string,Point>){
  let look:Point|undefined,flash=0;
  this.pulses=this.pulses.filter(p=>{
   const target=positions.get(p.flight);
   p.age+=Math.min(dt,.1);
   const receipt=p.phase==='received',reply=p.phase==='reply';
   const end=receipt ? .85 : duration+(reply ? .65 : 0);
   if(!target||p.age>=end){p.node.remove();return false}
   if(p.age<0)return true;
   const {node,age}=p,{x,y,z}=target;
   if(!node.isConnected)this.layer.append(node);
   const [arc,trail,star]=Array.from(node.children);
   if(receipt){
    arc.removeAttribute('d');trail.removeAttribute('d');
    star.setAttribute('cx',String(x));star.setAttribute('cy',String(y));
    star.setAttribute('r',String(14+age*39));star.setAttribute('fill','currentColor');
    star.setAttribute('stroke','white');star.setAttribute('fill-opacity','.45');
    node.style.opacity=String(1-age/end);
    return true;
   }
   if(reply&&age>=duration){
    flash=Math.max(flash,1-(age-duration)/.65);
    node.style.opacity='0';return true;
   }
   look=target;
   const t=age/duration,u=t*t*(3-2*t)*(p.failed ? .72 : 1),v=reply?1-u:u;
   const bend=.38+z*.1;
   const d='M0 0 Q'+(x/2-y*bend)+' '+(y/2+x*bend)+' '+x+' '+y;
   arc.setAttribute('d',d);trail.setAttribute('d',d);
   trail.setAttribute('stroke-dashoffset',String((reply?0:.1)-v));
   star.setAttribute('cx',String(x*v-2*y*bend*v*(1-v)));
   star.setAttribute('cy',String(y*v+2*x*bend*v*(1-v)));
   node.style.opacity=String(Math.min(1,t*10,(1-t)*(p.failed?1.25:7)));
   return true;
  });
  return {look,flash};
 }
}
