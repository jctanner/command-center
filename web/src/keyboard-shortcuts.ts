type QueueActions={
 shortcutAvailable(action:'search'|'cycle'):boolean;
 cycleVisibleAgent(direction:-1|1):boolean;
 focusAgentSearch():boolean;
 setSearchShortcut(keys:string):void;
};
type Command={
 id:string;group:string;action:string;keys:string;
 run?:()=>boolean;enabled?:()=>boolean;composer?:boolean;hint?:(keys:string)=>void;
};
const storageKey='cc.shortcuts.v1';
const node=<K extends keyof HTMLElementTagNameMap>(tag:K,text='')=>{const el=document.createElement(tag);el.textContent=text;return el;};
const arrow:Record<string,string>={ArrowUp:'↑',ArrowDown:'↓',ArrowLeft:'←',ArrowRight:'→'};
function binding(event:KeyboardEvent){
 if(event.metaKey||event.altKey||event.getModifierState('AltGraph'))return '';
 if(!event.ctrlKey)return ['?','/'].includes(event.key)?event.key:'';
 if(!event.shiftKey)return '';
 const key=arrow[event.key]||({'{':'[','}':']'} as Record<string,string>)[event.key]||event.key.toUpperCase();
 return /^[A-Z↑↓←→\[\]]$/.test(key)?'Ctrl+Shift+'+key:'';
}
function warning(key:string,command:Command){
 if(!key)return '';
 if(command.composer&&!key.startsWith('Ctrl+Shift+'))return 'Cycling needs a modified key to protect typing.';
 if(/^Ctrl\+Shift\+[CV]$/.test(key))return 'Reserved for terminal copy and paste.';
 if(/^Ctrl\+Shift\+[BDEIJKNOPQRTWZ]$/.test(key))return 'Common browser or editor shortcut. Choose another key.';
 if(!/^(?:[?\/]|Ctrl\+Shift\+[A-Z↑↓←→\[\]])$/.test(key))return 'Unsupported shortcut.';
 return '';
}
export function initKeyboardShortcuts(queue:QueueActions){
 const dialog=node('dialog');dialog.className='keyboard-shortcuts-dialog';dialog.setAttribute('aria-label','Keyboard shortcuts');
 const header=node('header');header.append(node('h2','Keyboard shortcuts'));
 const close=node('button','Close');close.onclick=()=>dialog.close();header.append(close);
 const search=node('input');search.type='search';search.placeholder='Search actions or keys';search.setAttribute('aria-label','Search keyboard shortcuts');search.autocomplete='off';
 const results=node('div'),notice=node('p'),reset=node('button','Reset defaults');
 notice.setAttribute('role','status');
 const trigger=node('button','Keyboard shortcuts');trigger.setAttribute('aria-haspopup','dialog');document.querySelector('.settings-heading')!.append(trigger);
 let restore:HTMLElement|undefined,recording:Command|undefined;
 const open=()=>{
  if(document.querySelector('dialog[open]'))return false;
  restore=document.activeElement instanceof HTMLElement?document.activeElement:undefined;
  search.value='';notice.textContent='';render();dialog.showModal();search.focus();return true;
 };
 const cycle=(direction:-1|1):Command=>({
  id:direction===1?'next':'previous',group:'Agents',action:(direction===1?'Next':'Previous')+' agent in the filtered list',
  keys:'Ctrl+Shift+'+(direction===1?'↓':'↑'),composer:true,enabled:()=>queue.shortcutAvailable('cycle'),run:()=>queue.cycleVisibleAgent(direction)
 });
 const commands:Command[]=[
  {id:'help',group:'Navigation',keys:'?',action:'Open the keyboard shortcut guide',run:open,hint:keys=>trigger.title=keys?'Keyboard shortcuts ('+keys+')':'Keyboard shortcuts'},
  cycle(-1),cycle(1),
  {id:'search',group:'Agents',keys:'/',action:'Focus agent search',enabled:()=>queue.shortcutAvailable('search'),run:()=>queue.focusAgentSearch(),hint:keys=>queue.setSearchShortcut(keys)},
  {id:'focus',group:'Agents',keys:'↑ ↓ Home End',action:'Move focus between cards'},
  {id:'open',group:'Agents',keys:'Enter',action:'Open focused card'},
  {id:'send',group:'Agents',keys:'Enter',action:'Send from the chat composer'},
  {id:'newline',group:'Agents',keys:'Shift+Enter',action:'Insert a new line in the chat composer'},
  {id:'history',group:'Agents',keys:'↑ / ↓',action:'Recall sent messages at native composer boundaries'},
  {id:'copy',group:'Tmux',keys:'Ctrl+Shift+C',action:'Copy terminal selection'},
  {id:'paste',group:'Tmux',keys:'Ctrl+Shift+V',action:'Paste in the terminal'},
  {id:'save',group:'Files',keys:'Ctrl/Cmd+S',action:'Save document'},
  {id:'undo',group:'Whiteboard',keys:'Ctrl/Cmd+Z',action:'Undo canvas edit'},
  {id:'duplicate',group:'Whiteboard',keys:'Ctrl/Cmd+D',action:'Duplicate selection'},
 ];
 const defaults=()=>Object.fromEntries(commands.filter(c=>c.run).map(c=>[c.id,c.keys]));
 let keys=defaults();
 function load(){
  keys=defaults();
  try{
   const stored=JSON.parse(localStorage.getItem(storageKey)||'null');
   const seen=new Set<string>();
   if(stored&&commands.every(c=>{
    if(!c.run)return true;
    const k=stored[c.id];
    if(typeof k!=='string'||warning(k,c)||k&&seen.has(k))return false;
    seen.add(k);return true;
   }))for(const id in keys)keys[id]=stored[id];
  }catch{/* Defaults remain available with private or malformed storage. */}
  for(const c of commands)c.hint?.(keys[c.id]);
 }
 function save(next:Record<string,string>,message:string){
  try{localStorage.setItem(storageKey,JSON.stringify(next));}
  catch{notice.textContent='Browser storage is unavailable. Nothing saved.';return;}
  recording=undefined;load();render();notice.textContent=message;search.focus();
 }
 function render(){
  const terms=search.value.trim().toLowerCase().split(/\s+/);
  results.replaceChildren();
  for(const group of new Set(commands.map(c=>c.group))){
   const section=node('section'),rows=node('dl');section.append(node('h3',group),rows);
   for(const c of commands){
    const key=keys[c.id]??c.keys;
    if(c.group!==group||!terms.every(t=>(group+' '+key+' '+c.action).toLowerCase().includes(t)))continue;
    const action=node('dt',c.action),dd=node('dd');
    if(c.run){
     const button=node('button',key||'Disabled');button.setAttribute('aria-label','Change '+c.action);
     if(c.enabled&&!c.enabled())action.append(node('small','Unavailable here'));
     button.onclick=()=>{
      recording=c;notice.textContent='Changing '+c.action+'. Press Ctrl+Shift with an arrow, bracket or letter.'+(c.composer?'':' Or press ? or /.')+' Delete disables. Escape cancels.';
      button.focus();
     };
     dd.append(button);
    }else dd.append(node('kbd',key));
    rows.append(action,dd);
   }
   if(rows.childElementCount)results.append(section);
  }
  if(!results.childElementCount)results.append(node('p','No matching shortcuts.'));
 }
 dialog.addEventListener('keydown',event=>{
  if(event.isComposing||event.keyCode===229)return;
  if(!recording){if(event.key==='Escape'){event.preventDefault();dialog.close();}return;}
  if(event.key==='Tab'){recording=undefined;notice.textContent='';return;}
  event.preventDefault();
  if(event.key==='Escape'){recording=undefined;notice.textContent='Cancelled.';return;}
  if(event.repeat||['Control','Alt','Shift','Meta'].includes(event.key))return;
  const k=binding(event),disable=event.key==='Delete'&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&!event.shiftKey;
  const other=commands.find(c=>c!==recording&&k&&keys[c.id]===k);
  const issue=other?'Already used by '+other.action+'.':!k&&!disable?'Choose Ctrl+Shift plus an arrow, bracket or letter.':warning(k,recording);
  if(issue){notice.textContent=issue;return;}
  save({...keys,[recording.id]:k},recording.action+(k?' set to '+k: ' disabled.'));
 });
 dialog.addEventListener('focusin',event=>{if(recording&&event.target!==dialog.querySelector('[aria-label="Change '+recording.action+'"]')){recording=undefined;notice.textContent='';}});
 search.oninput=render;
 reset.onclick=()=>save(defaults(),'Default shortcuts restored.');
 dialog.append(header,search,node('p','Select a key to change it in this browser. Plain labels belong to their workspace. Your OS or browser may reserve other combinations.'),reset,notice,results);
 document.body.append(dialog);trigger.onclick=open;
 dialog.onclose=()=>{recording=undefined;restore?.focus({preventScroll:true});restore=undefined;};
 load();
 window.addEventListener('storage',event=>{if(event.key===storageKey||!event.key){load();recording=undefined;if(dialog.open)render();}});
 document.addEventListener('keydown',event=>{
  if(event.defaultPrevented||event.isComposing||event.keyCode===229||event.repeat||document.querySelector('dialog[open]'))return;
  const key=binding(event);
  if(!key)return;
  const command=commands.find(c=>c.run&&keys[c.id]===key);
  if(!command||command.enabled&&!command.enabled())return;
  const target=event.target;
  if(target instanceof Element&&target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],.xterm,.cm-editor,[role="menu"],.agent-approval')&&!(command.composer&&target.matches('.agent-composer textarea')))return;
  if(command.run?.())event.preventDefault();
 });
}
