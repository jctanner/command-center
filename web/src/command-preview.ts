import type {QueueTarget} from './queue';
import {panel,button} from './ui/dialog';

export type PreviewAgent={
 target:QueueTarget;name:string;machine:string;state:string;provider?:string;runtime?:number|null;
 acp?:{broker:string;instance:string;conversation?:string};conversation?:string;
};
export function agentSummary(agent:PreviewAgent){
 const m=agent.runtime==null?null:Math.floor(agent.runtime/60);
 const elapsed=m===null?'':m<1?'<1m':m<60?m+'m':Math.floor(m/60)+'h '+m%60+'m';
 return [agent.machine,agent.provider,agent.state.replaceAll('_',' '),elapsed].filter(Boolean).join(' · ');
}

// No queue selection, read receipt, stream subscription or message controls.
export class WorkerPreview{
 private dialog=document.createElement('dialog');
 private request?:AbortController;
 private current?:PreviewAgent;
 constructor(private open:(target:QueueTarget)=>void){
  this.dialog.className='cmd-preview';
  this.dialog.onclose=()=>{
   if(this.dialog.open)return;
   this.request?.abort();this.current=undefined;
   this.dialog.replaceChildren();this.dialog.remove();
  };
 }
 close(){if(this.dialog.open)this.dialog.close()}
 check(workers:PreviewAgent[]){
  if(!this.current)return;
  const {target,acp,conversation}=this.current;
  if(!workers.some(w=>w.state!=='disconnected'&&w.target.instance===target.instance&&
    w.target.host===target.host&&w.target.connection===target.connection&&w.target.session===target.session&&
    w.target.window===target.window&&w.target.pane===target.pane&&w.acp?.instance===acp?.instance&&
    w.acp?.broker===acp?.broker&&w.acp?.conversation===acp?.conversation&&w.conversation===conversation))this.close();
 }
 async show(agent:PreviewAgent){
  if(this.dialog.open)return;
  const {target:t,acp}=agent;
  this.request?.abort();
  this.current=agent;
  const heading=document.createElement('h2'),summary=document.createElement('p'),body=document.createElement('section');
  heading.textContent=agent.name;summary.textContent=agentSummary(agent);
  const cancel=button('Close',()=>this.close()),go=button('Open agent',()=>{this.close();this.open(t)},'primary');
  this.dialog.setAttribute('aria-label','Agent preview');
  panel(this.dialog,heading,[summary,body],cancel,[cancel,go]);
  document.body.append(this.dialog);this.dialog.showModal();
  const controller=this.request=new AbortController();
  body.textContent='Loading recent messages…';
  const query=new URLSearchParams({connection_revision:t.connection});
  if(!acp)for(const k of ['session','window','pane'] as const)query.set(k,t[k]);
  const path=acp?'acp/'+encodeURIComponent(acp.broker):'agents/conversation';
  try{
   const response=await fetch('/api/v1/hosts/'+encodeURIComponent(t.host)+'/'+path+'?'+query,{
    cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12000)])});
   if(!response.ok)throw Error();
   const data=await response.json();
   if(controller.signal.aborted||!this.dialog.open)return;
   if(!t.instance||(acp?data.instance!==acp.instance||!acp.conversation||data.session_id!==acp.conversation:
    data.instance!==t.instance||data.association!=='process'||!data.selected||agent.conversation&&data.selected!==agent.conversation)){
    body.textContent='No verified live conversation to preview. Check the agent in Agents.';return;
   }
   const messages=data.messages.filter((m:{role:string;text:string})=>['assistant','user'].includes(m.role)&&typeof m.text==='string').slice(-4);
   body.textContent=messages.length?'':'No messages yet.';
   for(const m of messages){
    const label=document.createElement('strong'),text=document.createElement('p');
    label.textContent=m.role==='assistant'?agent.name:m.origin?.wake?'Command Center':m.origin?.sender?.name||'Input';
    text.textContent=m.text.length>900?m.text.slice(0,900)+'…':m.text;
    body.append(label,text);
   }
   body.lastElementChild?.scrollIntoView({block:'end'});
  }catch{if(!controller.signal.aborted)body.textContent='Preview unavailable. Check the agent in Agents.'}
 }
}
