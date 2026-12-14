import {Swarm} from './butterfly';
import {Gordon,type Mode} from './gordon';

const states:[Mode,string,string,string][]=[
 ['idle','Idle','Watching the active agents.','M2 10Q10 0 18 10Q10 20 2 10ZM13 10A3 3 0 1 1 7 10A3 3 0 1 1 13 10'],
 ['thinking','Thinking','The pupil tightens and the currents accelerate around the eye.','M2 11H6L9 3L12 17L15 9H18'],
 ['reply','Reply','A reply from @ draws the coordinator’s gaze.','M8 4L2 9L8 14M2 9H11Q17 9 18 16'],
 ['waiting','Needs you','@ is waiting for your decision.','M10 3L19 18H1ZM10 8V12M10 15V15.1'],
 ['send','Send','A signal travels out to @.','M2 9L18 2L12 18L9 11ZM9 11L18 2'],
 ['offline','Offline','The eye closes and the currents fade.','M10 2V9M5 5A7.4 7.4 0 1 0 15 5']
];
const agents=['Atlas','Lyra','Beacon','Nova','Vega'];
const canvas=document.querySelector('canvas')!,stage=document.querySelector<HTMLElement>('#stage')!;
const scene=new Gordon(canvas.getContext('2d')!);
const tip=document.getElementById('tip')!,pause=document.getElementById('pause')!,scale=document.getElementById('scale')!;
const reduce=matchMedia('(prefers-reduced-motion: reduce)');
let size=0;
let paused=reduce.matches,active=0,target=0,hover=-1,frame=0,last=0;
const make=(parent:string)=>{
 const b=document.createElement('button');
 document.querySelector(parent)!.append(b);
 return b;
};
const controls=states.map(([,label,,d],index)=>{
 const b=make('nav');
 b.innerHTML='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="'+d+'"/></svg>';
 b.append(label);b.onclick=()=>select(index);return b;
});
const butterflies=agents.map((name,i)=>{
 const b=make('#agents');
 b.setAttribute('aria-label','Simulate reply from '+name);
 b.onpointerenter=b.onfocus=()=>{hover=i;showTip()};
 b.onpointerleave=b.onblur=()=>{hover=-1;tip.hidden=true};
 b.onclick=()=>select(2,i);
 return {b,swarm:new Swarm(b,i%2===1,i/agents.length)};
});
function showTip(){
 if(hover<0)return;
 tip.hidden=false;
 tip.textContent=agents[hover]+' · '+(hover===target&&active===3?'Needs you':active===1?'Working':active===5?'Offline':'Idle');
 positionTip();
}
const positions=agents.map(()=>({x:0,y:0}));
function positionTip(){
 const point=positions[hover];
 if(!point)return;
 const x=Math.max(92-size/2,Math.min(size/2-92,point.x));
 tip.style.left='calc(50% + '+x+'px)';
 tip.style.top='max(28px, calc(50% + '+(point.y-22)+'px))';
}
function select(index:number,agent=target){
 active=index;target=agent;
 const [mode,title,caption]=states[index];
 controls.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===index)));
 document.querySelector('h2')!.textContent=title;
 document.querySelector('#caption')!.textContent=caption.replace('@',agents[agent]);
 butterflies.forEach(({swarm,b},i)=>{
  const state=mode==='thinking'?'working':mode==='waiting'&&target===i?'waiting':mode==='offline'?'offline':'idle';
  swarm.update(state,i/agents.length);
  b.style.opacity=state==='offline'?'.48':'1';
 });
 scene.set(mode,target);draw(0,paused);showTip();
}

function draw(dt:number,still=false){
 const points=scene.draw(dt,still,true);

 butterflies.forEach(({b,swarm},i)=>{
  swarm.draw(dt,size<540,points[i].z);
  const pos=positions[i];
  if(active!==5||dt===0){pos.x=points[i].x*size/600;pos.y=points[i].y*size/600;}
  b.style.transform='translate('+pos.x+'px,'+pos.y+'px)';
 });
 positionTip();
}
function animate(now:number){
 if(!last||now-last>=1000/32){
  draw(last?(now-last)/1000:0);last=now;
 }
 frame=requestAnimationFrame(animate);
}
function play(){
 cancelAnimationFrame(frame);last=0;
 pause.textContent=paused?'Play':'Pause';
 if(!paused&&!document.hidden)frame=requestAnimationFrame(animate);
}
function resize(){
 size=canvas.clientWidth;
 const width=Math.min(1600,Math.round(size*devicePixelRatio));
 if(canvas.width!==width)canvas.width=canvas.height=width;
 draw(0);
}
pause.onclick=()=>{paused=!paused;play()};
scale.onclick=()=>{
 const small=stage.classList.toggle('compact');
 scale.setAttribute('aria-pressed',String(small));scale.textContent=small?'Full size':'Sidebar size';resize();
};
document.addEventListener('visibilitychange',play);
reduce.onchange=()=>{paused=reduce.matches;play()};
document.onkeydown=e=>{
 if(e.altKey||e.metaKey||e.ctrlKey||e.repeat)return;
 if(/^[1-6]$/.test(e.key))select(Number(e.key)-1);
 if(e.code==='Space'&&!(e.target instanceof HTMLButtonElement)){e.preventDefault();pause.click()}
};
new ResizeObserver(resize).observe(canvas);
select(0);resize();play();
