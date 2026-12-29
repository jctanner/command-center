import {test,expect} from '@playwright/test';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {spawn,type ChildProcess} from 'node:child_process';import {createServer} from 'node:net';
let dir:string,base:string,backend:ChildProcess;
test.beforeAll(async()=>{dir=mkdtempSync(join(tmpdir(),'cc-background-'));const config=join(dir,'config.toml');writeFileSync(config,'hosts = []\n');const s=createServer();const port=await new Promise<number>(r=>s.listen(0,'127.0.0.1',()=>r((s.address() as {port:number}).port)));await new Promise<void>(r=>s.close(()=>r()));base=`http://127.0.0.1:${port}`;backend=spawn(resolve(process.env.CC_BINARY||'../target/release/command-center'),['--listen',base.slice(7),'--config',config,'--web-dir',resolve(process.env.CC_WEB_DIR||'dist-next')],{stdio:'ignore'});await expect.poll(async()=>{try{return(await fetch(base+'/api/v1/health')).status}catch{return 0}}).toBe(200);});
test.afterAll(async()=>{if(backend&&backend.exitCode===null){const exit=new Promise<void>(r=>backend.once('exit',()=>r()));backend.kill('SIGTERM');await exit;}if(dir)rmSync(dir,{recursive:true,force:true});});



import {randomUUID} from 'node:crypto';
async function api(path:string,body?:unknown){const r=await fetch(base+'/api/v1/'+path,body?{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify(body)}:{});expect(r.ok,await r.clone().text()).toBe(true);return r.json();}
for(const theme of ['dark','light'])test(`server SVG matches canvas geometry and PNG raster in ${theme}`,async({page})=>{
 const board=await api('whiteboards',{id:randomUUID(),name:'Renderer parity'});const shapes=['rectangle','ellipse','diamond','sticky','text','freehand','cylinder','cloud','document','person'].map((kind,i)=>({id:randomUUID(),kind,x:60+(i%3)*260,y:80+Math.floor(i/3)*200,w:190,h:105,text:kind==='freehand'?'':kind+' & <literal>',color:['ink','accent','blue','yellow','magenta','accent','teal','orange','purple','green'][i],clean:i===2,seed:i+7,...i===7?{layer:-2}:{},...kind==='freehand'?{points:[{x:-20,y:-10},{x:50,y:70},{x:190,y:15}]}:{}}));const arrow={id:randomUUID(),kind:'arrow',x:250,y:130,w:70,h:0,text:'',color:'magenta',clean:false,seed:12,from:shapes[0].id,to:shapes[1].id};const elbow={...arrow,id:randomUUID(),to:shapes[2].id,routing:'elbow',from_port:'right',to_port:'left',text:'Around obstacle',layer:2};const scene=await api('whiteboards/'+board.id+'/operations',{operation_id:randomUUID(),actor:'Renderer fixture',upserts:[...shapes,arrow,elbow].map(({id,...element})=>({id,expected_revision:null,element}))});
 await page.goto(base+'/#/whiteboard');const frame=page.frameLocator('#whiteboard-frame');await expect(frame.getByLabel('Whiteboard',{exact:true})).toHaveValue(board.id);const palette=theme==='light'?'catppuccin-latte':'command-center';await page.locator('header select[data-theme-selector]').selectOption(palette);await expect(frame.locator('html')).toHaveAttribute('data-theme',palette);await frame.locator('#wb-canvas').evaluate(async()=>{await document.fonts.ready;});
 const extract=(doc:Document|Element)=>[...doc.querySelectorAll('g[data-element-id]')].map(g=>({id:g.getAttribute('data-element-id'),paths:[...g.querySelectorAll('path')].map(p=>['d','fill','stroke','stroke-width'].map(a=>p.getAttribute(a))),text:[...g.querySelectorAll('tspan')].map(t=>[t.textContent,t.getAttribute('x'),t.getAttribute('y')])}));
 const canvas=await frame.locator('#wb-world').evaluate(extract);const exported=await api('whiteboards/'+board.id+'/export',{id:randomUUID(),revision:scene.revision,scope:{kind:'board'},theme,scale:1});expect(exported.state).toBe('ready');const svg=await(await fetch(base+exported.artifacts.svg.url)).text();const png=Buffer.from(await(await fetch(base+exported.artifacts.png.url)).arrayBuffer());writeFileSync(`../test-results/whiteboard-export-${theme}.png`,png);
 const remote=await page.evaluate(({svg})=>{const doc=new DOMParser().parseFromString(svg,'image/svg+xml');return [...doc.querySelectorAll('g[data-element-id]')].map(g=>({id:g.getAttribute('data-element-id'),paths:[...g.querySelectorAll('path')].map(p=>['d','fill','stroke','stroke-width'].map(a=>p.getAttribute(a))),text:[...g.querySelectorAll('tspan')].map(t=>[t.textContent,t.getAttribute('x'),t.getAttribute('y')])}));},{svg});expect(remote).toEqual(canvas);
 const raster=await page.evaluate(async({svg,url,width,height})=>{const svgUrl=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));try{const a=new Image(),b=new Image();a.src=svgUrl;b.src=url;await Promise.all([a.decode(),b.decode()]);const pixels=(image:HTMLImageElement)=>{const c=document.createElement('canvas');c.width=width;c.height=height;const ctx=c.getContext('2d')!;ctx.drawImage(image,0,0);return ctx.getImageData(0,0,width,height).data;};const x=pixels(a),y=pixels(b);let error=0,count=0;for(let i=0;i<x.length;i+=4){if([0,1,2].some(k=>Math.abs(x[i+k]-x[k])>20||Math.abs(y[i+k]-y[k])>20)){count++;for(let k=0;k<3;k++)error+=Math.abs(x[i+k]-y[i+k]);}}return{foreground:count,mean:count?error/(count*3):1000};}finally{URL.revokeObjectURL(svgUrl);}},{svg,url:base+exported.artifacts.png.url,width:exported.width,height:exported.height});expect(raster.foreground).toBeGreaterThan(1000);expect(raster.mean).toBeLessThan(60);
});

test('CC-256 fits a 221-element drawing including labels outside shape bounds',async({page})=>{
 const board=await api('whiteboards',{id:randomUUID(),name:'Large comparison fixture'});
 const counts={rectangle:84,text:53,arrow:45,cylinder:21,sticky:8,frame:4,person:3,cloud:1,document:1,freehand:1};
 const kinds=Object.entries(counts).flatMap(([kind,n])=>Array<string>(n).fill(kind));
 const elements=kinds.map((kind,i)=>({
  id:randomUUID(),kind,x:200+(i%17)*320,y:-750+Math.floor(i/17)*270,w:210,h:100,
  text:kind==='freehand'?'':'Fixture '+i,seed:i+1,clean:i%3===0,color:'blue',
  ...kind==='frame'?{members:[]}:{},
  ...kind==='freehand'?{points:[{x:0,y:0},{x:30,y:70},{x:200,y:20}]}:{}
 }));
 // At 0.5 the shapes alone fit. Two long labels push the rounded area over 8 MP.
 Object.assign(elements[0],{x:-30,y:-1080});
 Object.assign(elements[1],{x:6563.80655,y:3150});
 Object.assign(elements.find(e=>e.kind==='text')!,{x:0,y:50,w:1900,text:'A'.repeat(128)});
 Object.assign(elements.find(e=>e.kind==='sticky')!,{x:5703.80655,w:1000,text:'B'.repeat(112)});
 const path='whiteboards/'+board.id;
 const scene=await api(path+'/operations',{operation_id:randomUUID(),actor:'Fixture',
  upserts:elements.map(({id,...element})=>({id,expected_revision:null,element}))});
 const render=(scale:number)=>api(path+'/export',{id:randomUUID(),revision:scene.revision,scope:{kind:'board'},theme:'light',scale});
 const failed=await render(0.5);
 expect(failed.state).toBe('failed');
 expect(failed.error).toContain('8442973 pixels');
 expect(failed.error).toContain('Use scale 0.486');
 expect(failed.artifacts).toEqual({});
 const fitted=await render(0.486);
 expect(fitted.state).toBe('ready');
 expect([fitted.width,fitted.height]).toEqual([3749,2128]);
 const svg=await (await fetch(base+fitted.artifacts.svg.url)).text();
 expect(svg.match(/data-element-id=/g)).toHaveLength(221);
 await page.goto(base+'/whiteboard.html');
 await page.getByLabel('Whiteboard',{exact:true}).selectOption(board.id);
 await expect(page.locator('#wb-world g[data-element-id]')).toHaveCount(221);
 await page.locator('#wb-export').click();
 const message=page.locator('#wb-export-status');
 await expect(message).toContainText('Full drawing scaled');
 const promised=page.waitForEvent('download');
 await page.locator('#wb-png').click();
 const png=readFileSync(await (await promised).path());
 const w=png.readUInt32BE(16),h=png.readUInt32BE(20);
 expect(w*h).toBeLessThanOrEqual(16_000_000);
 expect(w*h).toBeGreaterThan(15_900_000);
 await expect(message).toContainText(w+' × '+h);
});
