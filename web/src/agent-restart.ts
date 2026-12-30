import {panel} from './ui/dialog';
import type {CardTarget} from './agent-card-editor';
type Receipt={python_venv?:string|null;id:string;state:string;note:string;provider:string;session:string;project:string;command:string[]};
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text='')=>{const e=document.createElement(tag);e.textContent=text;return e;};
export class AgentRestarter {
 private dialog=el('dialog');private description=el('p');private command=el('pre');private feedback=el('p');private cancel=el('button','Cancel');private confirm=el('button','Restart agent');private check=el('button','Check restart status');private dismiss=el('button','I’ve checked the pane');
 private heading=el('h2');private modelField=el('label','New model');private model=el('input');private choices=el('datalist');private review=el('button','Review restart');
 private notice=el('div');private noticeTimer=0;
 private target?:CardTarget;private receipt?:Receipt;private epoch=0;private timer=0;private busy=false;
 constructor(private changed:()=>Promise<void>){
  this.notice.className='agent-restart-notice';this.notice.setAttribute('role','status');this.notice.setAttribute('aria-label','Agent restart result');this.notice.hidden=true;document.body.append(this.notice);
  this.dialog.className='agent-close-dialog agent-restart-dialog';this.dialog.setAttribute('aria-label','Restart agent');this.feedback.setAttribute('role','status');this.confirm.className='danger';this.command.style.whiteSpace='pre-wrap';this.command.style.overflowWrap='anywhere';
  for(const b of [this.cancel,this.confirm,this.check,this.dismiss])b.type='button';
  this.choices.id='restart-model-options';this.model.setAttribute('list',this.choices.id);
  this.model.placeholder='Model name or alias';this.model.autocomplete='off';this.model.maxLength=200;
  this.model.spellcheck=false;this.model.autocapitalize='off';this.modelField.append(this.model);
  this.review.type='button';this.review.onclick=()=>void this.prepare(++this.epoch,this.model.value.trim());
  this.model.oninput=()=>{
   this.epoch++;this.receipt=undefined;this.command.textContent='';this.confirm.disabled=this.confirm.hidden=true;
   this.review.hidden=false;this.review.disabled=!this.model.value.trim();this.feedback.textContent='Review the command before restarting.';
  };
  this.model.onkeydown=event=>{if(event.key==='Enter'&&!event.isComposing){event.preventDefault();if(!this.review.hidden)this.review.click();}};
  this.confirm.classList.add('ui-danger');
  panel(this.dialog,this.heading,[this.description,this.modelField,this.choices,this.command,this.feedback],this.cancel,[this.cancel,this.review,this.confirm,this.check,this.dismiss],'form');
  document.body.append(this.dialog);
  this.cancel.onclick=()=>this.close();this.confirm.onclick=()=>void this.start();this.check.onclick=()=>void this.status(this.epoch,0);
  this.dismiss.onclick=()=>{if(this.target)localStorage.removeItem(this.key(this.target));this.close();};
  this.dialog.addEventListener('cancel',event=>{if(this.busy)event.preventDefault();else{clearTimeout(this.timer);this.epoch++;}});
 }
 private key(t:CardTarget){return 'cc.restart.'+JSON.stringify([t.host,t.session,t.window,t.pane]);}
 private close(){if(this.busy)return;clearTimeout(this.timer);this.epoch++;this.dialog.close();}
 private async request(path:string,body?:unknown):Promise<Receipt>{const response=await fetch(path,{method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',signal:AbortSignal.timeout(25000)});const data=await response.json();if(!response.ok)throw Error(data.error||'Restart unavailable');return data;}
 async open(target:CardTarget,change?:{current?:string|null;options:string[]}){
  if(this.busy)return;clearTimeout(this.timer);const epoch=++this.epoch;this.target={...target};this.receipt=undefined;this.confirm.disabled=true;this.confirm.hidden=false;this.check.hidden=this.dismiss.hidden=true;this.command.textContent='';this.description.textContent=target.label;this.heading.textContent=change?'Change model and restart?':'Restart agent in this pane?';
  this.dialog.setAttribute('aria-label',change?'Change model':'Restart agent');
  this.modelField.hidden=this.review.hidden=true;this.model.disabled=false;this.model.value='';
  this.feedback.textContent='Verifying the active session…';if(!this.dialog.open)this.dialog.showModal();this.cancel.focus();
  try{
   const pending=localStorage.getItem(this.key(target));
   if(pending){this.receipt={id:pending,state:'checking',note:'',provider:'',session:'',project:'',command:[]};this.confirm.hidden=true;this.check.hidden=false;this.dismiss.hidden=false;await this.status(epoch,0);return;}
   if(change){
    this.description.textContent=target.label+(change.current?' · Last reported model: '+change.current:'');
    this.choices.replaceChildren(...change.options.map(value=>new Option(value,value)));
    this.modelField.hidden=this.review.hidden=false;this.confirm.hidden=true;this.review.disabled=true;
    this.feedback.textContent='Enter a model supported by this harness. Suggestions come from agents on this machine. The harness checks availability at startup.';
    this.model.focus();return;
   }
   await this.prepare(epoch);
  }catch(error){if(epoch===this.epoch)this.feedback.textContent=String(error);}
 }
 private async prepare(epoch:number,model?:string){
  const target=this.target;if(!target||this.busy||model==='')return;
  this.review.disabled=true;this.feedback.textContent='Verifying the active session…';
  try{
   const {host,label,...fields}=target;
   const query=new URLSearchParams(fields);if(model)query.set('model',model);
   const receipt=await this.request(`/api/v1/hosts/${encodeURIComponent(host)}/agents/restart?${query}`);
   if(epoch!==this.epoch||!this.dialog.open)return;
   if(model&&(receipt.command.at(-2)!=='--model'||receipt.command.at(-1)!==model))throw Error('The server did not confirm this model.');
   this.confirm.hidden=false;this.review.hidden=true;this.receipt=receipt;this.describe(receipt);this.feedback.textContent='Unsaved agent work and active tools may be interrupted. Pending messages and drafts stay with the old process for review and are not resent.';this.confirm.disabled=false;this.cancel.focus();
  }catch(error){if(epoch===this.epoch){this.feedback.textContent=String(error);this.review.disabled=false;}}
 }
 private describe(r:Receipt){this.description.textContent=`${this.target?.label} · ${r.provider} · Session ${r.session} · ${r.project}${r.python_venv?" · Python venv: "+r.python_venv:""}. Replace this pane’s agent, its shell and child processes, then resume this exact conversation. The tmux window, pane and sibling panes remain. Card name, notes, color and pin carry over after verification.`;this.command.textContent=r.command.map(a=>JSON.stringify(a)).join(' ');}
 private async start(){
  const target=this.target,r=this.receipt;if(!target||!r||this.busy)return;
  // Save only an opaque receipt ID, before issuing the one human-confirmed POST.
  try{localStorage.setItem(this.key(target),r.id);}catch{this.feedback.textContent='Cannot remember this restart receipt in the browser. No restart was attempted.';return;}
  this.busy=true;this.model.disabled=true;this.confirm.disabled=this.cancel.disabled=true;this.feedback.textContent='Restarting once…';
  try{this.receipt=await this.request(`/api/v1/hosts/${encodeURIComponent(target.host)}/agents/restart`,{id:r.id});}
  catch(error){this.feedback.textContent=`${String(error)} Delivery is uncertain. Check status or inspect the pane; this action will not be retried.`;}
  finally{this.busy=false;this.cancel.disabled=false;this.confirm.hidden=true;this.check.hidden=this.dismiss.hidden=false;}
  await this.status(this.epoch,20);
 }
 private async status(epoch:number,remaining:number){
  const target=this.target,r=this.receipt;if(!target||!r)return;clearTimeout(this.timer);this.check.disabled=true;
  try{
   const receipt=await this.request(`/api/v1/hosts/${encodeURIComponent(target.host)}/agents/restart-status?${new URLSearchParams({id:r.id})}`);
   if(epoch!==this.epoch||!this.dialog.open)return;this.receipt=receipt;this.describe(receipt);this.feedback.textContent=receipt.note;
   if(receipt.state==='complete'){
    try{localStorage.removeItem(this.key(target));}catch{/* Server verification still establishes success. */}
    this.close();clearTimeout(this.noticeTimer);this.notice.textContent=`Agent restarted · ${target.label} · ${receipt.provider} session ${receipt.session.slice(0,8)} resumed.`;this.notice.hidden=false;this.noticeTimer=window.setTimeout(()=>{this.notice.hidden=true;},10000);
    void this.changed().catch(()=>{this.notice.textContent+=' Refresh Agents to see the updated process.';});
   }
   else if(remaining>0)this.timer=window.setTimeout(()=>void this.status(epoch,remaining-1),1500);
  }catch(error){if(epoch===this.epoch)this.feedback.textContent=`${String(error)} Inspect the pane before taking another action. Checking status never repeats the restart.`;}
  finally{if(epoch===this.epoch)this.check.disabled=false;}
 }
}
