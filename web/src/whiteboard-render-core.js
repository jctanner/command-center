// Shared by the browser and Rust's bounded embedded JS renderer. No DOM or IO.
export function drawingEnds(item,items){
 const center=s=>({x:s.x+s.w/2,y:s.y+s.h/2});
 const boundary=(s,p)=>{const c=center(s),dx=p.x-c.x,dy=p.y-c.y,a=Math.max(1,s.w/2),b=Math.max(1,s.h/2);if(!dx&&!dy)return c;const k=s.kind==='ellipse'?1/Math.sqrt(dx*dx/(a*a)+dy*dy/(b*b)):s.kind==='diamond'?1/(Math.abs(dx)/a+Math.abs(dy)/b):Math.min(dx?a/Math.abs(dx):Infinity,dy?b/Math.abs(dy):Infinity);return{x:c.x+dx*k,y:c.y+dy*k};};
 const a=items.find(s=>s.id===item.from),b=items.find(s=>s.id===item.to),ca=a?center(a):{x:item.x,y:item.y},cb=b?center(b):{x:item.x+item.w,y:item.y+item.h};const ends=[a?(Object.hasOwn(portVectors,item.from_port)?portPoint(a,item.from_port):boundary(a,cb)):ca,b?(Object.hasOwn(portVectors,item.to_port)?portPoint(b,item.to_port):boundary(b,ca)):cb];
 if(!item.parallel||item.routing==='elbow'||item.from_port||item.to_port||!a||!b||a.id===b.id)return ends;
 const pair=items.filter(e=>e.kind==='arrow'&&((e.from===a.id&&e.to===b.id)||(e.from===b.id&&e.to===a.id)));
 if(pair.length<2)return ends;
 const opted=pair.filter(e=>e.parallel).sort((x,y)=>x.id<y.id?-1:x.id>y.id?1:0);
 const index=opted.findIndex(e=>e.id===item.id),mixed=opted.length!==pair.length;
 const lane=mixed?(index%2?1:-1)*(Math.floor(index/2)+1):index-(opted.length-1)/2;
 const maxLane=mixed?Math.ceil(opted.length/2):(opted.length-1)/2;
 const dx=cb.x-ca.x,dy=cb.y-ca.y,k=(a.id<b.id?1:-1)*lane*Math.min(26,96/maxLane)/(Math.hypot(dx,dy)||1);
 return ends.map(p=>({x:p.x-dy*k,y:p.y+dx*k}));
}
const portVectors={top:[0,-1],bottom:[0,1],left:[-1,0],right:[1,0]};
function portPoint(node,side){
 const [dx,dy]=portVectors[side];return{x:node.x+node.w*(1+dx)/2,y:node.y+node.h*(1+dy)/2};
}
export function drawingRoute(item,items){
 const ends=drawingEnds(item,items);
 if(item.routing!=='elbow')return ends;
 const from=items.find(s=>s.id===item.from),to=items.find(s=>s.id===item.to);
 const side=(node,p)=>{const dx=p.x-node.x-node.w/2,dy=p.y-node.y-node.h/2;return Math.abs(dx)>=Math.abs(dy)?(dx>=0?'right':'left'):(dy>=0?'bottom':'top');};
 const fa=from?((Object.hasOwn(portVectors,item.from_port)?item.from_port:side(from,ends[1]))):null, ta=to?((Object.hasOwn(portVectors,item.to_port)?item.to_port:side(to,ends[0]))):null;
 const a=fa?portPoint(from,fa):ends[0],b=ta?portPoint(to,ta):ends[1];
 const lead=(p,dir)=>dir?{x:p.x+portVectors[dir][0]*18,y:p.y+portVectors[dir][1]*18}:p;
 const A=lead(a,fa),B=lead(b,ta);
 const obstacles=items.filter(o=>!['arrow','freehand','text','group','frame'].includes(o.kind)).map(o=>({l:o.x-10,r:o.x+o.w+10,t:o.y-10,b:o.y+o.h+10}));
 const xs=[(A.x+B.x)/2],ys=[(A.y+B.y)/2];
 if(obstacles.length){
  xs.push(Math.min(...obstacles.map(o=>o.l)),Math.max(...obstacles.map(o=>o.r)));
  ys.push(Math.min(...obstacles.map(o=>o.t)),Math.max(...obstacles.map(o=>o.b)));
 }
 const near=[...obstacles].sort((o,p)=>Math.abs(o.l-xs[0])+Math.abs(o.t-ys[0])-Math.abs(p.l-xs[0])-Math.abs(p.t-ys[0]));
 for(const o of near.slice(0,16)){xs.push(o.l,o.r);ys.push(o.t,o.b);}
 let best=[],score=Infinity;
 const tryRoute=middle=>{
  const route=[a,A,...middle,B,b].filter((p,i,v)=>!i||p.x!==v[i-1].x||p.y!==v[i-1].y);
  let z=route.length*3;
  for(let i=1;i<route.length;i++){
   const p=route[i-1],q=route[i];z+=Math.abs(p.x-q.x)+Math.abs(p.y-q.y);
   if((i===1&&fa)||(i===route.length-1&&ta))continue;
   for(const o of obstacles)if(p.x===q.x?p.x>o.l&&p.x<o.r&&Math.max(p.y,q.y)>o.t&&Math.min(p.y,q.y)<o.b:p.y>o.t&&p.y<o.b&&Math.max(p.x,q.x)>o.l&&Math.min(p.x,q.x)<o.r)z+=1e7;
  }
  if(z<score){score=z;best=route;}
 };
 tryRoute([{x:A.x,y:B.y}]);tryRoute([{x:B.x,y:A.y}]);
 for(const x of xs)tryRoute([{x,y:A.y},{x,y:B.y}]);
 for(const y of ys)tryRoute([{x:A.x,y},{x:B.x,y}]);
 // Two-axis detours cover opposed ports and shapes behind the endpoints.
 for(const x of xs.slice(0,3))for(const y of ys.slice(0,3)){
  tryRoute([{x,y:A.y},{x,y},{x:B.x,y}]);
  tryRoute([{x:A.x,y},{x,y},{x,y:B.y}]);
 }
 return best.length>1?best:ends;
}
function routeMid(points){
 let length=0;for(let i=1;i<points.length;i++)length+=Math.hypot(points[i].x-points[i-1].x,points[i].y-points[i-1].y);
 for(let i=1,remaining=length/2;i<points.length;i++){
  const p=points[i-1],q=points[i],n=Math.hypot(p.x-q.x,p.y-q.y);
  if(n&&remaining<=n)return{x:p.x+(q.x-p.x)*remaining/n,y:p.y+(q.y-p.y)*remaining/n};
  remaining-=n;
 }
 return points[0];
}
// Only trusted palette hex values become paint. Unknown scene names or missing
// theme entries fall back to ink; never feed arbitrary CSS into the generator.
export function drawingColor(palette,name){
 const p=palette||{},hex=value=>typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value);
 const ink=hex(p.foreground)?p.foreground:p.mode==='light'?'#1f2937':'#d6dee8';
 const key=['ink','accent','blue','magenta','yellow','red','orange','green','teal','purple','gray'].includes(name)?(name==='ink'?'foreground':name):'foreground';
 return hex(p[key])?p[key]:ink;
}
export function drawingSoft(palette,name){
 const p=palette||{},hex=value=>typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value);
 const known=['ink','accent','blue','magenta','yellow','red','orange','green','teal','purple','gray'].includes(name);
 const value=p[(known?name:'ink')+'_soft'];
 return hex(value)?value:hex(p.ink_soft)?p.ink_soft:p.mode==='light'?'#e2e5e9':'#282f38';
}
export function drawingGeometry(generator,item,items,palette){
 palette=palette||{};const s=item,stroke=drawingColor(palette,s.color);
 const weight=s.line_weight==='thin'?.9:s.line_weight==='bold'?3.6:1.8,dash=s.line_style==='dashed'?'9 6':s.line_style==='dotted'?'1 5':undefined;
 const options={stroke,strokeWidth:weight,roughness:s.clean?0:1.05,seed:Math.max(1,s.seed),fillStyle:'solid',fill:s.fill==='soft'?drawingSoft(palette,s.color):s.fill==='none'?'none':s.kind==='sticky'?(palette.mode==='light'?'#fff0ad':'#403923'):'none'};
 const container=s.kind==='frame'||s.kind==='group';
 const route=s.kind==='arrow'?drawingRoute(s,items):null;
 let drawings=[];if(container)drawings=[generator.rectangle(s.x,s.y,s.w,s.h,{...options,roughness:0,strokeWidth:s.line_weight?weight:1.2})];
 if((s.kind==='rectangle'&&!(s.corner_radius>0))||s.kind==='sticky')drawings=[generator.rectangle(s.x,s.y,s.w,s.h,options)];
 if(s.kind==='ellipse')drawings=[generator.ellipse(s.x+s.w/2,s.y+s.h/2,s.w,s.h,options)];
 if(s.kind==='diamond')drawings=[generator.polygon([[s.x+s.w/2,s.y],[s.x+s.w,s.y+s.h/2],[s.x+s.w/2,s.y+s.h],[s.x,s.y+s.h/2]],options)];
 if(route){
  // RoughJS fills an open elbow as a polygon. Keep the route open and
  // render its optional tint as a wider, rounded underlay instead.
  options.fill='none';
  const[a,b]=route;drawings=[s.routing==='elbow'?generator.linearPath(route.map(p=>[p.x,p.y]),options):generator.line(a.x,a.y,b.x,b.y,options)];}
 const paths=drawings.flatMap(d=>generator.toPaths(d));
 if(route&&s.fill==='soft')paths.unshift({d:route.map(({x,y},i)=>(i?'L':'M')+x+' '+y).join(' '),fill:'none',stroke:drawingSoft(palette,s.color),strokeWidth:weight+9,round:true});
 if(s.kind==='rectangle'&&s.corner_radius>0){
  let state=s.seed||1;
  const jitter=()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return s.clean?0:(state/4294967296-.5)*1.6;};
  const {x,y,w,h}=s,r=Math.min(s.corner_radius,w/2,h/2);
  const at=(x,y)=>`${(x+jitter()).toFixed(3)} ${(y+jitter()).toFixed(3)}`;
  const d=`M${at(x+r,y)} L${at(x+w-r,y)} Q${at(x+w,y)} ${at(x+w,y+r)} L${at(x+w,y+h-r)} Q${at(x+w,y+h)} ${at(x+w-r,y+h)} L${at(x+r,y+h)} Q${at(x,y+h)} ${at(x,y+h-r)} L${at(x,y+r)} Q${at(x,y)} ${at(x+r,y)} Z`;
  paths.push({d,stroke,fill:options.fill,strokeWidth:weight});
 }
 const path=(d,fill='none')=>paths.push({d,fill,stroke,strokeWidth:weight});
 if(['cylinder','cloud','document','person'].includes(s.kind)){
  let state=s.seed||1;const jitter=()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return s.clean?0:(state/4294967296-.5)*1.4;};
  const p=(u,v)=>`${(s.x+s.w*u+jitter()).toFixed(2)} ${(s.y+s.h*v+jitter()).toFixed(2)}`;
  if(s.kind==='cylinder'){
   path(`M${p(0,.16)} C${p(0,-.05)} ${p(1,-.05)} ${p(1,.16)} L${p(1,.82)} C${p(1,1.06)} ${p(0,1.06)} ${p(0,.82)} Z`,options.fill);
   path(`M${p(0,.16)} C${p(0,.37)} ${p(1,.37)} ${p(1,.16)}`);
  }else if(s.kind==='cloud'){
   path(`M${p(.16,.87)} C${p(-.06,.88)} ${p(-.05,.39)} ${p(.17,.39)} C${p(.12,.12)} ${p(.39,.02)} ${p(.5,.23)} C${p(.67,-.01)} ${p(.86,.15)} ${p(.85,.41)} C${p(1.05,.39)} ${p(1.08,.88)} ${p(.84,.87)} Z`,options.fill);
  }else if(s.kind==='document'){
   path(`M${p(0,0)} L${p(1,0)} L${p(1,.85)} C${p(.7,1.2)} ${p(.3,.65)} ${p(0,.94)} Z`,options.fill);
  }else{
   const g=generator.ellipse(s.x+s.w/2,s.y+s.h*.21,s.w*.32,s.h*.37,options);
   paths.push(...generator.toPaths(g));
   path(`M${p(.12,.96)} C${p(.12,.31)} ${p(.88,.31)} ${p(.88,.96)} Z`,options.fill);
  }
 }
 if(dash||(s.kind==='group'&&!s.line_style))for(const path of paths)if(path.stroke!=='none'){path.dash=dash||'6 5';if(s.line_style==='dotted')path.round=true;}
 if(route){
  const[a,next]=route,b=route.at(-1),previous=route.at(-2),angle=Math.atan2(b.y-previous.y,b.x-previous.x),n=12;
  const head=(p,theta)=>generator.toPaths(generator.linearPath([[p.x-n*Math.cos(theta-.45),p.y-n*Math.sin(theta-.45)],[p.x,p.y],[p.x-n*Math.cos(theta+.45),p.y-n*Math.sin(theta+.45)]],options));
  if(!s.arrowheads||s.arrowheads==='end'||s.arrowheads==='both')paths.push(...head(b,angle));
  if(s.arrowheads==='start'||s.arrowheads==='both')paths.push(...head(a,Math.atan2(a.y-next.y,a.x-next.x)));
 }
 if(s.kind==='freehand'&&s.points?.length)paths.push({d:s.points.map((p,i)=>`${i?'L':'M'}${s.x+p.x},${s.y+p.y}`).join(' '),fill:'none',stroke,strokeWidth:s.line_weight?weight:2.5,round:true,...dash?{dash}:{}});
 return{paths,label:drawingLabel(s,items,stroke,route)};
}
function drawingLabel(s,items,fill,route){
 if(!s.text||s.kind==='freehand')return null;
 const arrow=s.kind==='arrow',size=s.text_size==='small'?12:s.text_size==='body'?16:s.text_size==='heading'?24:s.kind==='text'?19:15;
 const gap=s.text_size?Math.ceil(size*1.35):21;
 const limit=arrow?44:Math.max(4,Math.floor((s.w-20)/(s.text_size?size*.54:8))),lines=[];
 for(const row of s.text.split('\n')){let rest=row;while(rest.length>limit){let split=rest.lastIndexOf(' ',limit);if(split<limit/2)split=limit;lines.push(rest.slice(0,split));rest=rest.slice(split).trimStart();}lines.push(rest);}
 let x=s.kind==='sticky'?s.x+16:s.x+s.w/2,y=s.kind==='sticky'?s.y+30:s.y+s.h/2-(lines.length-1)*(s.text_size?gap/2:10)+5;
 if(s.kind==='frame'||s.kind==='group'){x=s.x+10;y=s.y+21;}
 if(arrow){const p=routeMid(route||drawingRoute(s,items));x=p.x;y=p.y-7;}
 return{lines:lines.slice(0,18),x,y,fontSize:size,gap,anchor:['sticky','frame','group'].includes(s.kind)?'start':'middle',fill,bold:s.bold===true};

}
export function drawingBounds(items,context=[]){let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;const add=p=>{minX=Math.min(minX,p.x);minY=Math.min(minY,p.y);maxX=Math.max(maxX,p.x);maxY=Math.max(maxY,p.y);};for(const s of items){if(s.kind==='arrow'){const [item,env]=routingSource(s,items,context);drawingRoute(item,env).forEach(add);}else if(s.kind==='freehand'){for(const p of s.points||[])add({x:s.x+p.x,y:s.y+p.y});}else{add({x:s.x,y:s.y});add({x:s.x+s.w,y:s.y+s.h});if(s.text){const limit=Math.max(4,Math.floor((s.w-20)/8)),size=s.kind==='text'?19:15,rows=s.text.split('\n');let count=0,longest=0;for(const row of rows){count+=Math.max(1,Math.ceil(row.length/limit));longest=Math.max(longest,Math.min(row.length,limit));}const y=s.kind==='sticky'?s.y+30:s.y+s.h/2-(count-1)*10+5,x=s.kind==='sticky'?s.x+16:s.x+s.w/2;add({x:s.kind==='sticky'?x:x-longest*size/2,y:y-size});add({x:s.kind==='sticky'?x+longest*size:x+longest*size/2,y:y+Math.min(17,count-1)*21+size});}}if(s.text&&(s.kind==='arrow'||s.text_size||s.bold)){const label=drawingLabel(...routingSource(s,items,context),'');if(label){const w=Math.max(...label.lines.map(v=>v.length))*label.fontSize;add({x:label.anchor==='start'?label.x:label.x-w/2,y:label.y-label.fontSize});add({x:label.anchor==='start'?label.x+w:label.x+w/2,y:label.y+Math.max(0,label.lines.length-1)*label.gap+label.fontSize});}}}return minX===Infinity?{x:0,y:0,w:200,h:120}:{x:minX-24,y:minY-24,w:maxX-minX+48,h:maxY-minY+48};}
export function drawingOrder(items){
 const container=s=>s.kind==='frame'||s.kind==='group';
 return [...items].sort((a,b)=>(a.layer||0)-(b.layer||0)||Number(container(b))-Number(container(a)));
}
// Scoped exports keep the source routing geometry private. Only selected IDs
// and their rendered paths are written out, never obstacle metadata or text.
function routingSource(item,items,context){
 if(item.kind==='arrow'&&item.routing==='elbow'&&context.length){
  const original=context.find(o=>o.id===item.id);if(original)return[original,context];
 }
 return[item,items];
}
// Keep the full viewBox. Fit the rounded raster dimensions, including fractional
// text and route extents, rather than rounding a continuous area estimate.
export function exportSize(bounds,scale,maxPixels){
 const size=s=>({width:Math.ceil(bounds.w*s),height:Math.ceil(bounds.h*s)});
 const fits=({width,height})=>width<=8192&&height<=8192&&width*height<=maxPixels;
 const requested=size(scale);
 if(!(requested.width>0&&requested.height>0&&Number.isFinite(requested.width+requested.height)))throw Error('Invalid drawing dimensions');
 if(fits(requested))return{...requested,scale};
 // Thousandths give a reproducible CLI suggestion and cover the full scene range.
 let low=0,high=Math.ceil(scale*1000);
 while(high-low>1){
  const mid=Math.floor((low+high)/2);
  if(fits(size(mid/1000)))low=mid;else high=mid;
 }
 if(!low)throw Error('Drawing cannot fit the export limits');
 return{...size(low/1000),scale:low/1000,requested};
}
export function sceneSVG(generator,items,palette,bounds,scale,font,images={},boldFont,context=[]){
 const esc=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
 const b=bounds||drawingBounds(items,context);let content='';for(const s of drawingOrder(items)){const render=drawingGeometry(generator,...routingSource(s,items,context),palette);content+=`<g data-element-id="${esc(s.id)}">`;if(s.kind==='image'&&s.image&&/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(images[s.image.id]||''))content+=`<image x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" preserveAspectRatio="none" href="${images[s.image.id]}"/>`;for(const p of render.paths)content+=`<path d="${esc(p.d)}" fill="${esc(p.fill)}" stroke="${esc(p.stroke)}" stroke-width="${p.strokeWidth}"${p.dash?` stroke-dasharray="${p.dash}"`:''}${p.round?' stroke-linecap="round" stroke-linejoin="round"':''}/>`;if(render.label){const l=render.label;content+=`<text font-family="Liberation Sans" font-size="${l.fontSize}" fill="${esc(l.fill)}" text-anchor="${l.anchor}"${l.bold?' font-weight="bold"':''}>`+l.lines.map((line,i)=>`<tspan x="${l.x}" y="${l.y+i*l.gap}">${esc(line)}</tspan>`).join('')+'</text>';}content+='</g>';}
 const faces=(font?`@font-face{font-family:'Liberation Sans';src:url(data:font/ttf;base64,${font}) format('truetype')}`:'')+(boldFont?`@font-face{font-family:'Liberation Sans';font-weight:bold;src:url(data:font/ttf;base64,${boldFont}) format('truetype')}`:'');
 const style=faces?`<style>${faces}</style>`:'';
 return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${b.x} ${b.y} ${b.w} ${b.h}" width="${Math.ceil(b.w*scale)}" height="${Math.ceil(b.h*scale)}">${style}<defs><clipPath id="scope"><rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}"/></clipPath></defs><rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="${esc(palette.background)}"/><g clip-path="url(#scope)">${content}</g></svg>`;
}
