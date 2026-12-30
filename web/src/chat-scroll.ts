// A multiline draft should not change where the user is reading in history.
export function historyAtBottom(history:HTMLElement,tolerance=2):boolean {
 return history.scrollHeight-history.scrollTop-history.clientHeight<=tolerance;
}
export function resizeChatComposer(history:HTMLElement,resize:()=>void):void {
 if(!history.clientHeight){resize();return;}
 const top=history.scrollTop,atBottom=historyAtBottom(history);
 resize();
 const next=atBottom?Math.max(0,history.scrollHeight-history.clientHeight):top;
 if(history.scrollTop!==next)history.scrollTop=next;
}

// Only the thumb changes. Toggling overflow or width would rewrap the transcript.
export function transientScrollbar(history:HTMLElement){
 let idle:number|undefined;
 history.addEventListener('scroll',()=>{
  history.classList.add('chat-scrolling');
  clearTimeout(idle);
  idle=window.setTimeout(()=>history.classList.remove('chat-scrolling'),750);
 },{passive:true});
}
