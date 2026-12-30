import {uuid as drawingUUID} from './uuid';
export {drawingUUID};
import {confirmAction, ask, panel} from './ui/dialog';
// Shared scene persistence. Editor gestures remain local until acknowledged.
export type ImageRef={id:string;width:number;height:number};
type Port='top'|'bottom'|'left'|'right';
export type DrawingStyle={line_style?:'solid'|'dashed'|'dotted';line_weight?:'thin'|'normal'|'bold';corner_radius?:number;arrowheads?:'none'|'start'|'end'|'both';parallel?:boolean;text_size?:'small'|'body'|'heading';bold?:boolean;members?:string[];routing?:'straight'|'elbow';from_port?:Port;to_port?:Port;locked?:boolean;layer?:number};
export type Drawing=DrawingStyle&{fill?:'none'|'soft';image?:ImageRef;id:string;kind:string;x:number;y:number;w:number;h:number;text:string;color:string;clean:boolean;seed:number;from?:string;to?:string;points?:{x:number;y:number}[];author:string;revision?:string;created_by?:string;updated_at?:number};
export type SharedScene={id:string;name:string;revision:number;metadata_revision:string;locked?:boolean;ticket:string|null;elements:Drawing[];updated_at:number};
export function drawingData(item:Drawing){const{kind,x,y,w,h,text,color,clean,seed,from,to,points,image,fill,line_style,line_weight,corner_radius,arrowheads,parallel,text_size,bold,members,routing,from_port,to_port,locked,layer}=item;return{kind,x,y,w,h,text,color,clean,seed,line_style,line_weight,corner_radius,arrowheads,parallel,text_size,bold,members,routing,from_port,to_port,locked,layer,...from?{from}:{},...to?{to}:{},...points?{points}:{},...image?{image}:{},...fill?{fill}:{}};}
export const signature=(item:Drawing|undefined)=>item?JSON.stringify(drawingData(item)):'';

function diff(base:Drawing[],local:Drawing[]){const a=new Map(base.map(s=>[s.id,s])),b=new Map(local.map(s=>[s.id,s]));return new Set([...a.keys(),...b.keys()].filter(id=>signature(a.get(id))!==signature(b.get(id))));}
function containerStructureChanged(old?:Drawing,next?:Drawing){
 if(!old?.members||!next?.members)return !!(old?.members||next?.members);
 return old.kind!==next.kind||old.x!==next.x||old.y!==next.y||old.w!==next.w||old.h!==next.h||
  old.members.length!==next.members.length||old.members.some((id,i)=>id!==next.members![i]);
}
export function dependencies(base:Drawing[],next:Drawing[],ids:Set<string>){
 const required=new Set(ids),before=new Map(base.map(s=>[s.id,s])),after=new Map(next.map(s=>[s.id,s]));
 for(const s of base){
  if(ids.has(s.id)||ids.has(s.from||'')||ids.has(s.to||'')){
   required.add(s.id);if(s.from)required.add(s.from);if(s.to)required.add(s.to);
  }
  if(ids.has(s.id)&&containerStructureChanged(s,after.get(s.id)))for(const member of s.members||[])required.add(member);
 }
 for(const s of next)if(ids.has(s.id)){
  if(s.from)required.add(s.from);if(s.to)required.add(s.to);
  if(containerStructureChanged(before.get(s.id),s))for(const member of s.members||[])required.add(member);
 }
 return Object.fromEntries(base.filter(s=>required.has(s.id)).map(s=>[s.id,s.revision!]));
}
export class WhiteboardSync{
 current?:SharedScene;private busy=false;private loading=false;private deleting=false;private blocked=false;private visible=true;private generation=0;private timer=0;private client=drawingUUID();private inFlight?:{board:string;body:any;submitted:Drawing[]};private baseline:Drawing[]=[];private knownRevisions=new Map<string,string>();
 private events?:EventSource;private streamOnline=false;private initialized=false;private catalogPending=false;private scenePending=false;private catalogMissing=false;private refreshing=false;private refreshTimer=0;private retryAt=0;private fallbackAt=0;readonly liveLabel=document.createElement('span');
 private lockButton=document.createElement('button');private lockBadge=document.createElement('strong');
 readonly deleteButton=document.createElement('button');
 readonly picker=document.createElement('select');readonly label=document.createElement('span');readonly retry=document.createElement('button');readonly discard=document.createElement('button');readonly fork=document.createElement('button');
 private draftKey(id:string){return 'cc.whiteboard.draft.'+this.client+'.'+id;}
 constructor(private read:()=>Drawing[],private install:(items:Drawing[],reset:boolean)=>void,private active:()=>boolean,private afterOpen:()=>void){
  try{this.client=sessionStorage.getItem('cc.whiteboard.client')||this.client;sessionStorage.setItem('cc.whiteboard.client',this.client);}catch{/* Recovery persistence is checked before writes. */}
  const controls=document.createElement('div');controls.className='wb-board-picker';this.picker.setAttribute('aria-label','Whiteboard');this.picker.onchange=()=>{void this.open(this.picker.value);};
  const button=(text:string,action:()=>void)=>{const b=document.createElement('button');b.textContent=text;b.type='button';b.onclick=action;return b;};
  this.deleteButton.type='button';this.deleteButton.textContent='Delete whiteboard';this.deleteButton.onclick=()=>{void this.deleteBoard();};
  this.lockButton.type='button';this.lockButton.onclick=()=>void this.toggleBoardLock();
  this.lockBadge.textContent='Whiteboard locked · view only';this.lockBadge.className='wb-lock-badge';
  controls.append(this.picker,button('New',()=>{void this.create();}),button('Rename',()=>{void this.rename();}),this.deleteButton,button('Link ticket',()=>{void this.linkTicket();}),this.lockButton);document.querySelector('.wb-topline')!.replaceChildren(controls,document.querySelector('.wb-actions')!);
  const banner=document.createElement('div');banner.className='wb-sync-status';this.label.setAttribute('role','status');this.retry.textContent='Check saved operation';this.retry.onclick=()=>{void this.recover();};this.discard.textContent='Use server version';this.discard.onclick=async()=>{const scene=this.current;if(await confirmAction('Discard this unsaved local draft and load the server version?', 'Use server version','Discard local draft?',true)&&this.current===scene){void this.useServer();}};this.fork.textContent='Keep as new board';this.fork.onclick=()=>{void this.create(this.read());};this.liveLabel.className='wb-live-status';this.liveLabel.setAttribute('role','status');banner.append(this.lockBadge,this.label,this.liveLabel,this.retry,this.discard,this.fork);document.getElementById('wb-stage')!.before(banner);this.status('Choose a whiteboard or create a new one.');
  document.getElementById('wb-reset')!.textContent='Import local sketch';document.getElementById('wb-reset')!.onclick=()=>{void this.importPrototype();};
  window.addEventListener('message',e=>{if(e.origin!==location.origin||e.source!==parent||e.data?.type!=='cc-whiteboard-visible')return;this.visible=!!e.data.visible;this.visibilityChanged();if(this.visible)this.changed();});
  window.addEventListener('beforeunload',event=>{if(this.dirty()||this.inFlight||this.deleting){event.preventDefault();event.returnValue='';}});
  window.addEventListener('offline',()=>this.disconnectEvents());window.addEventListener('online',()=>this.visibilityChanged());document.addEventListener('visibilitychange',()=>this.visibilityChanged());window.addEventListener('pagehide',()=>this.disconnectEvents());window.addEventListener('pageshow',()=>this.visibilityChanged());
  setInterval(()=>{if(!this.initialized||!this.visible||document.hidden)return;if(this.catalogPending&&!this.loading&&!this.deleting||this.scenePending&&this.canRefreshScene())this.armRefresh();if(!this.streamOnline&&Date.now()-this.fallbackAt>=15000){this.fallbackAt=Date.now();this.requestRefresh();}this.updateLiveStatus();},500);
  void this.list(true).finally(()=>{this.initialized=true;this.visibilityChanged();});
 }
 private updateDelete(){this.deleteButton.disabled=!this.current||!!this.current.locked||this.loading||this.deleting||this.busy||this.blocked||!!this.inFlight||this.dirty();this.picker.disabled=this.deleting||this.loading;
  this.lockBadge.hidden=!this.current?.locked;this.lockButton.textContent=this.current?.locked?'Unlock board':'Lock board';
  this.lockButton.disabled=!this.current||this.loading||this.busy||this.deleting||this.blocked||!!this.inFlight||this.dirty();
 }
 private status(text:string){this.updateDelete();this.updateLiveStatus();this.label.textContent=text;document.getElementById('wb-save')!.textContent=this.current?'Shared whiteboard · changes appear for every client':'Shared Whiteboard';this.retry.hidden=!this.inFlight;this.discard.hidden=this.fork.hidden=!this.blocked;}
 private async request<T>(path:string,method='GET',body?:unknown):Promise<T>{const response=await fetch('/api/v1/'+path,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,cache:'no-store',signal:AbortSignal.timeout(12000)});const value=response.status===204?undefined:await response.json();if(!response.ok)throw Object.assign(Error(value?.error||'Whiteboard request failed'),{status:response.status});return value;}
 private dirty(){return !!this.current&&diff(this.baseline,this.read()).size>0;}
 imageURL(image:ImageRef){return this.current?`/api/v1/whiteboards/${this.current.id}/images/${image.id}`:'';}
 async uploadImage(file:Blob):Promise<ImageRef>{
  const scene=this.current;if(!scene||this.loading||this.deleting||this.busy||this.inFlight||this.blocked||this.dirty())throw Error('Wait for the drawing to finish saving before adding an image.');
  if(!file.size||file.size>4*1024*1024)throw Error('Image must be at most 4 MiB.');
  this.loading=true;this.status('Uploading image…');
  try{const response=await fetch(`/api/v1/whiteboards/${scene.id}/images?revision=${scene.revision}`,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:file,cache:'no-store',signal:AbortSignal.timeout(20000)});const value=await response.json();if(!response.ok)throw Error(value?.error||'Image upload failed');if(this.current?.id!==scene.id)throw Error('Board changed; image was not placed.');if(!/^[a-f0-9]{64}$/.test(value.id)||!Number.isInteger(value.width)||!Number.isInteger(value.height))throw Error('Invalid image response');this.status('Image uploaded');return value as ImageRef;}finally{this.loading=false;this.updateDelete();}
 }
 canEdit(){return !!this.current&&!this.current.locked&&!this.loading&&!this.deleting&&!this.blocked;}
 changed(){if(!this.current)return;clearTimeout(this.timer);const key=this.draftKey(this.current.id);try{if(this.dirty())localStorage.setItem(key,JSON.stringify({baseline:this.baseline,items:this.read()}));else localStorage.removeItem(key);}catch{this.blocked=true;this.status('Could not preserve this local draft. Export JSON before leaving.');return;}if(!this.blocked&&!this.inFlight){this.status(this.dirty()?'Saving…':'Saved');this.timer=window.setTimeout(()=>void this.flush(),300);}}
 private merge(scene:SharedScene,reference:Drawing[]){const local=this.read(),changed=diff(reference,local),map=new Map(local.map(s=>[s.id,s]));const merged=scene.elements.filter(s=>!changed.has(s.id)||map.has(s.id)).map(s=>changed.has(s.id)?map.get(s.id)!:s);for(const id of changed){const item=map.get(id);if(item&&!merged.some(s=>s.id===id))merged.push(item);}for(const item of scene.elements)if(item.revision)this.knownRevisions.set(item.id,item.revision);this.baseline=structuredClone(scene.elements);this.current=scene;this.install(merged,false);}
 private updateLiveStatus(){const text=!this.visible||document.hidden?'Live updates paused while hidden':this.inFlight?'Live canvas paused · awaiting save confirmation':this.blocked?'Live canvas paused · local draft needs review':this.scenePending&&this.active()?'Remote updates waiting while you edit':!this.streamOnline?'Live updates reconnecting · fallback checks every 15s':this.retryAt>Date.now()?'Live refresh unavailable · retrying':'Live updates';if(this.liveLabel.textContent!==text)this.liveLabel.textContent=text;}
 private disconnectEvents(){this.events?.close();this.events=undefined;this.streamOnline=false;clearTimeout(this.refreshTimer);this.refreshTimer=0;this.updateLiveStatus();}
 private visibilityChanged(){if(!this.initialized)return;if(!this.visible||document.hidden||!navigator.onLine){this.disconnectEvents();return;}if(!this.events){const source=new EventSource('/api/v1/whiteboards/events');this.events=source;source.onopen=()=>{if(this.events!==source)return;this.streamOnline=true;this.retryAt=0;this.requestRefresh();};source.addEventListener('whiteboards',()=>{if(this.events===source)this.requestRefresh();});source.onerror=()=>{if(this.events!==source)return;this.streamOnline=false;this.updateLiveStatus();};}this.requestRefresh();}
 private canRefreshScene(){return !!this.current&&!this.deleting&&!this.loading&&!this.busy&&!this.inFlight&&!this.blocked&&!this.active();}
 private requestRefresh(){this.catalogPending=true;this.scenePending=true;this.armRefresh();this.updateLiveStatus();}
 private armRefresh(){if(this.refreshTimer||!this.initialized||!this.visible||document.hidden)return;this.refreshTimer=window.setTimeout(()=>{this.refreshTimer=0;void this.refreshLive();},Math.max(75,this.retryAt-Date.now()));}
 private async refreshLive(){
  if(this.refreshing||this.loading||this.deleting||!this.visible||document.hidden)return;this.refreshing=true;
  try{if(this.catalogPending){this.catalogPending=false;if(!await this.list(!this.current)){this.catalogPending=true;this.retryAt=Date.now()+15000;return;}}
   if(this.scenePending&&(this.canRefreshScene()||this.catalogMissing&&!this.loading&&!this.deleting&&!this.busy)){this.scenePending=false;await this.poll(this.catalogMissing);}
  }finally{this.refreshing=false;this.updateLiveStatus();if(this.catalogPending||this.scenePending&&this.canRefreshScene())this.armRefresh();}
 }
 private async list(first=false){try{
  const result=await this.request<{whiteboards:SharedScene[]}>('whiteboards');const chosen=this.current?.id;this.catalogMissing=!!chosen&&!result.whiteboards.some(s=>s.id===chosen);
  this.picker.replaceChildren(...result.whiteboards.map(s=>new Option(s.name+(s.ticket?' · linked ticket':''),s.id)));
  if(this.catalogMissing&&this.current)this.picker.append(new Option(this.current.name+' · unavailable',this.current.id));
  if(!this.picker.options.length)this.picker.append(new Option('No whiteboards yet',''));
  if(chosen)this.picker.value=chosen;else if(first&&result.whiteboards[0])await this.open(result.whiteboards.find(s=>s.id===localStorage.getItem('cc.whiteboard.selected'))?.id||result.whiteboards[0].id);else if(first)this.install([],true);return true;
 }catch(e){this.status('Could not refresh whiteboards. '+String(e));return false;}}
 private async open(id:string){if(!id)return;if(this.deleting||this.loading){this.picker.value=this.current?.id||'';return;}if(this.busy||this.inFlight){this.picker.value=this.current?.id||'';this.status('Check the pending save before switching boards.');return;}if(this.dirty()&&!await confirmAction('Leave this unsaved draft? It will be kept in this browser.', 'Leave draft','Switch boards?')){this.picker.value=this.current?.id||'';return;}const generation=++this.generation;this.loading=true;try{const scene=await this.request<SharedScene>('whiteboards/'+id);if(generation!==this.generation)return;this.current=scene;this.knownRevisions=new Map(scene.elements.filter(s=>s.revision).map(s=>[s.id,s.revision!]));this.baseline=structuredClone(scene.elements);this.blocked=false;this.install(structuredClone(scene.elements),true);this.picker.value=id;localStorage.setItem('cc.whiteboard.selected',id);
 const saved=localStorage.getItem(this.draftKey(id));if(saved){try{const draft=JSON.parse(saved);if(Array.isArray(draft.items)&&Array.isArray(draft.baseline)&&saved.length<=2*1024*1024){this.install(draft.items,false);this.baseline=draft.baseline;this.blocked=true;this.status('Recovered an unsaved local draft. Keep a copy or use the server version.');}}catch{this.status('Saved draft could not be restored; export/review browser storage.');this.blocked=true;}}
 const pending=localStorage.getItem('cc.whiteboard.operation.'+this.client+'.'+id);if(pending){this.inFlight=JSON.parse(pending);this.blocked=true;this.status('A previous save has uncertain delivery. Check its operation before editing further.');}if(!this.blocked)this.status('Saved');this.afterOpen();}catch(e){this.status(String(e));}finally{this.loading=false;this.updateDelete();}}
 private async create(contents?:Drawing[]){if(this.deleting||this.loading||this.busy||this.inFlight)return;const sourceBoard=this.current?.id;const name=await ask('Whiteboard name','Name the new board.','Create board',contents?'Copy of '+(this.current?.name||'sketch'):'Untitled whiteboard');if(!name?.trim()||sourceBoard!==this.current?.id||this.deleting||this.loading||this.busy||this.inFlight)return;const id=drawingUUID();this.loading=true;try{const scene=await this.request<SharedScene>('whiteboards','POST',{id,name:name.trim()});const copied=new Set<string>();for(const item of contents||[]){if(!item.image||copied.has(item.image.id))continue;if(!sourceBoard)throw Error('Image copy needs its source board');const source=await fetch(`/api/v1/whiteboards/${sourceBoard}/images/${item.image.id}`,{cache:'no-store',signal:AbortSignal.timeout(12000)});if(!source.ok)throw Error('Source image unavailable');const blob=await source.blob();if(blob.size>4*1024*1024)throw Error('Source image exceeds budget');const upload=await fetch(`/api/v1/whiteboards/${scene.id}/images?revision=${scene.revision}`,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:blob,signal:AbortSignal.timeout(20000)});if(!upload.ok)throw Error('Could not copy image to new board');const descriptor=await upload.json();if(descriptor.id!==item.image.id)throw Error('Copied image identity changed');copied.add(item.image.id);}this.current=scene;this.knownRevisions.clear();this.baseline=[];this.blocked=false;this.generation++;const source=contents||[];const ids=new Map(source.map(s=>[s.id,drawingUUID()]));this.install(source.map(s=>({...s,id:ids.get(s.id)!,revision:undefined,from:s.from?ids.get(s.from):undefined,to:s.to?ids.get(s.to):undefined})),true);await this.list();this.picker.value=id;this.status('Created');}catch(e){this.status(`Create may be uncertain. Board UUID: ${id}. ${String(e)} Check the board list before creating again.`);await this.list();}finally{this.loading=false;this.changed();this.afterOpen();}}
 private confirmDelete(name:string):Promise<boolean>{
  const dialog=document.createElement('dialog');dialog.className='wb-delete-confirm';dialog.setAttribute('aria-label','Delete whiteboard');
  const title=document.createElement('h2');title.textContent='Delete whiteboard?';
  const description=document.createElement('p');description.textContent=`Delete “${name}”? It will disappear from the board list. Stored history is retained. This does not delete linked tickets or stop agents.`;
  const cancel=document.createElement('button');cancel.type='button';cancel.textContent='Cancel';cancel.autofocus=true;
  const remove=document.createElement('button');remove.type='button';remove.textContent='Delete whiteboard';
  remove.className='ui-button ui-danger';panel(dialog,title,[description],cancel,[cancel,remove],'compact');document.body.append(dialog);
  return new Promise(resolve=>{let approved=false;cancel.onclick=()=>dialog.close();remove.onclick=()=>{approved=true;dialog.close();};dialog.addEventListener('close',()=>{dialog.remove();resolve(approved);},{once:true});dialog.showModal();cancel.focus();});
 }
 private async deleted(scene:SharedScene,remote=false){
  this.current=undefined;this.baseline=[];this.knownRevisions.clear();this.blocked=false;this.generation++;this.install([],true);this.picker.replaceChildren(new Option('No whiteboard selected',''));
  try{localStorage.removeItem(this.draftKey(scene.id));if(localStorage.getItem('cc.whiteboard.selected')===scene.id)localStorage.removeItem('cc.whiteboard.selected');}catch{/* The authoritative list still excludes the deleted board. */}
  this.deleting=false;await this.list(true);this.status(remote?`“${scene.name}” was deleted elsewhere.`:`Deleted “${scene.name}”.`);this.afterOpen();
 }
 private async deleteBoard(){
  const scene=this.current;
  if(!scene||this.deleting||this.loading||this.busy||this.inFlight||this.blocked||this.dirty())return;
  if(this.active()){this.status('Finish editing before deleting this whiteboard.');return;}
  // Freeze the reviewed revision; polling cannot silently expand consent to
  // drawings/metadata created by another client while confirmation is open.
  const reviewed=structuredClone(scene);this.deleting=true;clearTimeout(this.timer);this.updateDelete();
  try{
   if(!await this.confirmDelete(reviewed.name))return;
   if(this.current?.id!==reviewed.id||this.dirty()||this.inFlight||this.busy){this.status('Whiteboard changed locally. Review it before deleting.');return;}
   this.status('Deleting whiteboard…');
   try{
    await this.request<void>('whiteboards/'+reviewed.id,'DELETE',{revision:reviewed.revision});
   }catch(error){
    const status=(error as {status?:number}).status;
    if(status===409){this.blocked=true;this.status('Whiteboard changed. Nothing was deleted. Use server version to review it before deleting again.');return;}
    // A lost response may follow a committed delete. Check only; never repeat
    // DELETE, and retain the current scene if even the read is unavailable.
    if(!status||status>=500||status===404){
     try{await this.request('whiteboards/'+reviewed.id);}catch(check){
      if((check as {status?:number}).status===404){await this.deleted(reviewed);return;}
     }
     this.blocked=true;this.status('Deletion is uncertain. Drawing kept here; refresh the page to check the board list. No automatic retry.');return;
    }
    this.status('Whiteboard was not deleted. '+String(error));return;
   }
   await this.deleted(reviewed);
  }finally{this.deleting=false;this.updateDelete();}
 }
 private async toggleBoardLock(){
  const scene=this.current;if(!scene||this.lockButton.disabled||this.active())return;
  if(scene.locked&&!await confirmAction('Unlock this whiteboard for editing?', 'Unlock board','Unlock board?'))return;
  if(this.current!==scene||this.lockButton.disabled||this.active())return;
  this.loading=true;this.updateDelete();
  try{
   const next=await this.request<SharedScene>('whiteboards/'+scene.id,'PATCH',{revision:scene.metadata_revision,locked:!scene.locked,actor:'Human'});
   if(this.current?.id===scene.id){this.merge(next,this.baseline);this.status(next.locked?'Board locked.':'Board unlocked.');}
  }catch(e){this.status(String(e)+' Refresh before changing the lock again.');}
  finally{this.loading=false;this.updateDelete();}
 }
 private async rename(){const scene=this.current;if(!scene||scene.locked||this.deleting||this.loading||this.busy||this.inFlight||this.dirty())return;const name=await ask('Whiteboard name','Rename this board.','Rename',scene.name);if(scene!==this.current||!name?.trim())return;await this.metadata(name.trim(),scene.ticket);}
 private async metadata(name:string,ticket:string|null,id=this.current?.id){const scene=this.current;if(!scene||scene.id!==id||this.deleting)return;try{const next=await this.request<SharedScene>('whiteboards/'+scene.id,'PATCH',{revision:scene.metadata_revision,name,ticket});if(this.current?.id===scene.id){this.merge(next,this.baseline);await this.list();this.status('Saved');}}catch(e){this.status(String(e)+' Refresh before editing board details again.');}}
 private async linkTicket(){const scene=this.current;if(!scene||scene.locked||this.deleting||this.loading||this.busy||this.inFlight||this.dirty())return;const input=await ask('Link ticket','Ticket number (CC-42) or UUID. Leave blank to unlink.','Save link',scene.ticket||'');if(scene!==this.current||input===null)return;let ticket:string|null=input.trim()||null;if(ticket){const found=await this.request<{tickets:{id:string;number:number}[]}>('board/tickets').catch(()=>undefined);const match=found?.tickets.find(t=>t.id===ticket||'CC-'+t.number===ticket?.toUpperCase());if(!match){this.status('Ticket not found. Existing link kept.');return;}ticket=match.id;}await this.metadata(scene.name,ticket,scene.id);}
 private async importPrototype(){try{const raw=localStorage.getItem('cc.whiteboard-prototype.v1');if(!raw){this.status('No saved local prototype sketch in this browser.');return;}const data=JSON.parse(raw);if(raw.length>1000000||!Array.isArray(data.items)||data.items.length>300)throw Error('Invalid local sketch');await this.create(data.items);}catch(e){this.status(String(e));}}
 async poll(checkMissing=false){
  const scene=this.current;if(!scene||this.deleting||this.loading||this.busy||!this.visible||document.hidden||!checkMissing&&(this.inFlight||this.blocked||this.active()))return;const generation=this.generation;
  try{const next=await this.request<SharedScene>('whiteboards/'+scene.id);if(generation!==this.generation||this.current?.id!==scene.id)return;if(this.deleting||this.loading||this.busy||this.active()||this.inFlight||this.blocked){this.scenePending=true;return;}this.retryAt=0;if(next.revision===scene.revision&&next.metadata_revision===scene.metadata_revision)return;
   const dirty=diff(this.baseline,this.read());if(next.locked&&dirty.size){this.current=next;this.blocked=true;this.status('The whiteboard was locked elsewhere; draft kept.');return;}const refs=dependencies(this.baseline,this.read(),dirty);if(Object.entries(refs).some(([id,revision])=>next.elements.find(e=>e.id===id)?.revision!==revision)){this.blocked=true;this.status('Someone changed an object you are editing; draft kept.');return;}this.merge(next,this.baseline);this.changed();this.status(this.dirty()?'Saving…':'Saved · remote changes received');
  }catch(e){if(generation!==this.generation||this.current?.id!==scene.id)return;if((e as {status?:number}).status===404){if(this.dirty()||this.active()||this.inFlight||this.blocked){this.blocked=true;this.status('This whiteboard was deleted elsewhere. Your local drawing is kept; keep a new board or review before leaving.');}else await this.deleted(scene,true);return;}this.scenePending=true;this.retryAt=Date.now()+15000;this.status('Connection unavailable. Local draft kept. '+String(e));}
 }
 private async flush(){const scene=this.current;if(!scene||scene.locked||this.deleting||this.loading||this.busy||this.blocked||this.inFlight||!this.visible||document.hidden||this.active()||!this.dirty())return;const submitted=structuredClone(this.read()),ids=diff(this.baseline,submitted),current=new Map(submitted.map(s=>[s.id,s])),original=new Map(this.baseline.map(s=>[s.id,s]));const body={operation_id:drawingUUID(),actor:'Human',upserts:[...ids].filter(id=>current.has(id)).map(id=>({id,expected_revision:original.get(id)?.revision||current.get(id)?.revision||this.knownRevisions.get(id)||null,element:drawingData(current.get(id)!)})),deletes:[...ids].filter(id=>!current.has(id)).map(id=>({id,revision:original.get(id)!.revision})),dependencies:dependencies(this.baseline,submitted,ids)};this.inFlight={board:scene.id,body,submitted};this.busy=true;try{localStorage.setItem('cc.whiteboard.operation.'+this.client+'.'+scene.id,JSON.stringify(this.inFlight));}catch{this.busy=false;this.inFlight=undefined;this.blocked=true;this.status('Cannot save recovery receipt. Export your draft; nothing was sent.');return;}
 try{const next=await this.request<SharedScene>('whiteboards/'+scene.id+'/operations','POST',body);this.merge(next,submitted);this.clearFlight();this.status('Saved');}catch(e){const status=(e as {status?:number}).status;if(status&&status<500){this.clearFlight();this.blocked=true;if(status===423){const fresh=await this.request<SharedScene>('whiteboards/'+scene.id).catch(()=>undefined);if(fresh?.locked)this.current=fresh;}this.status('Save rejected; draft kept. '+String(e));}else{this.blocked=true;this.status('Save delivery uncertain. Check the saved operation; it will not be replayed.');}}finally{this.busy=false;if(!this.blocked)this.changed();}}
 private clearFlight(){if(this.inFlight)localStorage.removeItem('cc.whiteboard.operation.'+this.client+'.'+this.inFlight.board);this.inFlight=undefined;}
 private async recover(){const flight=this.inFlight;if(!flight||this.busy)return;try{await this.request('whiteboards/'+flight.board+'/operations/'+flight.body.operation_id);const next=await this.request<SharedScene>('whiteboards/'+flight.board);this.merge(next,flight.submitted);this.clearFlight();this.blocked=false;this.changed();this.status('Saved operation confirmed.');}catch(e){if((e as {status?:number}).status===404){this.clearFlight();this.blocked=true;this.status('Operation was not committed. Draft kept; use the server version or keep a new copy.');}else this.status('Operation not confirmed. Your draft is retained; no automatic retry. '+String(e));}}
 private async useServer(){if(!this.current||this.deleting||this.inFlight)return;try{const next=await this.request<SharedScene>('whiteboards/'+this.current.id);this.baseline=structuredClone(next.elements);this.current=next;this.install(next.elements,true);this.blocked=false;this.changed();await this.list();this.status('Server version loaded.');}catch(e){this.status(String(e));}}
}
