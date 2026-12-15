import {drawingUUID,type Drawing} from './whiteboard-sync';

function item(kind:string,x:number,y:number,w:number,h:number,text=''):Drawing{
 return {id:drawingUUID(),kind,x,y,w,h,text,color:'ink',clean:false,seed:1,author:'Human'};
}
function requireValid(ok:unknown,reason='Invalid drawing data'):asserts ok{
 if(!ok)throw Error(reason);
}
function excalidraw(raw:string):Drawing[]{
 const data=JSON.parse(raw);
 requireValid(data?.type==='excalidraw'&&Array.isArray(data.elements),'Expected an Excalidraw scene');
 const elements=data.elements.filter((s:Record<string,unknown>)=>!s.isDeleted);
 requireValid(elements.length<=300,'Too many elements');
 const ids=new Map<string,Drawing>();
 for(const s of elements){
  requireValid(typeof s.id==='string'&&!ids.has(s.id)&&[s.x,s.y,s.width,s.height].every(Number.isFinite));
  requireValid(!s.angle,'Rotated elements are unsupported');
  requireValid(['rectangle','diamond','ellipse','text','arrow','line','freedraw','frame'].includes(s.type),'Unsupported element. Import basic shapes, frames, arrows, lines, freehand or text.');
  const kind=s.type==='line'?'arrow':s.type==='freedraw'?'freehand':s.type;
  const d=item(kind,s.x,s.y,Math.max(1,s.width),Math.max(1,s.height));
  ids.set(s.id,d);
  if(kind==='text')d.text=s.text;
  if(kind==='frame'){d.text=s.name||'Frame';d.members=[];}
  if(kind==='rectangle'&&s.roundness)d.corner_radius=12;
  if(s.strokeStyle==='dashed'||s.strokeStyle==='dotted')d.line_style=s.strokeStyle;
  if(kind==='arrow'||kind==='freehand'){
   const pts=s.points;
   requireValid(Array.isArray(pts)&&pts.length>=2&&pts.length<=1500&&pts.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)));
   if(kind==='freehand')d.points=pts.map(([x,y]:number[])=>({x,y}));
   else{
    const [x,y]=pts[0], [endX,endY]=pts[pts.length-1];
    d.x+=x;d.y+=y;d.w=endX-x;d.h=endY-y;
    const end=s.endArrowhead===undefined?s.type==='arrow':!!s.endArrowhead;
    d.arrowheads=s.startArrowhead?(end?'both':'start'):(end?'end':'none');
   }
  }
 }
 for(const s of elements){
  const d=ids.get(s.id)!;
  if(d.kind==='text'&&s.containerId){
   const host=ids.get(s.containerId);
   requireValid(host&&['rectangle','diamond','ellipse','arrow'].includes(host.kind)&&!host.text);
   host.text=d.text;ids.delete(s.id);continue;
  }
  if(s.frameId){
   const frame=ids.get(s.frameId);
   requireValid(frame?.members&&d.kind!=='frame','Invalid or nested frame');
   frame.members.push(d.id);
  }
  if(d.kind==='arrow')for(const [key,binding] of [['from',s.startBinding],['to',s.endBinding]] as const){
   if(!binding)continue;
   const target=ids.get(binding.elementId);
   requireValid(target&&['rectangle','diamond','ellipse'].includes(target.kind),'Unsupported arrow binding');
   d[key]=target.id;
  }
 }
 return [...ids.values()];
}

// Parse a small, non-executable flowchart grammar. No renderer, URLs or directives.
function flowchart(raw:string):Drawing[]{
 const lines=raw.split(/[;\n]/).map(s=>s.trim()).filter(s=>s&&!s.startsWith('%%'));
 const dir=/^(?:graph|flowchart)\s+(TD|TB|LR|RL|BT)$/.exec(lines.shift()||'')?.[1];
 requireValid(dir,'Start with flowchart LR or graph TD');
 const nodes=new Map<string,Drawing>(),edges:Drawing[]=[];
 const pattern=/^([\w-]+?)(?=--|\s|\[|\(|\{|$)\s*(?:\[([^\]]+)\]|\(([^)]+)\)|\{([^}]+)\})?/;
 for(let line of lines){
  let previous:Drawing|undefined,head=true,label='';
  while(line){
   const match=pattern.exec(line);
   requireValid(match,'Unsupported flowchart syntax');
   const [,key,box,oval,diamond]=match;
   const d:Drawing=nodes.get(key)??item('rectangle',0,0,180,85,key);
   nodes.set(key,d);
   if(box||oval||diamond){
    d.kind=oval?'ellipse':diamond?'diamond':'rectangle';
    d.text=(box||oval||diamond).replace(/^"(.+)"$/,'$1');
   }
   if(previous){
    requireValid(previous!==d,'Self loops are unsupported');
    edges.push({...item('arrow',0,0,1,1,label),from:previous.id,to:d.id,arrowheads:head?'end':'none'});
   }
   requireValid(nodes.size+edges.length<=300,'Too many elements');
   line=line.slice(match[0].length).trim();
   if(!line)break;
   const edge=/^(-->|---)\s*(?:\|([^|]+)\|)?/.exec(line);
   requireValid(edge,'Unsupported syntax. Use --> or --- and optional |label|');
   previous=d;head=edge[1]==='-->';label=edge[2]||'';
   line=line.slice(edge[0].length).trim();
   requireValid(line,'Missing destination');
  }
 }
 const ranks=new Map<string,number>(),slots=new Map<number,number>();
 const remaining=new Set(nodes.values());
 while(remaining.size){
  const ready=[...remaining].filter(d=>edges.every(e=>e.to!==d.id||ranks.has(e.from!)));
  if(!ready.length)ready.push(remaining.values().next().value!);
  for(const node of ready){
   const rank=Math.max(0,...edges.filter(e=>e.to===node.id).map(e=>(ranks.get(e.from!)??-1)+1));
   ranks.set(node.id,rank);remaining.delete(node);
   const slot=slots.get(rank)||0;slots.set(rank,slot+1);
   const horizontal=dir==='LR'||dir==='RL',offset=dir==='RL'||dir==='BT'?-rank:rank;
   node.x=265*(horizontal?offset:slot);node.y=155*(horizontal?slot:offset);
  }
 }
 return [...nodes.values(),...edges];
}

export function importDrawing(raw:string,top:number){
 requireValid(new TextEncoder().encode(raw).length<=1048576,'Maximum input is 1 MiB');
 const result=raw.trimStart().startsWith('{')?excalidraw(raw):flowchart(raw);
 requireValid(result.length,'Empty drawing');
 const left=Math.min(...result.map(s=>s.x)),y=Math.min(...result.map(s=>s.y));
 for(const d of result){
  d.x+=40-left;d.y+=top-y;
  requireValid(typeof d.text==='string'&&!d.text.includes('\0')&&(!d.members||d.text.trim()));
 }
 return result;
}
