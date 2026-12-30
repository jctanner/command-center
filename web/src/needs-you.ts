import {panel} from './ui/dialog';
import type {QueueTarget} from './queue';

type Ticket = {id:string;number:number;title:string;status:string;priority:string;next_action?:{owner:string;text:string}};
type Agent = {session:string;window:string;window_name:string;pane:string;status?:string;card?:{name:string};attention?:{instance:string};folder_trust?:{folder:string};activity?:{state:string;source:string}};
type Host = {id:string;name:string;connection_revision:string;error?:string;limited?:boolean;items:Agent[]};
type Row = {title:string;detail:string;open?:()=>Promise<void>;label?:string};
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text='')=>{const node=document.createElement(tag);node.textContent=text;return node;};
async function read<T>(path:string):Promise<T>{
 const r=await fetch('/api/v1/'+path,{cache:'no-store',signal:AbortSignal.timeout(20000)});
 if(!r.ok)throw Error('Unable to read '+path);
 return r.json();
}

export class NeedsYou {
 private dialog=el('dialog');
 private results=el('div');
 private status=el('p');
 private revision=0;
 private trigger?:HTMLButtonElement;
 constructor(private agent:(target:QueueTarget)=>Promise<void>,private ticket:(id:string)=>Promise<void>){
  this.dialog.className='needs-you-dialog';this.dialog.setAttribute('aria-label','Needs You');
  const refresh=el('button','Refresh'),close=el('button','Close');
  refresh.onclick=()=>void this.refresh();close.onclick=()=>this.dialog.close();
  refresh.className='ui-button';
  this.status.setAttribute('role','status');
  panel(this.dialog,el('h2','Needs You'),[this.status,this.results],close,[refresh,close]);
  this.dialog.onclose=()=>{this.revision++;this.trigger?.focus();};
  document.body.append(this.dialog);
 }
 open(trigger:HTMLButtonElement){
  if(this.dialog.open)return;
  this.trigger=trigger;this.dialog.showModal();void this.refresh();
 }
 private section(title:string,rows:Row[],empty:string){
  const section=el('section');section.append(el('h3',title));
  if(!rows.length)section.append(el('p',empty));
  for(const row of rows){
   const article=el('article');article.append(el('strong',row.title),el('p',row.detail));
   if(row.open){
    const button=el('button',row.label||'Open agent');
    button.onclick=()=>{
     button.disabled=true;
     const trigger=this.trigger;this.trigger=undefined;this.dialog.close();
     void row.open!().catch(e=>{if(trigger?.isConnected){this.open(trigger);this.status.textContent=String(e);}});
    };
    article.append(button);
   }
   section.append(article);
  }
  return section;
 }
 private async refresh(){
  const revision=++this.revision;this.status.textContent='Checking tickets and agent prompts…';this.results.replaceChildren();
  const [queue,board]=await Promise.allSettled([read<{hosts:Host[]}>('queue'),read<{tickets:Ticket[]}>('board/tickets')]);
  if(revision!==this.revision||!this.dialog.open)return;
  const human:Row[]=[], waiting:Row[]=[], unknown:Row[]=[];
  for(const host of queue.status==='fulfilled'?queue.value.hosts:[]){
   if(host.error){unknown.push({title:host.name,detail:'Machine unavailable. Its prompts could not be checked.'});continue;}
   if(host.limited)unknown.push({title:host.name,detail:'Agent inventory was limited. Some panes may not have been checked.'});
   let unreported=0;
   for(const item of host.items){
    if(item.status==='disconnected')continue;
    const state=item.activity?.state, source=item.activity?.source, instance=item.attention?.instance;
    const title=`${item.card?.name||item.window_name} · ${host.name}`;
    const open=instance?()=>this.agent({host:host.id,connection:host.connection_revision,session:item.session,window:item.window,pane:item.pane,instance}):undefined;
    if(item.folder_trust&&instance)human.push({title,detail:`Review folder trust for ${item.folder_trust.folder}.`,open});
    else if(state==='approval'&&source==='acp_broker'&&instance)human.push({title,detail:'Review the pending tool permission.',open});
    else if(state==='approval'&&source==='pi_bridge'&&instance)human.push({title,detail:'pi reports that it needs input. Its native dialog may require tmux.',open});
    else if(state==='approval')unknown.push({title,detail:'Possible input prompt. Open the agent to verify what it needs.',open});
    else if(state==='unknown'||!state)unreported++;
   }
   if(unreported)unknown.push({title:host.name,detail:`${unreported} agent${unreported===1?' has':'s have'} no verified live state. That does not mean they need input.`});
  }
  const priorities=['urgent','high','normal','low'];
  const tickets=board.status==='fulfilled'?board.value.tickets: [];
  for(const t of [...tickets].sort((a,b)=>priorities.indexOf(a.priority)-priorities.indexOf(b.priority)||b.number-a.number)){
   const action=t.next_action;
   if(t.status==='done'||!action?.owner||!action.text.trim())continue;
   const row={title:`CC-${t.number} · ${t.title}`,detail:action.text,open:()=>this.ticket(t.id),label:'Open ticket'};
   if(action.owner==='human')human.push(row);
   else if(action.owner==='agent'||action.owner==='external')waiting.push({...row,detail:`${action.owner==='agent'?'Agent':'External dependency'} · ${row.detail}`});
  }
  if(queue.status==='rejected')unknown.push({title:'Agents',detail:'Live agent inventory could not be read.'});
  if(board.status==='rejected')unknown.push({title:'Tickets',detail:'Recorded ticket next actions could not be read.'});
  this.status.textContent=queue.status==='fulfilled'&&board.status==='fulfilled'?'Snapshot of current prompts and recorded ticket actions. Refresh to check again.':'Some sources were unavailable. This view may be incomplete.';
  this.results.append(this.section('Waiting on you',human,'No verified prompts or recorded actions for you.'),this.section('Waiting elsewhere',waiting,'No recorded agent or external actions.'),this.section('CC can’t verify',unknown,'No verification gaps in this snapshot.'));
 }
}
