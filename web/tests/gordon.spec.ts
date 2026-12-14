import {test,expect} from '@playwright/test';
import {resolve} from 'node:path';
import {projectOrbit} from '../src/gordon';

test('oppositely inclined tracks can cross on screen while separated in depth',()=>{
 const orbit={width:.25,height:0,yaw:0,pitch:Math.PI/4,depth:0,velocity:.05};
 const near=projectOrbit(orbit,Math.PI/2,0,400,300);
 const far=projectOrbit({...orbit,pitch:-orbit.pitch},Math.PI/2,0,400,300);
 expect(near.x).toBeCloseTo(far.x);
 expect(near.y).toBeCloseTo(far.y);
 expect(near.z-far.z).toBeGreaterThan(1.4);
 const back=projectOrbit(orbit,Math.PI*1.5,0,400,300);
 expect(back.z).toBeCloseTo(-near.z);
});

test('Gordon renders standalone states, accepts sample replies and honors reduced motion',async({page})=>{
 const failures:string[]=[];
 page.on('pageerror',e=>failures.push(e.message));
 await page.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin!=='http://preview.test'||!/^\/(gordon\.html|assets\/[\w.-]+\.js)$/.test(url.pathname)){
   failures.push(url.pathname);return route.abort();
  }
  return route.fulfill({path:resolve(process.env.CC_WEB_DIR||'dist-next','.'+url.pathname)});
 });
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.setViewportSize({width:1240,height:880});
 await page.goto('http://preview.test/gordon.html');
 await expect(page.getByRole('heading',{name:'Gordon'})).toBeVisible();
 await expect(page.locator('#pause')).toHaveText('Play');
 const sample=()=>page.locator('canvas').evaluate(c=>{
  const ctx=(c as HTMLCanvasElement).getContext('2d')!;
  const size=ctx.canvas.width;
  const data=ctx.getImageData(0,0,size,size).data;
  let checksum=0;
  for(let i=0;i<data.length;i+=40)checksum+=data[i]*i;
  return checksum;
 });
 const counts=()=>page.locator('#agents button').evaluateAll(btns=>btns.map(b=>b.querySelectorAll('svg').length));
 expect(await counts()).toEqual([1,2,3,4,5]);
 await page.keyboard.press('2');
 expect(await counts()).toEqual([3,4,5,6,7]);
 await page.screenshot({path:'/tmp/cc227-swarms.png'});
 await page.keyboard.press('1');
 const idle=await sample();
 await page.waitForTimeout(150);
 expect(await sample()).toBe(idle);
 await page.screenshot({path:'/tmp/gordon-full.png'});
 await page.getByRole('button',{name:'Simulate reply from Nova'}).click();
 await expect(page.locator('#caption')).toContainText('Nova');
 const outputs=new Set<number>();
 for(const i of [1,2,3,4,5,6]){
  await page.keyboard.press(String(i));
  await expect(page.locator('nav button').nth(i-1)).toHaveAttribute('aria-pressed','true');
  outputs.add(await sample());
 }
 expect(outputs.size).toBe(6);
 await page.keyboard.press('4');
 await page.locator('#scale').click();
 await expect(page.locator('canvas')).toHaveCSS('width','300px');
 await page.screenshot({path:'/tmp/gordon-small.png'});
 await page.locator('#pause').click();
 const before=await sample();
 await expect.poll(sample).not.toBe(before);
 await page.locator('#pause').click();
 await page.setViewportSize({width:375,height:812});
 await page.locator('#scale').click();
 await page.keyboard.press('5');
 await page.screenshot({path:'/tmp/gordon-mobile.png'});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
 expect(failures).toEqual([]);
});

test('both mesh currents orbit faster and brighter in Thinking at sidebar size',async({page})=>{
 await page.route('http://preview.test/**',route=>route.fulfill({path:resolve(process.env.CC_WEB_DIR||'dist-next','.'+new URL(route.request().url()).pathname)}));
 await page.clock.install();
 await page.goto('http://preview.test/gordon.html');
 await page.clock.pauseAt(new Date(await page.evaluate(()=>Date.now()+1000)));
 await page.locator('#scale').click();
 const canvas=page.locator('canvas');
 const measure=()=>canvas.evaluate(c=>{
  const g=(c as HTMLCanvasElement).getContext('2d')!;
  const n=g.canvas.width,pixels=g.getImageData(0,0,n,n).data;
  let x=0,y=0,lum=0;
  for(let i=0;i<n*n;i++){
   const dx=i%n-n/2,dy=Math.floor(i/n)-n/2,r=Math.hypot(dx,dy);
   if(r<n*.2||r>n*.353)continue;
   const [red,green,blue,alpha]=pixels.subarray(i*4,i*4+4);
   const weight=(blue-red)*alpha;
   x+=dx*weight;y+=dy*weight;lum+=(red+green+blue)*alpha;
  }
  return {angle:Math.atan2(y,x),lum};
 });
 const advance=(a:number,b:number)=>Math.atan2(Math.sin(b-a),Math.cos(b-a));
 const first=await measure();
 await page.clock.runFor(1000);
 const idle=await measure();
 await canvas.screenshot({path:'/tmp/gordon-quiet.png'});
 await page.keyboard.press('2');
 await page.clock.runFor(700);
 const start=await measure();
 await page.clock.runFor(1000);
 const busy=await measure();
 await canvas.screenshot({path:'/tmp/gordon-working.png'});
 // Allow for the moving highlights shifting the measured color centroid.
 const idleRate=advance(first.angle,idle.angle),thinkingRate=advance(start.angle,busy.angle);
 expect(Math.abs(idleRate-2*Math.PI/32)).toBeLessThan(.15);
 expect(Math.abs(thinkingRate-2*Math.PI/6)).toBeLessThan(.2);
 expect(thinkingRate).toBeGreaterThan(idleRate);
 expect(busy.lum).toBeGreaterThan(idle.lum*1.2);
});
