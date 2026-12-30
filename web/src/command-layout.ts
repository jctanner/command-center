// Split only the space left after the coordinator controls and composer.
export function commandLayout(main:HTMLElement,orbit:HTMLElement){
 const key='cc.command.chatPercent';
 const modes=new Map([['Ambient',32],['Conversation',60],['Focus',88]]);
 const row=document.createElement('div'),handle=document.createElement('div');
 row.className='cmd-layout';
 handle.className='cmd-divider';handle.tabIndex=0;
 handle.setAttribute('role','separator');
 handle.setAttribute('aria-label','Resize Gordon and conversation');
 handle.setAttribute('aria-valuemin','12');handle.setAttribute('aria-valuemax','80');
 handle.title='Drag or use ↑ and ↓ to resize. Double-click for Ambient.';
 let chat=32;
 const buttons=new Map<HTMLButtonElement,number>();
 function apply(value:number,save=true){
  const history=main.querySelector<HTMLElement>('.agent-history');
  const follow=history&&history.scrollHeight-history.scrollTop-history.clientHeight<60;
  chat=Math.max(20,Math.min(88,Math.round(value)));
  main.style.setProperty('--cmd-chat',String(chat));
  handle.setAttribute('aria-valuenow',String(100-chat));
  handle.setAttribute('aria-valuetext',chat+'% conversation');
  for(const [button,n] of buttons)button.setAttribute('aria-pressed',String(n===chat));
  if(follow)history.scrollTop=history.scrollHeight;
  if(save)try{localStorage.setItem(key,String(chat))}catch{}
 }
 for(const [label,value] of modes){
  const button=document.createElement('button');
  button.type='button';button.textContent=label;button.onclick=()=>apply(value);
  buttons.set(button,value);row.append(button);
 }
 let drag:{y:number;height:number;initial:number}|undefined;
 handle.onpointerdown=e=>{
  if(e.button!==0||drag)return;
  handle.setPointerCapture(e.pointerId);
  drag={y:e.clientY,height:orbit.offsetHeight+(main.querySelector<HTMLElement>('.agent-history')?.offsetHeight||0),initial:chat};
 };
 handle.onpointermove=e=>{
  if(drag&&handle.hasPointerCapture(e.pointerId))apply(drag.initial+(drag.y-e.clientY)*100/drag.height,false);
 };
 handle.onlostpointercapture=()=>{drag=undefined;apply(chat)};
 handle.ondblclick=()=>apply(32);
 handle.onkeydown=e=>{
  const value=({ArrowUp:chat+4,ArrowDown:chat-4,Home:88,End:20} as Record<string,number>)[e.key];
  if(value!==undefined){e.preventDefault();apply(value)}
 };
 row.prepend(handle);orbit.append(row);
 try{const n=Number(localStorage.getItem(key));if(n>=20&&n<=88)chat=n}catch{}
 apply(chat,false);
}
