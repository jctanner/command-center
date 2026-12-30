import {confirmAction, panel, field as dialogField} from './ui/dialog';
import {dialogClose} from './dialog-close';
import {importDrawing} from './whiteboard-import';
import rough from 'roughjs';
import drawingPalettes from './whiteboard-palettes.json';
import {WhiteboardImages} from './whiteboard-images';
import {drawingEnds,drawingRoute,drawingGeometry,drawingBounds,drawingOrder,exportSize,sceneSVG,drawingColor} from './whiteboard-render-core';
import {currentTheme,initializeThemes,onThemeChange} from './themes';
import './whiteboard-prototype.css';
import {WhiteboardSync,drawingUUID,signature,type Drawing,type DrawingStyle} from './whiteboard-sync';

type Point={x:number;y:number};
type DiagramShape='cylinder'|'cloud'|'document'|'person';
type Kind=DiagramShape|'frame'|'group'|'image'|'rectangle'|'ellipse'|'diamond'|'sticky'|'text'|'arrow'|'freehand';
type Tool=Exclude<Kind,'image'|'frame'|'group'>|'select'|'pan'|'erase';
type Item=DrawingStyle&{fill?:'none'|'soft';image?:Drawing['image'];id:string;kind:Kind;x:number;y:number;w:number;h:number;text:string;color:string;clean:boolean;seed:number;author:string;revision?:string;created_by?:string;updated_at?:number;from?:string;to?:string;points?:Point[]};
type View={x:number;y:number;z:number};
type Gesture={mode:'draw'|'move'|'resize'|'pan'|'marquee';start:Point;screen:Point;before:Item[];view:View;id?:string;handle?:string;current?:Point};
const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
const NS='http://www.w3.org/2000/svg',svg=document.getElementById('wb-canvas') as unknown as SVGSVGElement,world=document.getElementById('wb-world') as unknown as SVGGElement,stage=$('wb-stage');
const imageCache=new WhiteboardImages(()=>schedule());
const key='cc.whiteboard-prototype.v1';let items:Item[]=[],selected=new Set<string>(),tool:Tool='select',view:View={x:0,y:0,z:1},color='ink',clean=false,fill:'default'|'none'|'soft'='default';
const styleDefaults:DrawingStyle={};
let gesture:Gesture|undefined,raf=0,space=false,editor:HTMLTextAreaElement|undefined;
const pointers=new Map<number,Point>();let pinch:{distance:number;anchor:Point;zoom:number}|undefined;
const sharedMode=location.pathname.endsWith('/whiteboard.html');let shared:WhiteboardSync|undefined;
type HistoryEntry={before:Item[];after:Item[]};const undo:HistoryEntry[]=[],redo:HistoryEntry[]=[];const copy=(s:Item[])=>structuredClone(s);
const inputTarget=(target:EventTarget|null)=>target instanceof HTMLElement&&!!target.closest('input,textarea,select,dialog');
function uid(){return drawingUUID();}
const drawingColors=['ink','accent','blue','magenta','yellow','red','orange','green','teal','purple','gray'];
const fillable=(kind:string)=>bindable(kind)||['frame','group','arrow'].includes(kind);
const bindable=(kind:string)=>['rectangle','ellipse','diamond','sticky','cylinder','cloud','document','person'].includes(kind);
const drawingPalette=()=>drawingPalettes[currentTheme().id as keyof typeof drawingPalettes]||drawingPalettes['command-center'];
const supportsStyle=(key:keyof DrawingStyle,kind:Kind)=>key==='corner_radius'?kind==='rectangle':key==='arrowheads'||key==='parallel'||key==='routing'||key==='from_port'||key==='to_port'?kind==='arrow':kind!=='image';
function styleFor(kind:Kind){return Object.fromEntries(Object.entries(styleDefaults).filter(([key])=>supportsStyle(key as keyof DrawingStyle,kind)));}
function make(kind:Kind,x:number,y:number,w=180,h=90,text='',author='Human'):Item{return{id:uid(),kind,x,y,w,h,text,color,clean,...styleFor(kind),...fillable(kind)&&fill!=='default'?{fill}:{},seed:1+Math.floor(Math.random()*100000),author};}
function palette(name:string){return drawingColor(drawingPalette(),name);}
function el<K extends keyof SVGElementTagNameMap>(tag:K,attrs:Record<string,string|number>={}){const n=document.createElementNS(NS,tag);for(const[k,v]of Object.entries(attrs))n.setAttribute(k,String(v));return n;}
function save(){if(shared){shared.changed();return;}try{if(items.length>300||JSON.stringify(items).length>1000000)throw Error('Prototype storage limit reached');localStorage.setItem(key,JSON.stringify({version:1,items}));$('wb-save').textContent='Saved only in this browser · not shared with agents yet';}catch{$('wb-save').textContent='Browser save unavailable. Export JSON to keep this sketch.';}}
function commit(before:Item[]){if(JSON.stringify(before)===JSON.stringify(items))return;undo.push({before,after:copy(items)});if(undo.length>50)undo.shift();redo.length=0;save();schedule();}
function change(fn:()=>void){if(sharedMode&&!shared?.canEdit())return;finishText();const before=copy(items);fn();if(items.length>300){items=before;selected.clear();$('wb-save').textContent='Prototype limit: 300 objects. Export or reset to continue.';schedule();return;}commit(before);schedule();}
function history(back:boolean){if(sharedMode&&!shared?.canEdit())return;finishText();const source=back?undo:redo,target=back?redo:undo,entry=source.at(-1);if(!entry)return;const expected=back?entry.after:entry.before,desired=back?entry.before:entry.after;const a=new Map(expected.map(s=>[s.id,s])),b=new Map(desired.map(s=>[s.id,s])),live=new Map(items.map(s=>[s.id,s]));const touched=new Set([...a.keys(),...b.keys()].filter(id=>signature(a.get(id))!==signature(b.get(id))));if([...touched].some(id=>{
 const current=live.get(id),next=b.get(id);
 return signature(current)!==signature(a.get(id))||lockedByContainer(id)||
  (!!current?.locked&&(!next||next.locked===true||signature({...current,locked:next.locked})!==signature(next)));
 })){$('wb-save').textContent='Undo stopped: another edit changed this object. Your current drawing is kept.';return;}source.pop();target.push(entry);items=items.flatMap(s=>!touched.has(s.id)?[s]:b.has(s.id)?[structuredClone(b.get(s.id)!)]:[]);for(const item of desired){if(touched.has(item.id)&&!live.has(item.id))items.push(structuredClone(item));}selected.clear();save();schedule();}
function point(event:{clientX:number;clientY:number}){const r=svg.getBoundingClientRect();return{x:event.clientX-r.left,y:event.clientY-r.top};}
function scene(p:Point){return{x:(p.x-view.x)/view.z,y:(p.y-view.y)/view.z};}
function center(item:Item){return{x:item.x+item.w/2,y:item.y+item.h/2};}
const lockedByContainer=(id:string)=>items.some(s=>s.locked&&s.members?.includes(id));
const itemLocked=(s:Item)=>!!s.locked||lockedByContainer(s.id);
const geometryLocked=(s:Item)=>itemLocked(s)||items.some(a=>itemLocked(a)&&(a.from===s.id||a.to===s.id));
const isContainer=(item:Item)=>item.kind==='frame'||item.kind==='group';
function isShape(item:Item){return bindable(item.kind);}
function ends(item:Item){return drawingEnds(item,items);}
function distance(p:Point,a:Point,b:Point){const dx=b.x-a.x,dy=b.y-a.y,t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1)));return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);}
function hit(p:Point,shapes=false):Item|undefined{return drawingOrder(items).reverse().find(s=>{if(shapes&&!isShape(s))return false;if(s.kind==='arrow'){const route=drawingRoute(s,items);return route.some((b,i)=>i>0&&distance(p,route[i-1],b)<9/view.z);}if(isContainer(s)){const margin=9/view.z;return p.x>=s.x-margin&&p.x<=s.x+s.w+margin&&p.y>=s.y-margin&&p.y<=s.y+s.h+margin&&(p.y<=s.y+26||Math.abs(p.x-s.x)<=margin||Math.abs(p.x-s.x-s.w)<=margin||Math.abs(p.y-s.y-s.h)<=margin);}if(s.kind==='freehand')return s.points?.some((v,i,ps)=>i&&distance(p,{x:s.x+ps[i-1].x,y:s.y+ps[i-1].y},{x:s.x+v.x,y:s.y+v.y})<9/view.z);return p.x>=s.x-4&&p.x<=s.x+s.w+4&&p.y>=s.y-4&&p.y<=s.y+s.h+4;});}

function renderItem(s:Item){const g=el('g',{'data-element-id':s.id,'data-kind':s.kind,...itemLocked(s)?{'data-locked':'true'}:{},'aria-label':s.text||s.kind});const title=el('title');title.textContent=`${s.text||s.kind} · ${s.author}${itemLocked(s)?' · Locked':''}`;g.append(title);if(itemLocked(s)){
 const p=s.kind==='arrow'?drawingRoute(s,items)[0]:s;
 const badge=el('text',{x:p.x+5,y:p.y-5,fill:palette('ink'),'font-size':12,'pointer-events':'none','aria-label':'Locked element'});badge.textContent='🔒';g.append(badge);
 }if(s.kind==='image'&&s.image&&shared?.current){const source=imageCache.source(shared.current.id,s.image);if(source)g.append(el('image',{x:s.x,y:s.y,width:s.w,height:s.h,href:source,preserveAspectRatio:'none','pointer-events':'none'}));else {g.append(el('rect',{x:s.x,y:s.y,width:s.w,height:s.h,fill:palette('accent')||'#888','fill-opacity':.15}));const note=el('text',{x:s.x+8,y:s.y+20,fill:palette('ink')||'#888','font-size':12});note.textContent=imageCache.failed(s.image.id)?'Image unavailable · reload to retry':'Loading image…';g.append(note);}}const rendered=drawingGeometry(rough.generator(),s,items,drawingPalette());if(s.kind==='arrow'){g.dataset.from=s.from||'';g.dataset.to=s.to||'';}for(const path of rendered.paths)g.append(el('path',{d:path.d,fill:path.fill,stroke:path.stroke,'stroke-width':path.strokeWidth,...path.dash?{'stroke-dasharray':path.dash}:{},...path.round?{'stroke-linecap':'round','stroke-linejoin':'round'}:{}}));if(rendered.label){const l=rendered.label,text=el('text',{'font-family':'Liberation Sans','font-size':l.fontSize,...l.bold?{'font-weight':'bold'}:{},fill:l.fill,'text-anchor':l.anchor});l.lines.forEach((line,i)=>{const span=el('tspan',{x:l.x,y:l.y+i*l.gap});span.textContent=line;text.append(span);});g.append(text);}return g;}
function render(){raf=0;const fragment=document.createDocumentFragment();let failed=0,fallbacks=0;for(const s of drawingOrder(items)){if(!drawingColors.includes(s.color))fallbacks++;try{fragment.append(renderItem(s));}catch{failed++;const g=el('g',{'data-element-id':s.id,'data-render-fallback':'true'});g.append(el('rect',{x:s.x,y:s.y,width:Math.max(1,Math.abs(s.w)),height:Math.max(1,Math.abs(s.h)),fill:'none',stroke:palette('ink')}));const text=el('text',{x:s.x+8,y:s.y+20,fill:palette('ink'),'font-size':12});text.textContent='Object could not be drawn';g.append(text);fragment.append(g);}}world.replaceChildren(fragment);world.setAttribute('transform',`translate(${view.x} ${view.y}) scale(${view.z})`);renderWarning.hidden=!failed&&!fallbacks;renderWarning.textContent=failed?`${failed} object(s) could not be drawn; other objects are still visible. Reload to retry.`:fallbacks?`${fallbacks} object(s) use an unsupported color and are displayed in ink. The saved drawing is unchanged.`:'';
 if(sharedMode&&editorDots?.checked)for(const s of items){
  const author=s.author||'Unknown',hash=Array.from(author).reduce((h,c)=>(h*31+c.charCodeAt(0))>>>0,0);
  const p=s.kind==='arrow'?drawingRoute(s,items)[0]:s;
  const dot=el('circle',{cx:p.x,cy:p.y,r:3.5/view.z,fill:palette(['orange','teal','purple','red','blue','green','magenta'][hash%7]),stroke:currentTheme().colors.background,'stroke-width':1/view.z,'data-author':author});
  const title=el('title');title.textContent='Last edit by '+author+' · Created by '+(s.created_by||author);
  dot.append(title);world.append(dot);
 }
 const accent=palette('accent')||'#70e0b1';for(const s of items.filter(s=>selected.has(s.id))){if(['arrow','freehand'].includes(s.kind))continue;const outline=el('rect',{x:s.x-5,y:s.y-5,width:s.w+10,height:s.h+10,fill:'none',stroke:accent,'stroke-width':1/view.z,'stroke-dasharray':`${4/view.z} ${3/view.z}`,'pointer-events':'none'});world.append(outline);if(selected.size===1&&!geometryLocked(s)&&(!sharedMode||shared?.canEdit()))for(const [name,x,y]of[['nw',s.x,s.y],['ne',s.x+s.w,s.y],['sw',s.x,s.y+s.h],['se',s.x+s.w,s.y+s.h]] as const)world.append(el('rect',{x:x-5/view.z,y:y-5/view.z,width:10/view.z,height:10/view.z,fill:currentTheme().colors.background,stroke:accent,'stroke-width':1.5/view.z,'data-handle':name}));}
 if(gesture?.mode==='marquee'&&gesture.current){const a=gesture.start,b=gesture.current;world.append(el('rect',{x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),width:Math.abs(a.x-b.x),height:Math.abs(a.y-b.y),fill:accent,'fill-opacity':.08,stroke:accent,'stroke-width':1/view.z}));}
 stage.style.backgroundSize=`${24*view.z}px ${24*view.z}px`;stage.style.backgroundPosition=`${view.x}px ${view.y}px`;svg.style.cursor=tool==='pan'||space?'grab':tool==='select'?'default':tool==='text'?'text':'crosshair';
 $('wb-undo').toggleAttribute('disabled',!undo.length);$('wb-redo').toggleAttribute('disabled',!redo.length);$('wb-delete').toggleAttribute('disabled',!items.some(s=>selected.has(s.id)&&!itemLocked(s))||!!(sharedMode&&!shared?.canEdit()));$('wb-duplicate').toggleAttribute('disabled',!selected.size);$('wb-fit').textContent=Math.round(view.z*100)+'%';
 const chosen=items.filter(s=>selected.has(s.id));
 const count=arrangeTargets().length;
 alignment.disabled=count<2||!!(sharedMode&&!shared?.canEdit());
 alignment.options[4].disabled=alignment.options[8].disabled=count<3;
 importButton.disabled=!!(sharedMode&&!shared?.canEdit());
 newFrame.disabled=newGroup.disabled=!chosen.some(s=>!isContainer(s)&&!itemLocked(s));
 editContainer.disabled=chosen.length!==1||itemLocked(chosen[0])||!isContainer(chosen[0]);

 lockSelection.disabled=!chosen.some(s=>!lockedByContainer(s.id))||!!(sharedMode&&!shared?.canEdit());lockSelection.textContent=chosen.length&&chosen.filter(s=>!lockedByContainer(s.id)).every(s=>s.locked)?'Unlock selection':'Lock selection';
 bringFront.disabled=sendBack.disabled=!chosen.some(s=>!s.locked);
 for(const {key,control} of styleControls){
  const matching=chosen.filter(s=>!itemLocked(s)&&supportsStyle(key,s.kind)&&(key!=='from_port'||s.from)&&(key!=='to_port'||s.to)), actual=matching.length?matching[0][key]:styleDefaults[key];
  control.disabled=!!chosen.length&&!matching.length;
  control.value=actual===undefined||matching.some(s=>s[key]!==actual)?'':String(actual);
 }
 const shapes=chosen.filter(s=>fillable(s.kind));fillControl.disabled=!!chosen.length&&!shapes.length;fillControl.value=shapes.length?(['soft','none'].includes(shapes[0].fill||'')?shapes[0].fill!:'default'):fill;for(const button of $('wb-palette').querySelectorAll<HTMLButtonElement>('button'))button.setAttribute('aria-pressed',String(button.dataset.color===(chosen.length?(chosen.every(s=>s.color===chosen[0].color)?chosen[0].color:''):color)));$('wb-selection').textContent=chosen.length?`${chosen.length} selected\n${[...new Set(chosen.map(s=>s.author))].join(', ')}\n${chosen.map(s=>s.kind+(itemLocked(s)?' (locked)':'')).join(' · ')}`:'Select an object to move or resize it.';
 $('wb-readback').textContent=items.map(s=>`${s.id.slice(0,6)} ${s.kind} ${JSON.stringify(s.text||'')} at (${Math.round(s.x)}, ${Math.round(s.y)})${s.kind==='image'&&s.image?` image ${s.image.width}×${s.image.height} pixels`:s.kind==='arrow'?` connects ${s.from?.slice(0,6)||'free'} → ${s.to?.slice(0,6)||'free'}`:''} · color ${s.color}; fill ${s.fill|| (s.kind==='sticky'?'default sticky':'none')} · ${s.author}`).join('\n');
}
function schedule(){if(!raf)raf=requestAnimationFrame(render);}
function setTool(next:Tool){finishText();tool=next;selected.clear();for(const b of $('wb-tools').querySelectorAll<HTMLButtonElement>('button'))b.setAttribute('aria-pressed',String(b.dataset.tool===tool));$('wb-hint').textContent=tool==='arrow'?'Drag from one shape to another to connect them.':tool==='text'?'Click anywhere to add text. Enter saves; Shift+Enter adds a line.':tool==='pan'?'Drag to pan. Scroll to pan; Ctrl/⌘ + scroll to zoom.':['cylinder','cloud','document','person'].includes(tool)?`Drag on the canvas to draw a ${tool}.`:'Drag a shape to move. Double-click to edit. Shift-drag to select.';schedule();}
function fit(){if(!items.length){view={x:0,y:0,z:1};schedule();return;}const r=svg.getBoundingClientRect();const minX=Math.min(...items.map(s=>s.x)),minY=Math.min(...items.map(s=>s.y)),maxX=Math.max(...items.map(s=>s.x+Math.abs(s.w))),maxY=Math.max(...items.map(s=>s.y+Math.abs(s.h)));const left=r.width>760?210:24,top=105,bottom=70;const z=Math.max(.15,Math.min(1.35,(r.width-left-30)/(maxX-minX+40),(r.height-top-bottom)/(maxY-minY+40)));view={x:left+(r.width-left-20-(maxX-minX)*z)/2-minX*z,y:top+(r.height-top-bottom-(maxY-minY)*z)/2-minY*z,z};schedule();}
function zoom(factor:number,p:Point={x:svg.clientWidth/2,y:svg.clientHeight/2}){const anchor=scene(p);view.z=Math.max(.15,Math.min(4,view.z*factor));view.x=p.x-anchor.x*view.z;view.y=p.y-anchor.y*view.z;schedule();}
function startText(item:Item,isNew=false){finishText();const before=copy(items);editor=document.createElement('textarea');editor.className='wb-text-editor';editor.setAttribute('aria-label','Edit canvas text');editor.maxLength=1200;editor.value=item.text;editor.style.left=Math.max(4,Math.min(svg.clientWidth-180,item.x*view.z+view.x))+'px';editor.style.top=Math.max(52,Math.min(svg.clientHeight-80,item.y*view.z+view.y))+'px';editor.style.width=Math.max(160,item.w*view.z)+'px';editor.style.height=Math.max(80,item.h*view.z)+'px';editor.dataset.id=item.id;const input=editor;let cancelled=false;const close=()=>{if(!input.isConnected)return;if(item.text!==input.value)item.author='Human';item.text=input.value;if(!item.text.trim()&&isNew)items=items.filter(s=>s.id!==item.id);input.onblur=null;editor=undefined;input.remove();if(cancelled){items=before.filter(s=>!isNew||s.id!==item.id);schedule();return;}commit(isNew?before.filter(s=>s.id!==item.id):before);schedule();};input.onblur=close;input.onkeydown=e=>{if(e.isComposing||e.keyCode===229)return;if(e.key==='Escape'){e.preventDefault();cancelled=true;close();}else if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();close();svg.focus();}};stage.append(input);input.focus();input.select();}
function finishText(){editor?.blur();}
function removeSelected(){change(()=>{const ids=new Set([...selected].filter(id=>!items.some(s=>itemLocked(s)&&(s.id===id||s.from===id||s.to===id||s.members?.includes(id)))));for(const s of items.filter(s=>s.kind==='arrow'&&(ids.has(s.from||'')||ids.has(s.to||'')))){const[a,b]=ends(s);s.x=a.x;s.y=a.y;s.w=b.x-a.x;s.h=b.y-a.y;if(ids.has(s.from||'')){delete s.from;delete s.from_port;}if(ids.has(s.to||'')){delete s.to;delete s.to_port;}}for(const s of items)if(s.members)s.members=s.members.filter(id=>!ids.has(id));items=items.filter(s=>!ids.has(s.id));selected.clear();});}
function duplicate(){change(()=>{
 const ids=new Set(selected);for(const s of items)if(selected.has(s.id))for(const id of s.members||[])ids.add(id);
 const originals=items.filter(s=>ids.has(s.id));
 if(items.length+originals.length>300)return;
 const map=new Map(originals.map(s=>[s.id,uid()]));
 const additions=originals.map(s=>({...structuredClone(s),id:map.get(s.id)!,x:s.x+28,y:s.y+28,author:'Human',locked:undefined,from:s.from?map.get(s.from)||s.from:undefined,to:s.to?map.get(s.to)||s.to:undefined,members:s.members?.map(id=>map.get(id)!).filter(Boolean)}));
 selected=new Set([...selected].filter(id=>map.has(id)).map(id=>map.get(id)!));items.push(...additions);
});}
svg.addEventListener('pointerdown',e=>{if(e.button!==0&&e.button!==1)return;finishText();svg.focus();const screen=point(e);pointers.set(e.pointerId,screen);svg.setPointerCapture(e.pointerId);
 if(pointers.size===2){if(gesture){items=gesture.before;gesture=undefined;schedule();}const[a,b]=[...pointers.values()],mid={x:(a.x+b.x)/2,y:(a.y+b.y)/2};pinch={distance:Math.hypot(a.x-b.x,a.y-b.y),anchor:scene(mid),zoom:view.z};return;}
 if(sharedMode&&!shared?.canEdit()){gesture={start:scene(screen),screen,before:copy(items),view:{...view},mode:'pan'};return;}
 const p=scene(screen),target=hit(p);if(tool==='erase'){if(target){selected=new Set([target.id]);removeSelected();}return;}
 if(tool==='text'){const item=make('text',p.x,p.y,220,65);items.push(item);selected=new Set([item.id]);schedule();startText(item,true);return;}
 const handle=(e.target as Element).getAttribute('data-handle');const base={start:p,screen,before:copy(items),view:{...view}};
 if(tool==='pan'||space||e.button===1){gesture={...base,mode:'pan'};return;}
 if(tool==='select'){
  if(handle&&selected.size===1&&!items.some(s=>selected.has(s.id)&&geometryLocked(s))){gesture={...base,mode:'resize',id:[...selected][0],handle};return;}
  if(target){if(e.shiftKey){if(selected.has(target.id))selected.delete(target.id);else selected.add(target.id);}else if(!selected.has(target.id))selected=new Set([target.id]);gesture={...base,mode:'move'};}
  else{selected.clear();gesture={...base,mode:e.shiftKey?'marquee':'pan'};}schedule();return;
 }
 if(items.length>=300){$('wb-save').textContent='Prototype limit: 300 objects. Export or reset to continue.';return;}
 const item=make(tool as Kind,p.x,p.y,0,0,tool==='sticky'?'A thought worth keeping':'');if(tool==='freehand')item.points=[{x:0,y:0}];if(tool==='arrow')item.from=hit(p,true)?.id;items.push(item);selected=new Set([item.id]);gesture={...base,mode:'draw',id:item.id};schedule();
});
svg.addEventListener('pointermove',e=>{const screen=point(e);if(pointers.has(e.pointerId))pointers.set(e.pointerId,screen);if(pinch&&pointers.size===2){const[a,b]=[...pointers.values()],mid={x:(a.x+b.x)/2,y:(a.y+b.y)/2};view.z=Math.max(.15,Math.min(4,pinch.zoom*Math.hypot(a.x-b.x,a.y-b.y)/Math.max(1,pinch.distance)));view.x=mid.x-pinch.anchor.x*view.z;view.y=mid.y-pinch.anchor.y*view.z;schedule();return;}if(!gesture)return;const g=gesture,p=scene(screen),dx=p.x-g.start.x,dy=p.y-g.start.y;
 if(g.mode==='pan'){view.x=g.view.x+screen.x-g.screen.x;view.y=g.view.y+screen.y-g.screen.y;}
 if(g.mode==='move'){
  const move=new Set(selected);for(const s of items)if(selected.has(s.id)&&!itemLocked(s))for(const member of s.members||[])move.add(member);
  for(const s of items.filter(i=>move.has(i.id)&&!geometryLocked(i))){const old=g.before.find(i=>i.id===s.id)!;s.x=old.x+dx;s.y=old.y+dy;s.author='Human';}
 }
 if(g.mode==='marquee')g.current=p;
 const item=items.find(i=>i.id===g.id);
 if(item&&g.mode==='draw'){if(item.kind==='freehand'){if((item.points?.length||0)<1500)item.points!.push({x:dx,y:dy});item.w=Math.max(item.w,dx);item.h=Math.max(item.h,dy);}else if(item.kind==='arrow'){item.w=dx;item.h=dy;item.to=hit(p,true)?.id;if(item.to===item.from)delete item.to;}else{item.x=Math.min(g.start.x,p.x);item.y=Math.min(g.start.y,p.y);item.w=Math.abs(dx);item.h=Math.abs(dy);}}
 if(item&&g.mode==='resize'){const old=g.before.find(i=>i.id===item.id)!;if(g.handle?.includes('e'))item.w=Math.max(40,old.w+dx);if(g.handle?.includes('s'))item.h=Math.max(35,old.h+dy);if(g.handle?.includes('w')){item.x=Math.min(old.x+old.w-40,old.x+dx);item.w=old.x+old.w-item.x;}if(g.handle?.includes('n')){item.y=Math.min(old.y+old.h-35,old.y+dy);item.h=old.y+old.h-item.y;}if(item.kind==='image'&&!e.shiftKey){const ratio=old.w/old.h;const w=Math.max(item.w,item.h*ratio);item.w=w;item.h=w/ratio;if(g.handle?.includes('w'))item.x=old.x+old.w-item.w;if(g.handle?.includes('n'))item.y=old.y+old.h-item.h;}item.author='Human';}schedule();});
function endPointer(e:PointerEvent,cancel=false){pointers.delete(e.pointerId);if(pinch){if(pointers.size<2)pinch=undefined;return;}const g=gesture;gesture=undefined;if(!g)return;if(cancel){items=g.before;view=g.view;schedule();return;}
 if(g.mode==='marquee'&&g.current){const a=g.start,b=g.current;selected=new Set(items.filter(s=>!itemLocked(s)&&s.x>=Math.min(a.x,b.x)&&s.y>=Math.min(a.y,b.y)&&s.x+s.w<=Math.max(a.x,b.x)&&s.y+s.h<=Math.max(a.y,b.y)).map(s=>s.id));}
 const item=items.find(i=>i.id===g.id);if(g.mode==='draw'&&item){if(!['arrow','freehand'].includes(item.kind)&&item.w<8&&item.h<8){item.w=item.kind==='sticky'?185:180;item.h=item.kind==='sticky'?145:90;}if(item.kind==='arrow'){if(!item.from)delete item.from_port;if(!item.to)delete item.to_port;}if(item.kind==='arrow'&&Math.hypot(item.w,item.h)<8)items=items.filter(s=>s.id!==item.id);if(item.kind==='freehand'&&(item.points?.length||0)<2)items=items.filter(s=>s.id!==item.id);}
 if(!['pan','marquee'].includes(g.mode))commit(g.before);schedule();}
svg.addEventListener('pointerup',e=>endPointer(e));svg.addEventListener('pointercancel',e=>endPointer(e,true));svg.addEventListener('dblclick',e=>{if(sharedMode&&!shared?.canEdit())return;const item=hit(scene(point(e)));if(item&&itemLocked(item))return;if(item&&isContainer(item))containerDialog(item.kind as 'frame'|'group',item);else if(item&&!['freehand','image'].includes(item.kind))startText(item);});
svg.addEventListener('wheel',e=>{e.preventDefault();finishText();if(e.ctrlKey||e.metaKey)zoom(Math.exp(-e.deltaY*.008),point(e));else{view.x-=e.deltaX;view.y-=e.deltaY;schedule();}},{passive:false});
window.addEventListener('keydown',e=>{if(inputTarget(e.target))return;if(e.code==='Space'){e.preventDefault();space=true;schedule();}if(e.key==='Escape'){if(gesture){items=gesture.before;gesture=undefined;}selected.clear();setTool('select');}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();history(!e.shiftKey);}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='d'){e.preventDefault();duplicate();}if((e.key==='Delete'||e.key==='Backspace')&&selected.size){e.preventDefault();removeSelected();}if((e.ctrlKey||e.metaKey)&&e.key==='a'){e.preventDefault();selected=new Set(items.map(s=>s.id));schedule();}if(!e.ctrlKey&&!e.metaKey&&!e.altKey){const shortcuts:Record<string,Tool>={v:'select',r:'rectangle',o:'ellipse',d:'diamond',a:'arrow',p:'freehand',t:'text',n:'sticky',h:'pan',e:'erase'};if(shortcuts[e.key.toLowerCase()])setTool(shortcuts[e.key.toLowerCase()]);}});
window.addEventListener('keyup',e=>{if(e.code==='Space'){space=false;schedule();}});window.addEventListener('blur',()=>{space=false;if(gesture){items=gesture.before;gesture=undefined;}pointers.clear();pinch=undefined;schedule();});
const icons:Record<Exclude<Tool,DiagramShape>,string>={select:'M5 3l4 16 3-6 6-3z',rectangle:'M4 5h16v14H4z',ellipse:'M20 12a8 7 0 1 1-16 0 8 7 0 1 1 16 0',diamond:'M12 3l9 9-9 9-9-9z',arrow:'M4 18L20 6m-8 0h8v8',freehand:'M3 17c3-15 6 8 9-5s5-5 8-7',text:'M4 5h16M12 5v15M8 20h8',sticky:'M4 4h16v11l-5 5H4zM15 20v-5h5',pan:'M8 12V5a1 1 0 0 1 2 0v6-8a1 1 0 0 1 2 0v8-7a1 1 0 0 1 2 0v7-5a1 1 0 0 1 2 0v8c0 5-8 8-10 3l-3-5c-1-2 1-3 2-1l3 3',erase:'M4 14l9-10 7 6-9 11H9zM14 21h7'};
const tools:[Tool,string,string][]=[['select','Select','V'],['pan','Pan','H'],['rectangle','Rectangle','R'],['ellipse','Ellipse','O'],['diamond','Diamond','D'],['arrow','Arrow','A'],['freehand','Freehand','P'],['text','Text','T'],['sticky','Sticky note','N'],['erase','Eraser','E']];
for(const [id,name,shortcut]of tools){const button=document.createElement('button');button.dataset.tool=id;button.title=`${name} (${shortcut})`;button.setAttribute('aria-label',name);button.setAttribute('aria-pressed','false');const icon=el('svg',{viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':1.5,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'});icon.append(el('path',{d:icons[id as keyof typeof icons]}));const small=document.createElement('small');small.textContent=shortcut;button.append(icon,small);button.onclick=()=>setTool(id);$('wb-tools').append(button);}
const themePaints=document.createElement('div');themePaints.className='wb-theme-colors';const themePaintLabel=document.createElement('span');themePaintLabel.className='wb-palette-label';themePaintLabel.textContent='Theme';themePaints.append(themePaintLabel);$('wb-palette').append(themePaints);
for(const name of ['ink','accent','red','orange','yellow','green','teal','blue','purple','magenta','gray']){const b=document.createElement('button');b.dataset.color=name;b.setAttribute('aria-label',`${name} color`);b.title=`${name} color`;b.setAttribute('aria-pressed',String(color===name));b.onclick=()=>{color=name;change(()=>{for(const s of items.filter(s=>selected.has(s.id)&&!itemLocked(s))){s.color=name;s.author='Human';}});for(const button of $('wb-palette').querySelectorAll('button'))button.setAttribute('aria-pressed',String(button===b));};if(name==='ink'||name==='accent'){const swatch=document.createElement('span');swatch.className='wb-swatch';swatch.setAttribute('aria-hidden','true');b.append(swatch,name==='ink'?'Ink':'Accent');themePaints.append(b);}else $('wb-palette').append(b);}
const renderWarning=document.createElement('p');renderWarning.className='wb-render-warning';renderWarning.setAttribute('role','status');renderWarning.hidden=true;stage.before(renderWarning);
const fillControl=document.createElement('select');fillControl.id='wb-fill';fillControl.setAttribute('aria-label','Shape fill');fillControl.append(new Option('Default','default'),new Option('None','none'),new Option('Soft tint','soft'));const fillLabel=document.createElement('label');fillLabel.className='wb-fill';fillLabel.append('Fill ',fillControl);$('wb-palette').after(fillLabel);fillControl.onchange=()=>{fill=fillControl.value as typeof fill;change(()=>{for(const s of items.filter(s=>selected.has(s.id)&&!itemLocked(s)&&fillable(s.kind))){if(fill==='default')delete s.fill;else s.fill=fill;s.author='Human';}});};
const containerPanel=document.createElement('div');containerPanel.className='wb-container-options';fillLabel.after(containerPanel);
function containerButton(label:string,fn:()=>void){const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=fn;containerPanel.append(b);return b;}
function arrangeTargets(){
 const nested=new Set(items.filter(s=>selected.has(s.id)).flatMap(s=>s.members||[]));
 return items.filter(s=>selected.has(s.id)&&!nested.has(s.id)&&!geometryLocked(s)&&
  !s.from&&!s.to&&!items.some(m=>s.members?.includes(m.id)&&geometryLocked(m)));
}
function arrange(axis:'x'|'y',mode:number){
 const size=axis==='x'?'w':'h';
 const boxes=arrangeTargets().map(s=>{
  const offsets=s.points?.length?s.points.map(p=>p[axis]):[0,s[size]];
  const min=Math.min(...offsets);
  return {s,start:s[axis]+min,length:Math.max(...offsets)-min};
 }).sort((a,b)=>a.start-b.start);
 if(boxes.length<(mode===2?3:2))return;
 const low=boxes[0].start,high=Math.max(...boxes.map(b=>b.start+b.length));
 const gap=(high-low-boxes.reduce((n,b)=>n+b.length,0))/(boxes.length-1);
 let cursor=low;
 change(()=>{
  for(const {s,start,length} of boxes){
   const delta=(mode===2?cursor:low+(high-low-length)*mode)-start;
   for(const member of items)if(member===s||s.members?.includes(member.id)){
    member[axis]+=delta;
    if(delta)member.author='Human';
   }
   cursor+=length+gap;
  }
 });
}
const alignment=document.createElement('select');
alignment.setAttribute('aria-label','Arrange selection');
alignment.append(new Option('Arrange…',''));
for(const label of ['Align left','Center horizontally','Align right','Distribute horizontally','Align top','Center vertically','Align bottom','Distribute vertically'])alignment.append(new Option(label));
alignment.onchange=()=>{
 const n=alignment.selectedIndex-1;alignment.selectedIndex=0;
 if(n>=0)arrange(n<4?'x':'y',[0,.5,1,2][n%4]);
};
containerPanel.append(alignment);
const importButton=containerButton('Import diagram',()=>{
 const boardId=shared?.current?.id;
 const dialog=document.createElement('dialog');dialog.className='wb-container-dialog wb-import';dialog.setAttribute('aria-label','Import diagram');
 const hint=document.createElement('p');hint.textContent='Append Excalidraw shapes or a Mermaid flowchart below this drawing. Up to 1 MiB. Styles and routes may change.';
 const file=document.createElement('input');file.type='file';file.accept='.excalidraw,.json,.mmd,.mermaid,.txt';
 const source=document.createElement('textarea');source.placeholder='flowchart LR\nA[Client] -->|request| B[Server]';source.setAttribute('aria-label','Diagram source');source.rows=9;
 const error=document.createElement('p');error.setAttribute('role','alert');
 const submit=document.createElement('button');submit.textContent='Append diagram';
 const cancel=document.createElement('button');cancel.textContent='Cancel';cancel.onclick=()=>dialog.close();
 file.onchange=async()=>{
  const f=file.files?.[0];if(!f)return;
  error.textContent='';submit.disabled=true;source.value='';
  try{if(f.size>1048576)throw Error('Maximum input is 1 MiB');source.value=await f.text();}
  catch(e){error.textContent=String(e);}
  finally{submit.disabled=false;}
 };
 submit.onclick=()=>{
  try{
   if(boardId!==shared?.current?.id||sharedMode&&!shared?.canEdit())throw Error('Reopen the intended editable board first.');
   const b=drawingBounds(items);
   const added=importDrawing(source.value,items.length?b.y+b.h+40:40);
   if(!validItems(added)||items.length+added.length>300||new TextEncoder().encode(JSON.stringify([...items,...added])).length+added.length*200>1048576)throw Error('Diagram exceeds board limits or contains invalid elements.');
   setTool('select');
   change(()=>{items.push(...added);selected=new Set(added.map(s=>s.id));});
   fit();dialog.close();
  }catch(e){error.textContent=String(e);}
 };
 const title=document.createElement('h2');title.textContent='Import diagram';
 submit.className='ui-button ui-primary';
 panel(dialog,title,[hint,dialogField('File',file),dialogField('Diagram source',source),error],cancel,[cancel,submit]);document.body.append(dialog);dialog.onclose=()=>dialog.remove();dialog.showModal();source.focus();
});
const newFrame=containerButton('Frame selection',()=>containerDialog('frame'));
const newGroup=containerButton('Group selection',()=>containerDialog('group'));
const editContainer=containerButton('Edit container',()=>{const item=items.find(s=>selected.has(s.id)&&!itemLocked(s)&&isContainer(s));if(item)containerDialog(item.kind as 'frame'|'group',item);});
function containerDialog(kind:'frame'|'group',item?:Item){
 if(sharedMode&&!shared?.canEdit())return;
 const dialog=document.createElement('dialog');dialog.className='wb-container-dialog';dialog.setAttribute('aria-label',item?'Edit container':'Create '+kind);
 const form=document.createElement('form');const name=document.createElement('input');name.required=true;name.maxLength=120;name.value=item?.text|| (kind==='frame'?'Frame':'Group');name.setAttribute('aria-label','Container title');
 const choices=document.createElement('fieldset');const legend=document.createElement('legend');legend.textContent='Members';choices.append(legend);
 const selectedIds=new Set(item?.members||selected),options=new Map<string,HTMLInputElement>();
 for(const s of items.filter(s=>!isContainer(s))){
  const label=document.createElement('label'),box=document.createElement('input');box.type='checkbox';box.checked=selectedIds.has(s.id);options.set(s.id,box);
  label.append(box,(`${s.kind} · ${s.text||s.id.slice(0,8)}`).slice(0,130));choices.append(label);
 }
 const save=document.createElement('button');save.type='submit';save.textContent='Save container';
 const cancel=document.createElement('button');cancel.type='button';cancel.textContent='Cancel';cancel.onclick=()=>dialog.close();
 const note=document.createElement('p');note.setAttribute('role','status');
 const heading=document.createElement('h2');heading.textContent=dialog.getAttribute('aria-label');
 save.className='ui-button ui-primary';
 panel(dialog,heading,[dialogField('Container title',name),choices,note],cancel,[cancel,save],'form',form);document.body.append(dialog);dialog.onclose=()=>dialog.remove();
 form.onsubmit=e=>{
  e.preventDefault();if(sharedMode&&!shared?.canEdit()){note.textContent='The board changed. Reopen this editor.';return;}
  if(item&&(item.locked||!items.includes(item))){note.textContent='This container changed. Reopen the editor.';return;}
  const title=name.value.trim(),members=items.filter(s=>options.get(s.id)?.checked);
  if(!title||!members.length){note.textContent='Enter a title and select at least one member.';return;}
  if(!item&&items.length>=300){note.textContent='This board is at its object limit.';return;}
  change(()=>{
   const routed=members.map(s=>{if(s.kind!=='arrow')return s;const [a,b]=ends(s);return {...s,x:a.x,y:a.y,w:b.x-a.x,h:b.y-a.y,from:undefined,to:undefined};});
   const bounds=drawingBounds(routed);
   const next=item||make(kind,bounds.x,bounds.y-24,bounds.w,bounds.h+24,title);
   Object.assign(next,{x:bounds.x,y:bounds.y-24,w:bounds.w,h:bounds.h+24,text:title,members:members.map(s=>s.id),author:'Human'});
   if(!item)items.push(next);
   selected=new Set([next.id]);
  });dialog.close();
 };
 dialog.showModal();name.focus();
}
const stylePanel=document.createElement('div');stylePanel.className='wb-style-options';fillLabel.after(stylePanel);
const styleControls:Array<{key:keyof DrawingStyle;control:HTMLSelectElement}>=[];
function styleOption<K extends keyof DrawingStyle>(key:K,title:string,choices:[string,DrawingStyle[K]][]){
 const select=document.createElement('select');select.setAttribute('aria-label',title);
 select.add(new Option('Default',''));
 choices.forEach(([label,value])=>select.add(new Option(label,String(value))));
 const label=document.createElement('label');label.append(title+' ',select);stylePanel.append(label);
 styleControls.push({key,control:select});
 select.onchange=()=>{
  const value=choices.find(([,v])=>String(v)===select.value)?.[1];
  if(value===undefined)delete styleDefaults[key];else styleDefaults[key]=value;
  change(()=>{for(const item of items.filter(s=>selected.has(s.id)&&!itemLocked(s)&&supportsStyle(key,s.kind)&&(key!=='from_port'||s.from)&&(key!=='to_port'||s.to))){
   if(value===undefined)delete item[key];else Object.assign(item,{[key]:value});
  }});
 };
}
const shapesSelect=document.createElement('select');shapesSelect.setAttribute('aria-label','Diagram shape');
shapesSelect.add(new Option('Choose shape',''));
for(const kind of ['cylinder','cloud','document','person'] as const)shapesSelect.add(new Option(kind[0].toUpperCase()+kind.slice(1),kind));
const shapesLabel=document.createElement('label');shapesLabel.append('Diagram shape ',shapesSelect);stylePanel.append(shapesLabel);
shapesSelect.onchange=()=>{if(shapesSelect.value)setTool(shapesSelect.value as DiagramShape);shapesSelect.value='';};
styleOption('routing','Arrow routing',[['Straight','straight'],['Elbow','elbow']]);
const ports:[string,DrawingStyle['from_port']][]=[['Top','top'],['Bottom','bottom'],['Left','left'],['Right','right']];
styleOption('from_port','Source attachment',ports);
styleOption('to_port','Destination attachment',ports);
const lockSelection=containerButton('Lock selection',()=>change(()=>{
 const targets=items.filter(s=>selected.has(s.id)&&!lockedByContainer(s.id));const lock=targets.some(s=>!s.locked);
 for(const s of targets){if(lock)s.locked=true;else delete s.locked;}
}));
function moveLayer(front:boolean){change(()=>{
 const current=drawingOrder(items),chosen=current.filter(s=>selected.has(s.id)&&!itemLocked(s));
 if(!chosen.length)return;
 const min=Math.min(0,...items.map(s=>s.layer||0)),max=Math.max(0,...items.map(s=>s.layer||0));
 if(front&&max+chosen.length>2147483647||!front&&min-chosen.length< -2147483648)return;
 chosen.forEach((s,i)=>s.layer=(front?max+1:min-chosen.length)+i);
});}
const bringFront=containerButton('Bring to front',()=>moveLayer(true));
const sendBack=containerButton('Send to back',()=>moveLayer(false));
styleOption('line_style','Line style',[['Solid','solid'],['Dashed','dashed'],['Dotted','dotted']]);
styleOption('line_weight','Line weight',[['Thin','thin'],['Normal','normal'],['Bold','bold']]);
styleOption('corner_radius','Rectangle corners',[['Square',0],['Rounded',14],['Very rounded',28]]);
styleOption('arrowheads','Arrowheads',[['None','none'],['Start','start'],['End','end'],['Both','both']]);
styleOption('parallel','Parallel arrows',[['Offset',true],['Overlap',false]]);
styleOption('text_size','Text size',[['Small','small'],['Body','body'],['Heading','heading']]);
styleOption('bold','Text weight',[['Regular',false],['Bold',true]]);
const editorDots=document.querySelector<HTMLInputElement>('#wb-editor-dots');
if(editorDots){
 const preference='cc.whiteboard.editorDots';
 try{editorDots.checked=localStorage.getItem(preference)==='true';}catch{editorDots.checked=false;}
 editorDots.onchange=()=>{
  try{localStorage.setItem(preference,String(editorDots.checked));}catch{/* Keep this view usable without storage. */}
  schedule();
 };
}
$('wb-clean').onchange=()=>{clean=$<HTMLInputElement>('wb-clean').checked;change(()=>{for(const s of items.filter(s=>selected.has(s.id)&&!itemLocked(s))){s.clean=clean;s.author='Human';}});};
$('wb-undo').onclick=()=>history(true);$('wb-redo').onclick=()=>history(false);$('wb-delete').onclick=removeSelected;$('wb-duplicate').onclick=duplicate;$('wb-fit').onclick=fit;$('wb-zoom-in').onclick=()=>zoom(1.2);$('wb-zoom-out').onclick=()=>zoom(1/1.2);
function seed(){color='ink';clean=false;const a=make('rectangle',40,90,190,95,'Human'),b=make('rectangle',350,90,205,95,'Whiteboard'),c=make('rectangle',675,90,190,95,'Rust backend'),d=make('rectangle',350,335,205,95,'Coordinator');b.color='accent';c.color='blue';d.color='magenta';const edge=(from:Item,to:Item)=>({...make('arrow',center(from).x,center(from).y,center(to).x-center(from).x,center(to).y-center(from).y),from:from.id,to:to.id,color:'accent'});const sticky=make('sticky',665,310,215,150,'Start with the idea.\nKeep the system simple.');sticky.color='yellow';items=[edge(a,b),edge(b,c),edge(d,b),a,b,c,d,sticky,make('text',135,220,180,55,'draw + discuss'),make('text',375,225,180,55,'read + sketch')];selected.clear();}
$('wb-reset').onclick=async()=>{if(!await confirmAction('Replace this local sketch with the demo? You can undo this.', 'Reset sketch','Replace sketch?'))return;change(seed);fit();};
$('wb-agent-toggle').onclick=()=>{const section=$('wb-agent');section.hidden=!section.hidden;$('wb-agent-toggle').setAttribute('aria-expanded',String(!section.hidden));};
$('wb-add-flow').onclick=()=>{change(()=>{const y=Math.max(0,...items.map(s=>s.y+Math.abs(s.h)))+110;const flow=['Describe the idea','Lay out the pieces','Discuss + refine'].map((text,i)=>({...make('rectangle',70+i*290,y,205,90,text,'Coordinator (demo)'),color:'magenta'}));const edges=flow.slice(0,-1).map((s,i)=>({...make('arrow',s.x+s.w,s.y+s.h/2,85,0,'','Coordinator (demo)'),from:s.id,to:flow[i+1].id,color:'magenta'}));items.push(...edges,...flow);selected=new Set(flow.map(s=>s.id));});fit();};
function sceneJSON(){return JSON.stringify(sharedMode?{type:'cc-whiteboard',version:1,local_draft:true,scene:{...shared?.current,elements:items}}:{type:'cc-whiteboard-prototype',version:1,items},null,2);}
function download(blob:Blob,name:string){const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
$('wb-copy').onclick=()=>{if(!navigator.clipboard){$('wb-save').textContent='Clipboard unavailable. Use Export → JSON instead.';return;}void navigator.clipboard.writeText(sceneJSON()).then(()=>{$('wb-save').textContent='Scene JSON copied.';}).catch(()=>{$('wb-save').textContent='Clipboard unavailable. Use Export → JSON instead.';});};
let exportFont:Promise<string>|undefined;
function exportDimensions(bounds:ReturnType<typeof drawingBounds>){
 const size=exportSize(bounds,1,16_000_000);
 $('wb-export-status').textContent=size.requested
  ? `Full drawing scaled to ${size.width} × ${size.height} px (${Number((size.scale*100).toFixed(1))}%) to fit the 16 MP and 8,192 px side limits. JSON keeps original coordinates.`
  : '';
 return size;
}
async function exportSVG(){
 finishText();
 const frozen=copy(items),colors={...drawingPalette()},b=drawingBounds(frozen);
 const {width,height,scale}=exportDimensions(b);
 const needsFont=frozen.some(s=>s.text&&s.kind!=='freehand');if(needsFont)exportFont??=fetch('/fonts/LiberationSans-Regular.ttf',{signal:AbortSignal.timeout(10000)}).then(async response=>{if(!response.ok)throw Error('Export font unavailable');const bytes=new Uint8Array(await response.arrayBuffer());if(bytes.length>512*1024)throw Error('Export font exceeds budget');let value='';for(let i=0;i<bytes.length;i+=8192)value+=String.fromCharCode(...bytes.slice(i,i+8192));return btoa(value);}).catch(error=>{exportFont=undefined;throw error;});const font=needsFont?await exportFont:undefined;const boldFont=frozen.some(s=>s.text&&s.bold)?await fetch('/fonts/LiberationSans-Bold.ttf',{signal:AbortSignal.timeout(10000)}).then(async response=>{if(!response.ok)throw Error('Bold font unavailable');const bytes=new Uint8Array(await response.arrayBuffer());if(bytes.length>512*1024)throw Error('Export font exceeds budget');let value='';for(let i=0;i<bytes.length;i+=8192)value+=String.fromCharCode(...bytes.slice(i,i+8192));return btoa(value);}):undefined;const images:Record<string,string>={};let imageBytes=0;for(const item of frozen){if(!item.image||images[item.image.id])continue;if(!shared)throw Error('Shared image source unavailable');const response=await fetch(shared.imageURL(item.image),{cache:'no-store',signal:AbortSignal.timeout(10000)});if(!response.ok)throw Error('Stored image unavailable');const bytes=new Uint8Array(await response.arrayBuffer());imageBytes+=bytes.length;if(imageBytes>4*1024*1024)throw Error('Export images exceed 4 MiB; use a smaller board.');let data='';for(let i=0;i<bytes.length;i+=8192)data+=String.fromCharCode(...bytes.slice(i,i+8192));images[item.image.id]='data:image/png;base64,'+btoa(data);}return{markup:sceneSVG(rough.generator(),frozen,colors,b,scale,font,images,boldFont),w:width,h:height};
}
const exportDialog=$<HTMLDialogElement>('wb-export-dialog');$('wb-export').onclick=()=>{finishText();exportDialog.showModal();try{exportDimensions(drawingBounds(items));}catch(e){$('wb-export-status').textContent=String(e);}};exportDialog.querySelector('header')!.append(dialogClose(()=>exportDialog.close()));
$('wb-json').onclick=()=>download(new Blob([sceneJSON()],{type:'application/json'}),(sharedMode?'whiteboard':'whiteboard-prototype')+'.json');
$('wb-svg').onclick=()=>{void exportSVG().then(result=>download(new Blob([result.markup],{type:'image/svg+xml'}),(sharedMode?'whiteboard':'whiteboard-prototype')+'.svg')).catch(error=>{$('wb-export-status').textContent=String(error);});};
$('wb-png').onclick=()=>{void(async()=>{try{const{markup,w,h}=await exportSVG(),blob=new Blob([markup],{type:'image/svg+xml'}),url=URL.createObjectURL(blob);try{const image=new Image();image.src=url;await image.decode();const canvas=document.createElement('canvas');canvas.width=Math.ceil(w);canvas.height=Math.ceil(h);canvas.getContext('2d')!.drawImage(image,0,0);const png=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(Error('PNG export unavailable')),'image/png'));download(png,(sharedMode?'whiteboard':'whiteboard-prototype')+'.png');}finally{URL.revokeObjectURL(url);}}catch(e){$('wb-export-status').textContent=String(e);}})();};
function validItems(value:unknown):value is Item[]{if(!Array.isArray(value)||value.length>300)return false;const ids=new Set<string>();for(const s of value){if(!s||typeof s.id!=='string'||ids.has(s.id)||s.id.length>64||!['rectangle','ellipse','diamond','sticky','text','arrow','freehand','image','frame','group','cylinder','cloud','document','person'].includes(s.kind)||(typeof s.color!=='string'||s.color.length>80||/[\x00-\x1f\x7f]/.test(s.color))||typeof s.text!=='string'||new TextEncoder().encode(s.text).length>4800||typeof s.author!=='string'||s.author.length>80||[s.from,s.to].some(v=>v!==undefined&&(typeof v!=='string'||v.length>64))||![s.x,s.y,s.w,s.h,s.seed].every(n=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<=100000)||s.points&&(!Array.isArray(s.points)||s.points.length>1500||!s.points.every((p:Point)=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&Math.abs(p.x)<=100000&&Math.abs(p.y)<=100000)))return false;if((s.layer!==undefined&&(!Number.isInteger(s.layer)||Math.abs(s.layer)>2147483648))||(s.locked!==undefined&&typeof s.locked!=='boolean')||[s.from_port,s.to_port].some(v=>v!==undefined&&!['top','bottom','left','right'].includes(v)))return false;if(s.members!==undefined&&(!Array.isArray(s.members)||s.members.length>299||s.members.some((v:unknown)=>typeof v!=='string'||v.length>64)))return false;if(s.kind==='image'&&(!s.image||!/^[a-f0-9]{64}$/.test(s.image.id)||!Number.isInteger(s.image.width)||!Number.isInteger(s.image.height)||s.image.width<1||s.image.height<1||s.image.width>8192||s.image.height>8192||s.image.width*s.image.height>8000000))return false;if(s.fill!==undefined&&(typeof s.fill!=='string'||s.fill.length>80||/[\x00-\x1f\x7f]/.test(s.fill)))return false;ids.add(s.id);}return true;}
function load(){try{const raw=localStorage.getItem(key);if(!raw||raw.length>1000000)return false;const data=JSON.parse(raw);if(data.version!==1||!validItems(data.items))return false;items=data.items;return true;}catch{return false;}}
function paintSwatches(){const style=getComputedStyle(document.documentElement);for(const b of $('wb-palette').querySelectorAll<HTMLButtonElement>('button')){const token=`--cc-wb-${b.dataset.color}`,value=style.getPropertyValue(token).trim();const paint=b.querySelector<HTMLElement>('.wb-swatch')||b;paint.style.backgroundColor=/^#[0-9a-f]{6}$/i.test(value)?`var(${token})`:palette(b.dataset.color!);}}
initializeThemes();onThemeChange(()=>{paintSwatches();schedule();});paintSwatches();
if(!sharedMode&&!load()){seed();save();}if(matchMedia('(max-width:760px)').matches)$<HTMLDetailsElement>('wb-inspector').open=false;
new ResizeObserver(()=>schedule()).observe(stage);setTool('select');requestAnimationFrame(fit);

if(sharedMode){
 document.body.classList.toggle('wb-embedded',new URLSearchParams(location.search).has('embedded'));document.title='Whiteboard · Command Center';$('wb-agent-toggle').textContent='Scene description ↗';$('wb-add-flow').hidden=true;document.querySelector('#wb-agent p')!.textContent='Live semantic scene for the coordinator. Element IDs and revisions are available through the shared REST API.';
 shared=new WhiteboardSync(()=>items,(next,reset)=>{if(!validItems(next))throw Error('Invalid or oversized local scene; the previous drawing was kept.');items=structuredClone(next);if(reset){selected.clear();undo.length=redo.length=0;}schedule();},()=>!!gesture||!!editor,()=>requestAnimationFrame(fit));
}

// Clipboard images belong to the active canvas, never a text editor or dialog.
async function placeImage(file:File,at:Point){
 if(!shared){$('wb-save').textContent='Image paste/drop is available on shared whiteboards.';return;}
 try{finishText();const image=await shared.uploadImage(file);const scale=Math.min(1,640/image.width,480/image.height);change(()=>{const item={...make('image',at.x,at.y,image.width*scale,image.height*scale),image};items.push(item);selected=new Set([item.id]);});}catch(error){$('wb-save').textContent=String(error);shared.label.textContent=String(error);}
}
document.addEventListener('paste',event=>{if(inputTarget(event.target)||editor||!sharedMode)return;const files=Array.from(event.clipboardData?.files||[]);if(!files.length)return;event.preventDefault();if(files.length!==1){$('wb-save').textContent='Paste one image at a time.';return;}void placeImage(files[0],scene({x:svg.clientWidth/2,y:svg.clientHeight/2}));});
stage.addEventListener('dragover',event=>{if(event.dataTransfer?.types.includes('Files')){event.preventDefault();event.dataTransfer.dropEffect='copy';}});
stage.addEventListener('drop',event=>{if(!event.dataTransfer?.files.length){if(event.dataTransfer?.types.includes('text/uri-list')){event.preventDefault();$('wb-save').textContent='Drop an image file; URL drops are not fetched.';}return;}event.preventDefault();if(inputTarget(event.target)||editor)return;const files=Array.from(event.dataTransfer.files);if(files.length!==1){$('wb-save').textContent='Drop one image at a time.';return;}void placeImage(files[0],scene(point(event)));});
