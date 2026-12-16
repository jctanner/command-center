import type {QueueTarget} from './queue';

export type Review={
 title:string;original:string;
 choices:{label:string;send:()=>Promise<void>}[];
};
export type ApprovalCard={
 key:string;target:QueueTarget;label:string;prompt:string;input:boolean;
 inspect:()=>Promise<Review[]>;
};

function node<K extends keyof HTMLElementTagNameMap>(tag:K,text=''){
 const el=document.createElement(tag);el.textContent=text;return el;
}
function risk(title:string,original:string){
 const request=title+'\n'+original;
 if(/\bgit push\b/i.test(request))return 'This can publish local commits to a remote repository. Check the destination and branch. A forced push can replace other people’s work.';
 if(/\b(rm|delete|truncate|drop|reset --hard)\b/i.test(request))
  return 'This request mentions removal or destructive changes. Check the exact targets and whether the data can be recovered.';
 if(/\b(push|publish|deploy|upload|curl|wget|ssh|fetch)\b/i.test(request))
  return 'This may contact another system, transfer data or change shared state. Check the destination and what will be sent.';
 if(/\b(cargo test|npm test|pytest)\b/i.test(request))return 'This mentions project tests. Tests execute code and can write files or contact services with the agent’s permissions.';
 if(/\b(write|edit|patch|modify|overwrite)\b/i.test(title))
  return 'The agent wants to change files. Check the paths and diff for overwrites or unrelated edits.';
 if(/\b(read|access)\b/i.test(title))
  return 'The agent requests access to data. Check whether the scope includes private files or credentials.';
 return 'Allowing this tool can run code or change files with the agent’s permissions. Check the request and its scope before choosing.';
}

// Only an expanded live card obtains a grant. No prompt, choice or grant is saved as a decision.
export class CommandApprovals{
 readonly element=node('section');
 private cards=new Map<string,HTMLElement>();
 private expanded?:HTMLElement;
 private expiry?:number;
 private attempts=new Map<string,string>();
 constructor(private open:(target:QueueTarget)=>void,private refresh:()=>void){
  this.element.className='cmd-approvals';
  this.element.setAttribute('aria-label','Live worker requests');
 }
 get count(){return this.cards.size;}
 collapse(){
  clearTimeout(this.expiry);
  this.expanded?.remove();
  this.expanded=undefined;
 }
 update(items:ApprovalCard[]){
  const keys=new Set(items.map(i=>i.key));
  for(const [key,card] of this.cards){
   if(keys.has(key))continue;
   if(this.expanded&&card.contains(this.expanded))this.collapse();
   card.remove();this.cards.delete(key);
   this.attempts.delete(key);
  }
  for(const item of items){
   if(this.cards.has(item.key))continue;
   const card=node('article'),review=node('button');
   review.append(node('small',item.input?'Input required':'Approval required'),node('strong',item.label),node('span',item.prompt));
   review.onclick=()=>{
    const wasOpen=this.expanded?.parentElement===card;
    this.collapse();
    if(wasOpen)return;
    const body=node('div');
    this.expanded=body;card.append(body);
    void this.inspect(item,body);
   };
   card.append(review);this.element.append(card);this.cards.set(item.key,card);
  }
  this.element.hidden=!this.count;
 }
 private async inspect(item:ApprovalCard,body:HTMLElement){
  const feedback=node('p','Checking the live request…'),open=node('button','Open agent');
  open.onclick=()=>this.open(item.target);
  feedback.setAttribute('role','status');
  body.append(feedback,open);
  if(this.attempts.has(item.key)){feedback.textContent=this.attempts.get(item.key)!;return;}
  try{
   const started=Date.now();
   const reviews=await item.inspect();
   if(body!==this.expanded)return;
   feedback.textContent=reviews.some(r=>r.choices.length)?'Your choice goes directly to the agent. Persistent permissions also affect future requests.':'No verified choices. Inspect the agent in Tmux to respond.';
   const expire=()=>{
    if(body!==this.expanded||this.attempts.has(item.key))return;
    body.querySelectorAll('section button').forEach(b=>(b as HTMLButtonElement).disabled=true);
    feedback.textContent='Close and reopen this card to verify the request again.';
   };
   this.expiry=window.setTimeout(expire,110000-(Date.now()-started));
   for(const review of reviews){
    const section=node('section'),actions=node('div');
    section.append(node('h3',review.title),node('p',review.choices.length?risk(review.title,review.original):'CC cannot verify the requested action or its scope.'),node('pre',review.original),actions);
    actions.className='cmd-actions';
    for(const choice of review.choices){
     const button=node('button',choice.label);
     button.onclick=async event=>{
      if(!event.isTrusted||body!==this.expanded||!body.isConnected||this.attempts.has(item.key))return;
      if(Date.now()-started>=110000){expire();return;}
      this.attempts.set(item.key,'Submitting choice…');
      feedback.textContent='Submitting choice…';
      body.querySelectorAll('section button').forEach(b=>(b as HTMLButtonElement).disabled=true);
      let result='Choice submitted. Waiting for the agent to continue.';
      try{await choice.send();}
      catch(e){result=String(e)+' Check the agent before taking further action. Nothing will retry automatically.';}
      if(this.cards.has(item.key))this.attempts.set(item.key,result);
      feedback.textContent=result;
      this.refresh();
     };
     actions.append(button);
    }
    body.insertBefore(section,feedback);
   }
  }catch(e){feedback.textContent=String(e);this.refresh();}
 }
}
