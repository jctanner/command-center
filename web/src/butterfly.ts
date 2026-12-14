// Both views use the same faceted wings. All paths are static, with no agent data in markup.
function butterfly(orange:boolean,seed:number){
 const member=document.createElement('span');
 member.style.cssText='position:absolute;top:50%;left:50%;translate:-50% -50%;line-height:0';
 const wing=`
  <path d="M0 2 -9 -14 -24 -20 -22 -8 -16 0 -7 4 -1 4Z" fill="currentColor" fill-opacity=".57"/>
  <path d="M-1 3 -10 1 -17 8 -15 16 -10 20 -4 14Z" fill="currentColor" fill-opacity=".7"/>
  <path d="M-23 -19 -13 -7 -22 -8ZM-13 -7 -9 -14 -1 2ZM-10 2 -5 13 -16 8Z" fill="#fff" fill-opacity=".42" stroke="none"/>
  <path d="M-24 -20 -13 -7 -1 3 -16 0M-13 -7 -9 -14M-17 8 -6 6 -10 20M-6 6 -1 3" stroke="#fff" opacity=".72" fill="none" stroke-width=".65"/>
  <path d="M0 -5 Q-1 -11 -6 -12" fill="none"/>`;
 member.innerHTML=`<svg aria-hidden="true" viewBox="-28 -25 56 50" stroke="currentColor" stroke-width="1" stroke-linejoin="round" style="display:block;pointer-events:none;overflow:visible">
  <g>${wing}<g transform="scale(-1 1)">${wing}</g></g>
  <path d="M0 -8Q-3 -5 0 12Q3 -5 0 -8" fill="white" stroke="#fffe"/>
 </svg>`;
 const svg=member.querySelector('svg')!;
 const wings=svg.querySelector('g')!;
 svg.style.width='100%';
 svg.style.color=orange?'#ff9d43':'#49bcff';
 svg.style.filter='drop-shadow(0 0 5px currentColor)';
 const flutter=(time:number,active:boolean)=>{
  const phase=seed*6.28+time*(active?7:2.5)*(1+seed*.35);
  wings.setAttribute('transform','scale('+(0.79+.21*Math.cos(phase))+' 1)');
  svg.style.transform='rotate('+(Math.sin(time*.84+seed*9)*16)+'deg)';
 };
 return {member,flutter};
}

type SwarmState='idle'|'working'|'waiting'|'offline';

// One persistent control per process. Only add or remove the difference when usage changes.
export class Swarm {
 private members:ReturnType<typeof butterfly>[]=[];
 private core=document.createElement('span');
 private cluster=document.createElement('span');
 private state:SwarmState='idle';
 private time=0;
 constructor(private button:HTMLButtonElement,private orange:boolean,private seed:number){
  button.dataset.hue=orange?'orange':'blue';
  this.core.className='swarm-core';
  this.core.style.cssText='position:absolute;left:50%;top:50%;translate:-50% -50%;width:9px;height:9px;border-radius:50%;background:#fff4af;box-shadow:0 0 6px 3px #ffbf38,0 0 20px 7px #ff990078';
  // Keep the name and hit target at a readable size even on the far side.
  this.cluster.className='swarm-cluster';
  this.cluster.style.cssText='position:absolute;inset:0;pointer-events:none';
  this.cluster.append(this.core);
  button.append(this.cluster);
 }
 update(state:SwarmState,fill?:number){
  this.state=state;
  this.core.hidden=state!=='waiting';
  const base=1+Math.min(4,Math.floor((fill??0)*5));
  const count=base+(state==='working'?2:0);
  while(this.members.length>count)this.members.pop()!.member.remove();
  while(this.members.length<count){
   const i=this.members.length;
   const wing=butterfly(i%3===1?!this.orange:this.orange,(this.seed+i*.618)%1);
   this.members.push(wing);
   wing.member.style.pointerEvents='auto';
   this.cluster.append(wing.member);
  }
 }
 draw(dt:number,compact:boolean,z:number){
  const depth=Math.max(-1,Math.min(1,z));
  this.button.style.zIndex=String(1001+Math.round(depth*1000));
  this.button.style.setProperty('--label-opacity',String(1+Math.min(0,depth)*.38));
  this.cluster.style.transform='scale('+(1+.34*depth)+')';
  this.cluster.style.filter='brightness('+(1+.38*depth)+')';
  const working=this.state==='working',waiting=this.state==='waiting';
  if(this.state!=='offline')this.time+=Math.min(.065,dt);
  const t=this.time,n=this.members.length,scale=compact?.72:1;
  const spread=waiting?14:working?23+n:5+n*3;
  if(waiting)this.core.style.transform='scale('+(1+.25*Math.sin(t*4))+')';
  for(let i=0;i<n;i++){
   const {member,flutter}=this.members[i];
   const phase=(i*.618+this.seed)*Math.PI*2;
   const angle=this.seed*6.28+i*2*Math.PI/n+t*(working?1.32:.28)+.13*Math.sin(t*1.5+phase);
   const r=n===1&&!waiting?0:spread*(1+.12*Math.cos(t*(working?3:1)+phase));
   const x=r*Math.cos(angle),y=r*Math.sin(angle)*.84;
   const size=waiting?16:n===1?29:i===0?23:18;
   member.style.width=size*scale+'px';
   member.style.transform='translate('+x*scale+'px,'+y*scale+'px)';
   flutter(t,working);
  }
 }
}
