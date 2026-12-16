import './telemetry.css';

type Sample={minutes:number;hosts:number;missing_hosts:number;live:number;working:number;active:number[];tokens:number[];measured:number;measured_working?:number[];quota:(number|null)[];resets:number[][]};
type Bucket={at:number;counts:number[]|null;created:number;closed:number;reopened:number;removed:number;moves:number[][];usage:Sample|null};
type Report={at:number;start:number;range:string;states:string[];models:string[];buckets:Bucket[];snapshots:[number,number[]][];health:{median:number|null;completed:number;returns:number;reviews:number;blocked:number;intervals:number}};
const zone='America/New_York';
const date=(t:number,hour=false)=>new Date(t*1000).toLocaleString('en-US',{timeZone:zone,month:'short',day:'numeric',...(hour?{hour:'numeric',minute:'2-digit',timeZoneName:'short'}:{year:'numeric'})});
const total=(a:number[])=>a.reduce((n,v)=>n+v,0);
const open=(a:number[])=>total(a.slice(0,5));
const fmt=(n:number)=>n.toLocaleString('en-US',{notation:'compact',maximumFractionDigits:2});
const hours=(m:number)=>m<60?m+' min':+(m/60).toFixed(1)+' h';
const colors=['#ffab69','#61b4ff','#b599f8','#ed8f99','#e9c46a','#43cebe','#97c973','#99a5b6'];
const statuses=['Backlog','Ready','In progress','Review','Blocked','Done'];
const limits=['Claude wk','Codex wk','Claude 5h','Codex 5h'];
const mint='#53d4ae',gold='#efbb57',slate='#92acc7';
function el<K extends keyof HTMLElementTagNameMap>(name:K,text='',cls=''){
 const n=document.createElement(name);n.textContent=text;n.className=cls;return n;
}
function button(label:string,fn:()=>void){const b=el('button',label);b.type='button';b.onclick=fn;return b}
function row(title:string,value:string){
 const r=el('div','','pulse-row');r.append(el('span',title),el('b',value));return r;
}
const kinds=['agents','hours','tokens','limits','flow','states'] as const;
type Kind=typeof kinds[number];
type Series={title:string;keys:string[];palette:string[];data:(number[]|null)[]};
function series(r:Report,k:Kind):Series{
 const b=r.buckets,s=b.map(x=>x.usage?.minutes?x.usage:null);
 switch(k){
 case 'agents':return {title:'Concurrent agents',keys:['Peak live','Peak working'],palette:[slate,mint],data:s.map(u=>u?[u.live,u.working]:null)};
 case 'hours':return {title:'Working agent-hours',keys:r.models,palette:colors,data:s.map(u=>u?u.active.map(m=>m/60):null)};
 case 'tokens':return {title:'Measured tokens',keys:r.models,palette:colors,data:s.map(u=>u?.measured?u.tokens:null)};
 case 'limits':return {title:'Lowest allowance left',keys:limits,palette:[colors[0],colors[1],colors[4],mint],data:s.map(u=>u?.quota.some(v=>v!=null)?u.quota.map(v=>v??NaN):null)};
 case 'flow':return {title:'Ticket flow',keys:['Created','Closed','Open · right axis','Open (backup) · right axis'],palette:[slate,mint,gold,'#cc96f4'],data:b.map(x=>x.counts?[x.created,x.closed,open(x.counts)]:null)};
 case 'states':return {title:'Cumulative flow',keys:statuses,palette:['#70849c','#6ec6ce','#549cf3','#b998f3','#eb7878','#35ae91'],data:b.map(x=>x.counts)};
 }
}
function bucket(r:Report,t:number){
 let i=r.buckets.length-1;
 while(i>0&&r.buckets[i].at>t)i--;
 return i;
}
const dayView=(r:Report)=>!['1h','24h','7d'].includes(r.range);
function tick(r:Report,t:number){
 return new Date(t*1000).toLocaleString('en-US',{timeZone:zone,...(dayView(r)||r.range==='7d'?{month:'short',day:'numeric'}:{hour:'numeric',minute:'2-digit'})});
}
function tokenCoverage(r:Report,buckets:Bucket[]){
 const missing=r.models.filter((_,i)=>buckets.some(({usage:u})=>u&&u.active[i]>(u.measured_working?.[i]??0)));
 if(!missing.length)return null;
 return el('small','Incomplete token coverage for '+missing.join(', ')+'. Some working minutes lack comparable counters. ACP context usage alone cannot measure tokens spent.');
}
function chart(r:Report,k:Kind,compact:boolean,select:(i:number)=>void){
 const {keys,title,palette,data}=series(r,k);
 const box=el('section','','pulse-plot'),head=el('div','','pulse-row'),legend=el('div','','pulse-legend'),canvas=el('canvas');
 const flow=k==='flow',stack=['states','tokens','hours'].includes(k);
 keys.forEach((label,i)=>{
  if((k==='hours'||k==='tokens')&&!data.some(a=>a?.[i]))return;
  if(k==='limits'&&!data.some(a=>a&&Number.isFinite(a[i])))return;
  const item=el('span',label);item.style.setProperty('--series',palette[i]);legend.append(item);
 });
 head.append(el('strong',title));
 let showDone=false;
 if(k==='states'){
  const done=legend.lastElementChild as HTMLElement;
  done.hidden=true;
  const toggle=button('Show Done',()=>{
   showDone=!showDone;
   done.hidden=!showDone;
   toggle.textContent=showDone?'Hide Done':'Show Done';
   draw();
  });
  head.append(toggle);
 }
 if(compact){
 const m=data.filter(a=>a!==null);
 const value=k==='agents'?Math.max(...m.map(a=>a[0]))+' peak':k==='hours'?hours(Math.round(total(m.map(total))*60)):k==='tokens'?fmt(total(m.map(total))):'';
 if(m.length)head.append(el('b',value));
 }
 canvas.setAttribute('aria-label',title);canvas.setAttribute('role','img');
 box.append(head,legend,canvas);
 if(k==='tokens'){
  const note=tokenCoverage(r,r.buckets);
  if(note)box.append(note);
 }
 const n=data.length,L=42,R=33;
 const maxima=data.map(a=>a?(stack?total(a):Math.max(...(flow?a.slice(0,2):a))):0);
 const extent=Math.max(0,...maxima);
 const fullMax=k==='limits'?100:k==='hours'?Math.max(.1,extent):Math.max(2,Math.ceil(extent/2)*2);
 const activeMax=k==='states'?Math.max(2,Math.ceil(Math.max(...data.map(a=>a?open(a):0))/2)*2):0;
 const openMax=Math.ceil(Math.max(2,...data.map(a=>a?.[2]||0),...r.snapshots.map(x=>open(x[1])))/2)*2;
 const resets=new Set<number>();
 if(k==='tokens'||k==='limits'){
 for(const b of r.buckets)for(const list of b.usage?.resets.slice(0,2)||[])for(const t of list)if(t<=r.at&&t>=r.buckets[0].at)resets.add(bucket(r,t));
 if(resets.size)legend.append(el('small','┊ Weekly reset'));
 }
 function draw(){
  const max=k==='states'&&!showDone?activeMax:fullMax;
  const w=canvas.clientWidth,h=canvas.clientHeight;
  if(!w||!h)return;
  const dpr=Math.min(devicePixelRatio,2);
  canvas.width=w*dpr;canvas.height=h*dpr;
  const c=canvas.getContext('2d')!;c.scale(dpr,dpr);
  const theme=getComputedStyle(canvas), muted=theme.getPropertyValue('--cc-muted'), grid=theme.getPropertyValue('--cc-border');
  const step=(w-L-R)/n,H=h-37,x=(i:number)=>L+(i+.5)*step,y=(v:number,scale=max)=>H+10-H*v/scale;
  function line(x1:number,y1:number,x2:number,y2:number,color:string,width=1){
   c.beginPath();c.moveTo(x1,y1);c.lineTo(x2,y2);c.strokeStyle=color;c.lineWidth=width;c.stroke();
  }
  c.font='11px system-ui';c.fillStyle=muted;
  for(const p of [0,.5,1]){
   const yy=y(p,1);line(L,yy,w-R,yy,grid);
   c.textAlign='right';c.fillText(fmt(max*p)+(k==='limits'?'%':''),L-5,yy+4,L-6);
   if(flow){c.fillStyle=gold;c.textAlign='left';c.fillText(fmt(openMax*p),w-R+4,yy+4);c.fillStyle=muted}
  }
  const ticks=Math.min(n,Math.max(3,Math.floor(w/110)));
  for(let j=0;j<ticks;j++){
   const i=Math.round(j*(n-1)/(ticks-1));c.textAlign=j===0?'left':j===ticks-1?'right':'center';
   c.fillText(tick(r,r.buckets[i].at),j===0?L:j===ticks-1?w-R:x(i),h-4);
  }
  // Missing observations never touch the zero line.
  for(let i=0;i<n;i++){
   if(data[i])continue;
   const start=i;while(i+1<n&&!data[i+1])i++;
   c.save();c.beginPath();c.rect(L+start*step,10,step*(i-start+1),H);c.clip();c.globalAlpha=.38;
   for(let a=L+start*step-H;a<w-R&&a<L+(i+1)*step;a+=9)line(a,H+10,a+H,10,grid);
   c.restore();
  }
  data.forEach((a,i)=>{
   if(!a)return;
   let v=0;
   a.forEach((b,j)=>{
    if(!Number.isFinite(b)||(k==='states'&&!showDone&&j===5))return;
    const color=palette[j];
    c.fillStyle=color;
    if(stack){c.fillRect(L+step*(i+(k==='states'?0:.12)),y(v+b),step*(k==='states'?1:.76),H*b/max);v+=b;return}
    if(flow&&j<2){c.fillRect(L+step*(i+.12+.38*j),y(b),step*.36,H*b/max);return}
    const scale=flow?openMax:max,prev=data[i-1]?.[j];
    const reset=k==='limits'&&r.buckets[i-1]?.usage?.resets[j].some(t=>t<=r.buckets[i].at&&t>=r.buckets[i-1].at);
    if(prev!=null&&Number.isFinite(prev)&&!reset)line(x(i-1),y(prev,scale),x(i),y(b,scale),color,2);
    if(n<=60||!Number.isFinite(prev)){c.beginPath();c.arc(x(i),y(b,scale),2.6,0,Math.PI*2);c.fill()}
   });
  });
  if(flow)for(const [t,a] of r.snapshots){
   const i=bucket(r,t),next=r.buckets[i+1]?.at||r.at;
   c.fillStyle=palette[3];c.beginPath();c.arc(L+step*(i+(t-r.buckets[i].at)/Math.max(1,next-r.buckets[i].at)),y(open(a),openMax),3,0,Math.PI*2);c.fill()
  }
  c.setLineDash([3,4]);for(const i of resets)line(x(i),3,x(i),H+10,muted,1.5);
  if(!data.some(Boolean)){const msg=k==='tokens'?'Waiting for comparable counters':'No observations';c.fillStyle=muted;c.textAlign='center';c.fillText(msg,w/2,h/2)}
 }
 if(!compact){
  const cursor=el('i','','pulse-cursor');
  const wrap=el('div','','pulse-wrap');wrap.append(canvas,cursor);box.append(wrap);
  const pick=(e:PointerEvent|MouseEvent)=>select(Math.max(0,Math.min(n-1,Math.floor(n*(e.clientX-canvas.getBoundingClientRect().left-L)/(canvas.clientWidth-L-R)))));
  canvas.onpointermove=e=>{if(e.pointerType==='mouse')pick(e)};
  canvas.onclick=pick;
 }
 return {box,draw};
}
function health(r:Report){
 const h=r.health,p=el('section','','pulse-health');
 p.append(el('strong','Flow health · '+r.range),
 row('Median first start → Done',(h.median===null?'—':hours(Math.round(h.median/60)))+' · n='+h.completed),
 row('Review → In progress',h.returns+' · n='+h.reviews),
 row('Time blocked',hours(Math.round(h.blocked/60))+' · n='+h.intervals));
 if(!h.completed||!h.reviews||!h.intervals)p.append(el('small','Collecting since '+date(r.start,true)+' · Only completed intervals count.'));
 p.title='Completed intervals only. Samples count tickets, review exits and completed blocks respectively.';
 return p;
}
function summary(r:Report){
 const p=el('section','','pulse-summary'),b=r.buckets,last=open(b.at(-1)!.counts!);
 const week=b.at(-8)?.counts,diff=week?last-open(week):0;
 const delta=week&&r.range==='30d'?(diff===0?'Unchanged this week':(diff>0?'Up ':'Down ')+Math.abs(diff)+' this week'):'All unfinished';
 p.append(row(last+' open',delta),el('small',total(b.map(x=>x.created))+' created · '+total(b.map(x=>x.closed))+' closed · '+total(b.map(x=>x.reopened))+' reopened'));
 if(r.start>b[0].at)p.append(el('small','Moves recorded since '+date(r.start,true)));
 return p;
}
function inspect(r:Report,i:number){
 const b=r.buckets[i],u=b.usage,node=el('div','','pulse-details');
 node.append(el('strong',date(b.at,!dayView(r))));
 const end=r.buckets[i+1]?.at??r.at+1;
 if(u?.minutes){
  node.append(row('Peak live',String(u.live)),row('Peak working',String(u.working)),row('Working time',hours(total(u.active))),
  el('small',u.minutes+' observed min'+(u.missing_hosts?' · Partial host coverage':'')),
  el('strong','Model · working time / tokens'));
  r.models.forEach((name,j)=>{
   if(!u.active[j]&&!u.tokens[j])return;
   const item=row(name,hours(u.active[j])+' / '+(u.tokens[j]||u.measured_working?.[j]?fmt(u.tokens[j]):'—'));
   item.style.setProperty('--series',colors[j]);item.classList.add('pulse-model');node.append(item);
  });
  node.append(row('Measured tokens',u.measured?total(u.tokens).toLocaleString():'—'),
   el('small',u.measured+' comparable agent-minutes. Missing counters excluded.'));
  const note=tokenCoverage(r,[b]);
  if(note)node.append(note);
  node.append(el('strong','Lowest allowance left'));
  limits.forEach((l,j)=>{if(u.quota[j]!=null)node.append(row(l,Math.round(u.quota[j]!)+'%'))});
  if(u.quota.every(v=>v==null))node.append(el('small','No current provider readings'));
 }else node.append(el('small','No agent observations for this interval.'));
 const snapshots=r.snapshots.filter(([t])=>t>=b.at&&t<end);
 if(snapshots.length){
  const details=el('details');details.open=!b.counts;details.append(el('summary',snapshots.length+' checked backups'));node.append(details);
  for(const [t,a] of snapshots)details.append(row(date(t,true),open(a)+' open'));
  details.append(el('small','Isolated counts only. Moves between backups are unknown.'));
 }
 if(b.counts){
  node.append(el('strong','Queue activity'),row('Created','+'+b.created),row('Closed',String(b.closed)),row('Reopened','+'+b.reopened),row('Removed',String(b.removed)),row('Open',String(open(b.counts))),el('strong','End of interval'));
  b.counts.forEach((v,j)=>node.append(row(statuses[j],String(v))));
  node.append(el('strong','Transitions'));
  if(!total(b.moves.map(total)))node.append(el('small','No recorded moves'));
  b.moves.forEach((a,j)=>a.forEach((n,k)=>{if(n)node.append(row(statuses[j]+' → '+statuses[k],String(n)))}));
 }else if(!snapshots.length)node.append(el('small','Ticket counts unavailable.'));
 return node;
}
function view(root:HTMLElement,r:Report,compact:boolean){
 const charts=el('div','','pulse-charts'),detail=el('aside','','pulse-side');
 const slider=el('input');slider.type='range';slider.min='0';slider.max=String(r.buckets.length-1);slider.setAttribute('aria-label','Inspect interval');
 const label=el('b'),nav=el('div','','pulse-controls');
 let index=r.buckets.length-1;
 function select(i:number){
  index=i;slider.value=String(i);label.textContent=date(r.buckets[i].at,!dayView(r));
  const fraction=(i+.5)/r.buckets.length;
  charts.querySelectorAll<HTMLElement>('.pulse-cursor').forEach(n=>n.style.left='calc('+100*fraction+'% + '+(42-75*fraction)+'px)');
  detail.replaceChildren(inspect(r,i));
 }
 slider.oninput=()=>select(+slider.value);
 nav.append(button('‹',()=>select(Math.max(0,index-1))),slider,button('›',()=>select(Math.min(r.buckets.length-1,index+1))),label);
 const plots=(compact?(['flow','agents','hours','tokens','limits'] as Kind[]):kinds).map(k=>chart(r,k,compact,select));
 const coverage=el('small','New York · '+(dayView(r)?'daily':r.range==='1h'?'minute':'hourly')+' · ▧ Not observed'+(r.buckets.some(b=>b.usage?.missing_hosts)?' · Partial host coverage':''));
 coverage.title='All machines combined. Observations exclude unreachable machines. Token totals use measured deltas only.';
 charts.append(coverage,...plots.map(p=>p.box),health(r));
 if(compact)root.replaceChildren(summary(r),charts);
 else{
  const grid=el('div','','pulse-grid');grid.append(charts,detail);root.replaceChildren(summary(r),nav,grid);select(index);
 }
 const draw=()=>plots.forEach(p=>p.draw());
 const resize=new ResizeObserver(draw);resize.observe(charts);
 const theme=new MutationObserver(draw);theme.observe(document.documentElement,{attributes:true});
 return ()=>{resize.disconnect();theme.disconnect()};
}
export class Telemetry{
 toggle=button('Pulse',()=>this.show(this.panel.hidden));
 panel=el('aside','','pulse');
 private dialog=el('dialog','','timeline');
 private pulse=el('div');private full=el('div');
 private range='30d';
 private timer?:number;
 private clean=[()=>{},()=>{}];
 private request=[0,0];
 constructor(){
  this.panel.hidden=true;this.panel.setAttribute('aria-label','Pulse');
  const top=el('div','','pulse-head');
  const history=button('Full history ↗',()=>this.open());
  history.setAttribute('aria-haspopup','dialog');
  top.append(el('strong','Pulse'),el('small','30 days'),history,button('Close',()=>this.show(false)));
  this.panel.append(top,this.pulse);
  this.dialog.setAttribute('aria-label','Activity timeline');
  const header=el('div','','pulse-head');header.append(el('strong','Activity timeline'));
  const ranges=el('select');ranges.setAttribute('aria-label','Time range');
  for(const [value,label] of Object.entries({'1h':'1 hour · minutes','24h':'24 hours · hourly','7d':'7 days · hourly','30d':'30 days · daily','90d':'90 days · daily','180d':'180 days · daily','2y':'2 years · daily'})){
   ranges.add(new Option(label,value,false,value===this.range));
  }
  ranges.onchange=()=>{this.range=ranges.value;void this.load(false)};
  header.append(ranges,button('Refresh',()=>void this.load(false)),button('Close',()=>this.dialog.close()));
  this.dialog.append(header,this.full);document.body.append(this.dialog);
  this.dialog.onclose=()=>{this.request[1]++;this.clean[1]()};
  const clock=document.getElementById('header-clock')!;
  clock.tabIndex=0;clock.setAttribute('role','button');clock.setAttribute('aria-haspopup','dialog');
  clock.onclick=()=>this.open();clock.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();this.open()}};
 }
 private open(){this.dialog.showModal();void this.load(false)}
 show(visible:boolean){
  if(visible===!this.panel.hidden)return;
  this.panel.hidden=!visible;this.toggle.setAttribute('aria-pressed',String(visible));
  clearInterval(this.timer);
  if(visible){
   void this.load(true);
   this.timer=window.setInterval(()=>{if(!document.hidden)void this.load(true)},60000);
  }else{this.request[0]++;this.clean[0]()}
 }
 private async load(compact:boolean){
  const i=compact?0:1,id=++this.request[i],dest=compact?this.pulse:this.full;
  if(!compact||!dest.childElementCount)dest.textContent='Loading history…';
  try{
   const response=await fetch('/api/v1/command/telemetry?range='+(compact?'30d':this.range),{cache:'no-store',signal:AbortSignal.timeout(15000)});
   if(!response.ok)throw Error();
   const r:Report=await response.json();
   if(id!==this.request[i])return;
   this.clean[i]();this.clean[i]=view(dest,r,compact);
  }catch{if(id===this.request[i])dest.textContent='History unavailable. Refresh to try again.'}
 }
}
