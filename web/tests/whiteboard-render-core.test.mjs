import assert from 'node:assert/strict';
import rough from 'roughjs';
import {drawingGeometry,drawingColor,drawingSoft} from '../src/whiteboard-render-core.js';
const shape={kind:'rectangle',x:0,y:0,w:100,h:80,color:'future-color',fill:'soft',seed:1,text:'',clean:true};
for(const palette of [undefined,null,{}, {mode:'light',foreground:''}, {foreground:'#123456',red:'not-a-color',red_soft:'url(https://example.org)'}]){
 const drawing=drawingGeometry(rough.generator(),shape,[shape],palette);assert(drawing.paths.length);assert(drawing.paths.some(p=>p.stroke===drawingColor(palette,shape.color)));for(const p of drawing.paths){assert.match(p.stroke,/^(none|#[0-9a-f]{6})$/i);assert.match(p.fill,/^(none|#[0-9a-f]{6})$/i);}assert.match(drawingColor(palette,'red'),/^#[0-9a-f]{6}$/i);assert.match(drawingSoft(palette,'red'),/^#[0-9a-f]{6}$/i);
}
assert.equal(drawingColor({foreground:'#123456',accent:'#abcdef'},'unsupported'),'#123456');console.log('Missing/invalid palette and unknown paint fallback pass');

const pairA={...shape,id:'a',color:'ink'},pairB={...shape,id:'b',x:220,color:'ink'};
const arrow={id:'ar1',from:'a',to:'b',kind:'arrow',x:50,y:40,w:220,h:0,seed:8,clean:true,color:'ink',text:'Request',arrowheads:'none',parallel:true,line_weight:'bold',line_style:'dashed',text_size:'heading',bold:true};
const reply={...arrow,id:'ar2',from:'b',to:'a',text:'Response',arrowheads:'both'};
const items=[pairA,pairB,arrow,reply], palette={mode:'light',background:'#ffffff',foreground:'#1f2937'};
const forward=drawingGeometry(rough.generator(),arrow,items,palette),back=drawingGeometry(rough.generator(),reply,items,palette);
assert.notEqual(forward.label.y,back.label.y);
assert(forward.paths.every(p=>p.dash==='9 6'));
assert(back.paths.length>forward.paths.length);
assert.equal(forward.label.fontSize,24);assert.equal(forward.label.bold,true);
const old={...arrow,parallel:undefined,arrowheads:undefined,line_style:undefined,line_weight:undefined,text_size:undefined,bold:undefined};
assert(drawingGeometry(rough.generator(),old,[pairA,pairB,old],palette).paths.every(p=>!p.dash));

const {drawingRoute,drawingOrder,sceneSVG}=await import('../src/whiteboard-render-core.js');
const barrier={...shape,id:'secret-obstacle',x:140,y:10,w:70,h:60,text:'Outside selection'};
const routed={...arrow,routing:'elbow',from_port:'right',to_port:'left',parallel:false};
const layout=[pairA,{...pairB,x:290},barrier,routed];
const route=drawingRoute(routed,layout);
assert.deepEqual(route[0],{x:100,y:40});
assert.deepEqual(route.at(-1),{x:290,y:40});
assert(route.some(p=>p.y<10||p.y>70),'route should go above or below the barrier');
for(let i=1;i<route.length;i++)assert(route[i].x===route[i-1].x||route[i].y===route[i-1].y);
const cropped=sceneSVG(rough.generator(),[{...routed,from:undefined,to:undefined}],palette,null,1,undefined,{},undefined,layout);
assert(!cropped.includes(barrier.id));assert(!cropped.includes(barrier.text));
assert(cropped.includes('Request'));
assert.deepEqual(drawingOrder([{...pairA,layer:5},pairB,{...barrier,layer:-5}]).map(s=>s.id),[barrier.id,pairB.id,pairA.id]);
for(const kind of ['cylinder','cloud','document','person']){
 const s={...shape,kind,text:kind};const paint=drawingGeometry(rough.generator(),s,[s],palette);
 assert(paint.paths.length);assert.equal(paint.label.lines[0],kind);
}

const {exportSize}=await import('../src/whiteboard-render-core.js');
assert.deepEqual(exportSize({w:4000,h:4000},1,16e6),{width:4000,height:4000,scale:1});
const narrow=exportSize({w:20000,h:120},1,16e6);
assert(narrow.width<=8192&&narrow.height===Math.ceil(120*narrow.scale));
const rounded=exportSize({w:4000.01,h:3999.99},1,16e6);
assert(rounded.scale<1&&rounded.width*rounded.height<=16e6);
assert.deepEqual(exportSize({w:7713.80655,h:4378},0.5,8e6),{
 width:3749,height:2128,scale:0.486,requested:{width:3857,height:2189}
});
