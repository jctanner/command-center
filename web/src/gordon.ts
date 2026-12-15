// Coordinates are in a 600-unit square. The caller owns the clock and interaction.
export type Mode='idle'|'thinking'|'reply'|'waiting'|'send'|'offline';
export type Light={x:number;y:number;z:number;color:string};
const tau=Math.PI*2,{sin,cos,pow,abs}=Math;
const smooth=(x:number)=>{x=Math.max(0,Math.min(1,x));return x*x*(3-2*x)};
const colors=['#49bcff','#ff9d43','#49bcff','#ff9d43','#49bcff'];
type Point=[number,number];
type Paint=string|CanvasGradient;

export type Orbit={width:number;height:number;yaw:number;pitch:number;depth:number;velocity:number};
// Sample once per process. Give the second arrival the opposite direction.
export function newOrbit(pair?:Orbit):Orbit{
 const direction=pair?-Math.sign(pair.velocity):Math.random()<.5?-1:1;
 return {
  width:Math.random(),height:Math.random(),
  yaw:(Math.random()-.5)*1.08,
  pitch:(Math.random()<.5?-1:1)*(.48+Math.random()*.37),
  depth:(Math.random()-.5)*.36,
  velocity:direction*(.03+Math.random()*.055)
 };
}

// Rotate the orbital plane around Y and X, then fit its orthographic
// projection to the viewport. Positive Z faces the viewer. The slow bank
// belongs to the plane, so every member of a shared track turns together.
export function projectOrbit(path:Orbit,phase:number,time:number,rx:number,ry:number){
 const yaw=path.yaw+.085*sin(time*.096+path.height*tau);
 const pitch=path.pitch+.075*cos(time*.079+path.width*tau);
 const u=cos(phase),v=sin(phase),back=-u*sin(yaw);
 return {
  x:rx*u*cos(yaw),
  y:ry*(v*cos(pitch)-back*sin(pitch)),
  z:path.depth+v*sin(pitch)+back*cos(pitch)
 };
}

export class Gordon{
 private phase=0;
 private orbit=0;
 private paths:Orbit[]=[];
 private spin=0;
 private clock=0;
 private start=0;
 private blink=3.6;
 private openness=1;
 private energy=0;
 private speed=1;
 private gaze:Point=[0,0];
 private mode:Mode='idle';
 private target=0;
 private sparks=Array.from({length:145},(_,i)=>({
  r:Math.sqrt((i*.75487766)%1),a:i*2.39996,size:.35+1.2*pow(sin(i*171),6)
 }));
 constructor(private g:CanvasRenderingContext2D){}
 set(mode:Mode,index:number){
  this.mode=mode;this.target=index;this.start=this.clock;
 }
 private line(points:Point[],color:Paint,width=1,alpha=1,fill=false){
  const g=this.g;g.globalAlpha=alpha;
  g.beginPath();g.moveTo(...points[0]);
  for(let j=1;j<points.length;j++)g.lineTo(...points[j]);
  if(fill){g.closePath();g.fillStyle=color;g.fill()}
  else{g.lineWidth=width;g.strokeStyle=color;g.stroke()}
 }
 private circle(x:number,y:number,r:number,color:Paint,alpha=1,width=0){
  const g=this.g;g.globalAlpha=alpha;g.beginPath();g.arc(x,y,r,0,tau);
  if(width){g.lineWidth=width;g.strokeStyle=color;g.stroke()}
  else{g.fillStyle=color;g.fill()}
 }
 private halo(x:number,y:number,r:number,c:string,a:number){
  const glow=this.g.createRadialGradient(x,y,0,x,y,r);
  glow.addColorStop(0,c);glow.addColorStop(.26,c+'70');glow.addColorStop(1,c+'00');
  this.circle(x,y,r,glow,a);
 }
 private star(x:number,y:number,r:number,c:string,a=1){
  this.halo(x,y,r*3,c,a*.65);
  const pts:Point[]=[];
  for(let i=0;i<8;i++){
   const d=r*(i%2?.22:1);
   pts.push([x+cos(i*tau/8)*d*.82,y+sin(i*tau/8)*d]);
  }
  this.line(pts,c,0,a,true);this.circle(x,y,r*.19,'#ffffff',a);
 }
 // A twisting strip of triangular facets wraps each side of the eye.
 private current(side:number){
  const g=this.g,t=this.phase,blue=side===1;
  const c=blue?'#398cff':'#ff7426',edge=blue?'#88eaff':'#ffc267';
  g.save();g.scale(side,side);
  const rails:Point[][]=[[],[],[],[],[]];
  for(let i=0;i<=40;i++){
   const u=i/40,angle=1.82+u*3.93+this.spin;
   const swell=pow(Math.max(0,sin(u*Math.PI)),.85);
   const radius=79+u*127+5*sin(t*1.3+u*6);
   for(let j=0;j<rails.length;j++){
    const roll=t*.78+u*8+j*tau/5;
    const depth=cos(roll);
    // Bow the inner turns around the corners of the stationary eyelids.
    const base=radius+swell*(24*sin(roll)+7*depth);
    const r=base+52*pow(cos(angle),4)*smooth((190-base)/120);
    rails[j].push([r*cos(angle)+9*swell*depth,r*sin(angle)*.94+6*swell*depth]);
   }
  }
  for(let j=0;j<5;j++){
   const a=rails[j],b=rails[(j+1)%5];
   for(let i=1;i<a.length;i++){
    const u=i/40,shine=(1+cos(u*9-t*1.9+j*1.2))*.5;
    const intensity=sin(u*Math.PI)*(.25+.75*shine)*(1+this.energy*.95);
    this.line([a[i-1],b[i],a[i]],j%2?edge:c,0,.035+.19*intensity,true);
    this.line([a[i-1],b[i],a[i]],edge,.72,.08+.38*intensity);
   }
   this.line(a,c,4+4*this.energy,.09+.09*this.energy);this.line(a,j%2?c:edge,1.15+.42*this.energy,.64+.21*this.energy);
  }
  for(let j=0;j<5;j++){
   const rail=rails[j],k=((t*.14+j*.379+(blue?0:.35))%1)*39;
   const n=Math.floor(k),f=k-n;
   const x=rail[n][0]*(1-f)+rail[n+1][0]*f,y=rail[n][1]*(1-f)+rail[n+1][1]*f;
   this.halo(x,y,19+12*this.energy,edge,.55+.26*this.energy);this.circle(x,y,1.6,edge,.94);
  }
  for(let j=0;j<3;j++){
   const a=this.spin+2.55+j*.93+.25*sin(t+j);
   g.beginPath();g.arc(0,0,174+j*10,a,a+.66);
   g.globalAlpha=.46;g.lineWidth=.95;g.strokeStyle=edge;g.stroke();
   this.circle(cos(a)* (174+j*10),sin(a)*(174+j*10),2,edge);
  }
  g.restore();
 }
 private eye(open:number,focus:number){
  const g=this.g,t=this.phase;
  const rim=g.createLinearGradient(-112,0,112,0);
  rim.addColorStop(0,'#4ebeff');rim.addColorStop(.46,'#ebfbff');rim.addColorStop(.72,'#ffecd2');rim.addColorStop(1,'#ff9956');
  const lid=(s:number):Point[]=>Array.from({length:25},(_,i)=>{
   const u=i/12-1;
   return [113*u,(1-u*u)*(7*(1-open)+s*60*open*(1-.25*u*u))];
  });
  const top=lid(-1),bottom=lid(1);
  g.save();g.globalCompositeOperation='source-over';
  this.line([...top,...bottom.slice().reverse()],'#050e20',0,1,true);g.clip();
  g.globalCompositeOperation='lighter';
  const [x,y]=this.gaze;
  g.translate(x,y);
  this.halo(0,0,97,'#186aeb',.62);
  const r=52+2*sin(t*1.2),p=25-12*focus+sin(t*1.4)*1.8;
  this.circle(0,0,r,'#64ccff',.8,1.1);
  this.circle(0,0,r-5,'#89ddff',.56,.7);
  for(let i=0;i<48;i++){
   const a=i*tau/48+t*.095,b=a+tau/48;
   const cold=sin(a-.6)<.3;
   const col=cold?'#58c6ff':'#ff993f';
   const dot=(v:number,d:number):Point=>[cos(v)*d,sin(v)*d];
   const q=35+5*sin(a*9+t*2);
   this.line([dot(a,r-2),dot(b,r-2),dot(a-.19,p)],col,0,.13+.17*focus+.22*pow(cos(i*17+t),2),true);
   this.line([dot(a,p),dot(a+.1,q),dot(b,r-3)],col,.85,.62);
   this.line([dot(a,q),dot(b,q+1)],'#b1dfff',1,.52);
  }
  g.globalCompositeOperation='source-over';this.circle(0,0,p,'#040b1b');
  g.globalCompositeOperation='lighter';
  this.circle(0,0,p,rim,.85,1.4);this.halo(0,0,p,'#4530bd',.45);
  for(let i=0;i<48;i++){
   const q=this.sparks[i],a=q.a+t*.42;
   this.circle(cos(a)*p*q.r,sin(a)*p*q.r,.66,'#adebff',.45);
  }
  this.star(0,0,11+focus*1.5,'#96ecff');
  this.circle(-13,-17,5,'#f4fcff',.92);this.circle(-21,-10,1.9,'#ffffff');
  g.restore();
  for(const edge of [top,bottom]){
   this.line(edge,rim,11,.06);this.line(edge,rim,5,.18);this.line(edge,rim,2.25,.96);
  }
  for(const s of [-1,1])this.star(s*113,0,4,s<0?'#67cdff':'#ffae4c');
 }
 draw(delta:number,still=false,preview=false,signal?:{look?:{x:number;y:number};flash:number}):Light[]{
  const g=this.g,mode=this.mode,off=mode==='offline',waiting=mode==='waiting';
  const dt=Math.min(.065,delta),ease=still?1:1-Math.exp(-dt*6);
  this.clock+=dt;
  const age=this.clock-this.start;
  this.speed+=((off?.09:mode==='thinking'?3.25:1)-this.speed)*ease;
  this.energy+=((mode==='thinking'?1:0)-this.energy)*ease;
  this.openness+=((off?0:1)-this.openness)*ease;
  this.phase+=dt*this.speed;
  // Integrate angular velocity to avoid snapping back when work finishes.
  this.spin=(this.spin+dt*tau*(1/32+this.energy*(1/6-1/32))*this.openness)%tau;
  if(preview&&!waiting&&!off)this.orbit+=dt;
  const t=this.phase;
  // The standalone demo has sample targets. Command positions its own live agents.
  const lights=preview?colors.map((color,i)=>{
   const path=this.paths[i]??=newOrbit(i===1?this.paths[0]:undefined);
   const a=-.75+i*tau/colors.length+this.orbit*path.velocity;
   const rx=219+path.width*44,ry=216+path.height*42;
   return {...projectOrbit(path,a,this.orbit,rx,ry),color,a,rx,ry,path};
  }):[];
  const target=lights[this.target],tracking=preview&&(mode==='reply'||mode==='send');
  const glance=Math.floor(this.clock/3.2);
  const look=signal?.look,scale=look?Math.max(1,Math.hypot(look.x,look.y)):1;
  const dx=look?look.x*30/scale:tracking?target.x*.135:mode==='idle'?12*sin(glance*7+1):0;
  const dy=look?look.y*16/scale:tracking?target.y*.072:mode==='idle'?5*cos(glance*15+1):0;
  this.gaze[0]+=(dx-this.gaze[0])*ease;this.gaze[1]+=(dy-this.gaze[1])*ease;
  if(this.clock>this.blink+.23)this.blink=this.clock+3+Math.random()*5;
  const blink=still?0:Math.exp(-pow((this.clock-this.blink)/.076,2));
  const open=this.openness*(1-blink);
  g.save();g.clearRect(0,0,g.canvas.width,g.canvas.height);
  g.scale(g.canvas.width/600,g.canvas.height/600);g.translate(300,300);
  g.lineJoin='round';g.lineCap='round';g.globalCompositeOperation='lighter';
  const hx=86*cos(this.spin+3.85),hy=86*sin(this.spin+3.85);
  this.halo(hx,hy,196,'#115bc9',.32+.25*this.energy);
  this.halo(-hx,-hy,185,'#df511e',.17+.2*this.energy);
  for(const q of this.sparks){
   const a=q.a+t*.04*(1.4-q.r),r=q.r*267;
   this.circle(cos(a)*r,sin(a)*r,q.size,q.a%3>1?'#8ccfff':'#ffae77',(.4+.32*sin(t+q.a))*(1-q.r*.7));
  }
  for(let i=0;i<96;i++){
   const a=i*tau/96;
   this.line([[cos(a)*265,sin(a)*265],[cos(a)*(i%8?268:274),sin(a)*(i%8?268:274)]],'#97d1ff',1,i%8?.2:.56);
  }
  this.current(1);this.current(-1);
  if(waiting)this.halo(0,0,148,'#ff8c23',.26+.13*cos(t*3));
  // Short counter-rotating streaks keep the working state readable at 300 px.
  if(this.energy>.01){
   for(let i=0;i<32;i++){
    const q=this.sparks[i],a=q.a-this.spin*(.65+q.r*.5);
    const r=124+q.r*92,length=.03+.14*q.r;
    g.beginPath();g.arc(0,0,r,a,a+length);
    g.strokeStyle=i%2?'#89dfff':'#ffb266';g.lineWidth=1.4;
    g.globalAlpha=this.energy*.54;g.stroke();
    this.circle(r*cos(a),r*sin(a),1.75,'#ddfaff',this.energy*.88);
   }
  }
  const flash=signal?.flash??0;
  this.eye(open,Math.min(1.55,this.energy+flash));
  if(flash)this.halo(...this.gaze,84,'#ffab54',flash*.89);
  lights.forEach(({x,y,color,a,rx,ry,path},i)=>{
   const selected=i===this.target&&mode!=='idle'&&mode!=='thinking';
   let prev={x,y};
   for(let k=0;k<20;k++){
    const step=Math.sign(path.velocity)*.018;
    const point=projectOrbit(path,a-(k+1)*step,this.orbit,rx,ry);
    g.beginPath();g.moveTo(prev.x,prev.y);g.lineTo(point.x,point.y);
    prev=point;
    g.globalAlpha=.44*(1-k/20);g.strokeStyle=color;g.lineWidth=1.5;g.stroke();
   }

   if(selected){
    const wave=still?.35:(age*.78)%1;
    this.circle(x,y,19+wave*14,color,.86*(1-wave),1.5);
    if(tracking){
     const u=still?.54:smooth((age%2.6)/1.55),f=mode==='reply'?1-u:u;
     const point=(v:number):Point=>[x*v+sin(v*Math.PI)*y*.16,y*v-sin(v*Math.PI)*x*.16];
     this.line(Array.from({length:32},(_,j)=>point(j/31)),color,.95,.35);
     this.star(...point(f),10,color,sin(u*Math.PI));
    }
   }
  });
  if(this.openness<1){
   g.globalCompositeOperation='destination-in';
   g.globalAlpha=.29+.71*this.openness;g.fillStyle='#fff';g.fillRect(-300,-300,600,600);
  }
  g.restore();
  return lights;
 }
}
