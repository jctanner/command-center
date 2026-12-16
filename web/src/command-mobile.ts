import {compactClient,compactViewport} from './layout';

const icons = {
 Decisions:'M4 4h16v16H4z M8 12l3 3 6-7',
 Chat:'M3 4h18v13H10l-6 4v-4H3z',
 Gordon:'M2 12Q12 -1 22 12Q12 25 2 12Z M15 12a3 3 0 1 1 -6 0a3 3 0 1 1 6 0',
 Pulse:'M2 12h5l3-8 4 16 3-8h5'
};
export type PhoneTab=keyof typeof icons;
function control(name:string,run:()=>void){
 const b=document.createElement('button');
 b.type='button';b.textContent=name;b.onclick=run;
 return b;
}

export class CommandMobile {
 readonly header=document.createElement('div');
 readonly nav=document.createElement('nav');
 readonly count=document.createElement('small');
 private options=control('•••',()=>this.expand('options'));
 private spaces=control('☰',()=>this.expand('spaces'));
 private badge=control('Decisions',()=>this.select('Decisions'));
 private tabButtons=new Map<PhoneTab,HTMLButtonElement>();
 private tab:PhoneTab='Chat';
 private choosing=false;

 private pinned=true;
 private scrollTop=0;
 constructor(private root:HTMLElement,private change:(tab:PhoneTab)=>void,resize:()=>void){
  this.header.className='cmd-phone-head';
  this.nav.className='cmd-tabs';
  this.nav.setAttribute('aria-label','Command views');
  this.spaces.setAttribute('aria-label','Workspaces');
  this.options.setAttribute('aria-label','Command options');
  // Let the click finish before blur brings the tabs back and moves its
  // target. Only the normal click handler may submit the draft.
  root.addEventListener('pointerdown',e=>{
   if(compactClient()&&e.isPrimary&&e.button===0&&e.target instanceof Element&&
      e.target.closest('.cmd-typing-badge,.agent-composer button')&&
      root.querySelector('.agent-composer textarea:focus'))e.preventDefault();
  });
  root.addEventListener('focusin',e=>{
   if(e.target instanceof HTMLTextAreaElement)this.choosing=false;
  });
  this.badge.className='cmd-typing-badge';
  const title=document.createElement('strong');title.textContent='Command';
  this.header.append(this.spaces,title,this.badge,this.options);
  this.collapse();
  for(const name of Object.keys(icons) as PhoneTab[]){
   const b=control(name,()=>this.select(name));
   b.setAttribute('aria-label',name);
   const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
   svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
   const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',icons[name]);
   svg.append(path);b.prepend(svg);
   if(name==='Decisions')b.append(this.count);
   this.tabButtons.set(name,b);this.nav.append(b);
  }
  compactViewport.addEventListener('change',resize);
  root.addEventListener('keydown',e=>{if(e.key==='Escape')this.collapse()});
  root.addEventListener('click',e=>{
   if(e.target instanceof Element&&e.target.closest('.cmd-stage,.cmd-bar button'))this.collapse();
  });
 }
 get current(){return this.tab}
 private expand(which:string){
  const open=this.root.dataset.menu!==which;
  this.collapse();
  if(open){
   this.root.dataset.menu=which;
   (which==='options'?this.options:this.spaces).setAttribute('aria-expanded','true');
  }
 }
 collapse(){
  delete this.root.dataset.menu;
  this.spaces.setAttribute('aria-expanded','false');
  this.options.setAttribute('aria-expanded','false');
 }
 enter(){
  this.choosing=true;
  this.pinned=true;
  this.select('Chat',false);
 }
 update(n:number,loaded:boolean){

  this.count.textContent=String(n);
  this.count.hidden=!n;
  this.badge.textContent=n?'Decisions · '+n:'Decisions';
  if(loaded&&this.choosing){
   this.choosing=false;
   if(n&&!this.root.querySelector('textarea:focus'))this.select('Decisions');
  }
 }
 select(tab:PhoneTab,explicit=true){
  if(!compactClient())return;
  if(explicit)this.choosing=false;
  const history=this.root.querySelector<HTMLElement>('.agent-history');
  if(this.tab==='Chat'&&history?.clientHeight){
   this.scrollTop=history.scrollTop;
   this.pinned=history.scrollHeight-history.clientHeight-this.scrollTop<60;
  }
  this.collapse();
  this.tab=tab;
  this.root.dataset.phone=tab;
  for(const [name,b] of this.tabButtons)b.setAttribute('aria-pressed',String(tab===name));
  this.change(tab);
  if(tab==='Chat'&&history)history.scrollTop=this.pinned?history.scrollHeight:this.scrollTop;
 }
}
