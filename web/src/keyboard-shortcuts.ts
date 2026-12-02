type Shortcut = {group:string;keys:string;action:string};
const shortcuts:Shortcut[]=[
 {group:'Navigation',keys:'?',action:'Open the keyboard shortcut guide'},
 {group:'Agents',keys:'Ctrl+Shift+↑',action:'Previous agent in the filtered list'},
 {group:'Agents',keys:'Ctrl+Shift+↓',action:'Next agent in the filtered list'},
 {group:'Agents',keys:'/',action:'Focus agent search'},
 {group:'Agents',keys:'Enter',action:'Send from the chat composer'},
 {group:'Agents',keys:'Shift+Enter',action:'Insert a new line in the chat composer'},
 {group:'Agents',keys:'↑ / ↓',action:'Recall sent messages from the first or last line in the native chat composer'},
 {group:'Tmux',keys:'Ctrl+Shift+C',action:'Copy terminal selection'},
 {group:'Tmux',keys:'Ctrl+Shift+V',action:'Paste in the terminal'},
];
const node=<K extends keyof HTMLElementTagNameMap>(tag:K,text='')=>{const el=document.createElement(tag);el.textContent=text;return el;};
function workspaceShortcutAllowed(event:KeyboardEvent,allowComposer=false):boolean{
 const target=event.target;
 return !event.defaultPrevented&&!event.isComposing&&event.keyCode!==229
  && !(target instanceof Element&&target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],.xterm')&&!(allowComposer&&target.matches('.agent-composer textarea')))
  && !document.querySelector('dialog[open]');
}
export function initKeyboardShortcuts(cycle:(direction:-1|1)=>boolean){
 const dialog=node('dialog');dialog.className='keyboard-shortcuts-dialog';dialog.setAttribute('aria-label','Keyboard shortcuts');
 const header=node('header');header.append(node('h2','Keyboard shortcuts'));
 const close=node('button','Close');close.type='button';close.onclick=()=>dialog.close();header.append(close);
 const search=node('input');search.type='search';search.placeholder='Search actions or keys';search.setAttribute('aria-label','Search keyboard shortcuts');search.autocomplete='off';
 const results=node('div');
 const render=()=>{
  const terms=search.value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  results.replaceChildren();
  for(const group of new Set(shortcuts.map(s=>s.group))){
   const matching=shortcuts.filter(s=>s.group===group&&terms.every(term=>`${group} ${s.keys} ${s.action}`.toLocaleLowerCase().includes(term)));
   if(!matching.length)continue;
   const section=node('section'),rows=node('dl');section.append(node('h3',group),rows);
   for(const item of matching){
    const action=node('dt',item.action),keys=node('dd');
    keys.append(node('kbd',item.keys));rows.append(action,keys);
   }
   results.append(section);
  }
  if(!results.childElementCount)results.append(node('p','No matching shortcuts.'));
 };
 search.oninput=render;
 dialog.addEventListener('keydown',event=>{if(event.key==='Escape'&&!event.isComposing){event.preventDefault();dialog.close();}});
 dialog.append(header,search,results);document.body.append(dialog);
 const trigger=node('button','Keyboard shortcuts');trigger.type='button';trigger.setAttribute('aria-haspopup','dialog');document.querySelector('.settings-heading')!.append(trigger);
 let restore:HTMLElement|undefined;
 const open=()=>{
  if(dialog.open||document.querySelector('dialog[open]'))return;
  restore=document.activeElement instanceof HTMLElement?document.activeElement:undefined;
  search.value='';render();dialog.showModal();search.focus();
 };
 trigger.onclick=open;
 dialog.onclose=()=>{restore?.focus({preventScroll:true});restore=undefined;};
 document.addEventListener('keydown',event=>{
  const cycling=event.ctrlKey&&event.shiftKey&&!event.metaKey&&!event.altKey&&(event.key==='ArrowUp'||event.key==='ArrowDown');
  if(!workspaceShortcutAllowed(event,cycling))return;
  if(event.repeat)return;
  if(event.key==='?'&&!event.ctrlKey&&!event.metaKey&&!event.altKey){event.preventDefault();open();}
  else if(cycling){
   if(cycle(event.key==='ArrowUp'?-1:1))event.preventDefault();
  }
 });
}
