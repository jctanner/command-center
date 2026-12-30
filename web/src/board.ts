import {confirmAction,panel} from './ui/dialog';
import {dialogClose} from './dialog-close';
import type {Host} from './machines';
import {compactClient,compactViewport} from './layout';
import type {QueueTarget} from './queue';
export type TicketContext={host:string;endpoint?:string|null;session:string;session_name:string;window:string;window_number?:number|null;window_name:string;pane:string;path:string;provider:string;model:string;conversation:string};
type Result={recorded_target?:{session:string;session_name?:string;window:string;pane:string};session_name?:string;verified_conversation?:{session:string;candidate_id:string;verified_at?:number};folder_trust?:{folder:string;title:string}|null;identity?:string;conversation?:string;replacement?:boolean;found?:boolean;running?:boolean;exited?:boolean;session?:string;window?:string;pane?:string;provider?:string;project?:string};
type Run={pre_trust?:boolean;python_venv?:string|null;approval_policy?:string|null;target_session?:string|null;target_session_name?:string|null;id:string;host:string;endpoint:string;project:string;provider:string;model?:string|null;prompt:string;created_at:number;checked_at?:number;result?:Result|null;released:boolean};
type Check={id:string;text:string;done:boolean};
type UpstreamTicket={label:string;url:string};
type NextAction={owner:string;text:string};
type Ticket={next_action?:NextAction;upstream?:UpstreamTicket[];id:string;number:number;revision:string;title:string;description:string;status:string;priority:string;context:TicketContext;checklist:Check[];runs:Run[];updated_at:number};
type Card=Pick<Ticket,'id'|'number'|'revision'|'title'|'status'|'priority'|'context'|'updated_at'>&{checks:number;checked:number;run?:Run|null};
type Prepared={pre_trust?:boolean;python_venv?:string|null;approval_policy?:string|null;token:string;launch_id:string;project:string;provider:string;model?:string|null};
const statuses=[['backlog','Backlog'],['ready','Ready'],['in_progress','In progress'],['review','Review'],['blocked','Blocked'],['done','Done']];
const e=<K extends keyof HTMLElementTagNameMap>(tag:K,text='')=>{const n=document.createElement(tag);n.textContent=text;return n;};
const button=(text:string,fn:()=>void)=>{const b=e('button',text);b.type='button';b.onclick=fn;return b;};
const empty=():TicketContext=>({host:'',session:'',session_name:'',window:'',window_name:'',pane:'',path:'',provider:'',model:'',conversation:''});
// getRandomValues also works over the explicitly trusted HTTP LAN/tailnet listeners.
function uuid(){return crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),(v,i)=>(i===6?(v&15)|64:i===8?(v&63)|128:v).toString(16).padStart(2,'0')).join('').replace(/^(........)(....)(....)(....)(............)$/,'$1-$2-$3-$4-$5');}
function labelBytes(value:string,limit:number){let text='';const encoder=new TextEncoder();for(const char of value){if(encoder.encode(text+char).length>limit)break;text+=char;}return text;}
function select(values:string[][],label:string){const n=e('select');n.setAttribute('aria-label',label);for(const [value,text] of values){const o=e('option',text);o.value=value;n.append(o);}return n;}
export class TicketBoard {
 private root=document.getElementById('board-pane')!;private visible=false;private hosts:Host[]=[];private tickets:Card[]=[];private feedback=e('p');private lanes=e('div');private filter=select([['','All columns'],...statuses],'Board column');private search=e('input');private dialog=e('dialog');private editor=e('div');private detailFeedback=e('p');private current?:Ticket;private version=0;private draft?:Ticket;private dirty=false;private busy=false;private launching=false;private timer=0;
 private launchDialog=e('dialog');private launchFields=e('div');private launchFeedback=e('p');private launchTicket?:Ticket;private prepared?:Prepared;private launchVersion=0;private machine=e('select');private destination=e('select');private sessionName=e('input');private project=e('select');private path=e('input');private provider=select([['codex','Codex'],['claude','Claude'],['pi','pi'],['goose','Goose']],'Ticket agent provider');private model=e('input');private venv=e('input');private preTrust=e('input');private approvalPolicy=select([['','Harness default'],['approve-for-me','Automatic review (workspace-write)']],'Ticket Codex approval policy');private windowName=e('input');private cardName=e('input');private prompt=e('textarea');private confirm=button('Start agent',()=>void this.launch());private checkProject=button('Check project',()=>void this.prepare());private launchCancel=button('Cancel',()=>{if(!this.launching)this.launchDialog.close();});
 private dragging='';private view:'board'|'list'='board';private sort=select([['updated','Recently updated'],['number','Ticket number'],['priority','Priority']],'Sort tickets');private boardView=button('Board',()=>this.setView('board'));private listView=button('List',()=>this.setView('list'));private detailRequest=0;private descriptionEditing=false;private titleObserver?:ResizeObserver;
 private activity:Record<string,{folder_trust?:{title:string;folder:string}|null;state:string;needs_attention:boolean;reason:string}>={};
 constructor(private terminal:(target:QueueTarget)=>Promise<void>,private files:(host:string,path:string)=>Promise<void>,private agent:(target:QueueTarget)=>Promise<void>){
  this.root.className='ticket-board';
  try{if(localStorage.getItem('cc.tickets.view')==='list')this.view='list';}catch{/* Optional preference. */}
  const heading=e('div');heading.className='board-toolbar';
  this.search.type='search';this.search.placeholder='Filter tickets';this.search.setAttribute('aria-label','Filter tickets');this.search.oninput=()=>this.render();this.filter.options[0].textContent='All statuses';this.filter.onchange=()=>this.render();this.sort.onchange=()=>this.render();
  const views=e('div');views.className='ticket-view-switch';views.setAttribute('role','group');views.setAttribute('aria-label','Ticket view');this.boardView.setAttribute('aria-label','Board view');this.listView.setAttribute('aria-label','List view');views.append(this.boardView,this.listView);
  const refresh=button('Refresh board',()=>void this.refresh());refresh.className='ticket-refresh';refresh.setAttribute('aria-label','Refresh board');
  const needsYou=button('Needs You',()=>{});needsYou.id='tickets-needs-you';needsYou.setAttribute('aria-haspopup','dialog');
  this.feedback.setAttribute('role','status');heading.append(e('h1','Tickets'),views,button('New ticket',()=>void this.create()),needsYou,this.search,this.filter,this.sort,refresh);
  this.lanes.className='board-lanes';this.root.append(heading,this.feedback,this.lanes);
  this.dialog.className='ticket-dialog';this.dialog.setAttribute('aria-label','Ticket');this.editor.className='ticket-editor';this.detailFeedback.setAttribute('role','status');this.dialog.append(this.editor);document.body.append(this.dialog);
  compactViewport.addEventListener('change',()=>{if(this.dialog.open)this.moveAttributes?.()});
  this.dialog.addEventListener('close',()=>{this.moveAttributes=undefined;this.detailRequest++;this.titleObserver?.disconnect();});
  this.dialog.addEventListener('cancel',event=>{event.preventDefault();void this.dismissEditor();});
  this.launchDialog.className='agent-launch-dialog ticket-launch-dialog';this.launchDialog.setAttribute('aria-label','Start ticket agent');this.launchFields.className='agent-launch-fields';this.machine.setAttribute('aria-label','Ticket agent machine');this.destination.setAttribute('aria-label','Ticket agent tmux destination');this.sessionName.setAttribute('aria-label','Ticket named tmux session');this.sessionName.maxLength=64;this.sessionName.placeholder='work';this.project.setAttribute('aria-label','Ticket agent project');this.path.setAttribute('aria-label','Ticket agent directory');this.venv.setAttribute('aria-label','Ticket Python venv');this.venv.placeholder='Project default, or venv path';this.venv.maxLength=4096;this.model.setAttribute('aria-label','Ticket agent model');this.model.placeholder='Harness default';this.model.maxLength=200;this.windowName.setAttribute('aria-label','Tmux window name');this.windowName.maxLength=120;this.windowName.placeholder='Automatic';this.cardName.setAttribute('aria-label','Agent card name');this.cardName.maxLength=240;this.cardName.placeholder='Automatic';this.prompt.setAttribute('aria-label','Initial ticket prompt');this.prompt.rows=12;this.prompt.maxLength=24000;
  this.preTrust.type='checkbox';this.preTrust.setAttribute('aria-label','Trust exact ticket directory for this launch');
  for(const [label,control] of [['Machine',this.machine],['Project',this.project],['Directory',this.path],['Tmux destination',this.destination],['Session name (create or reuse)',this.sessionName],['Window name (optional)',this.windowName],['Agent card name (optional)',this.cardName],['Harness',this.provider],['Model (optional)',this.model],['Python venv (optional override)',this.venv],['Codex approval policy',this.approvalPolicy],['Trust exact directory for this launch (Claude/Codex; default off)',this.preTrust],['Initial prompt — review before starting',this.prompt]] as [string,HTMLElement][]){const l=e('label',label);l.append(control);this.launchFields.append(l);}
  this.preTrust.onchange=()=>this.invalidateLaunch();this.sessionName.closest('label')!.hidden=true;this.destination.onchange=()=>{this.sessionName.closest('label')!.hidden=this.destination.value!=='named';this.invalidateLaunch();};this.approvalPolicy.onchange=()=>this.invalidateLaunch();this.machine.onchange=()=>{this.preTrust.checked=false;this.approvalPolicy.value='';this.model.value='';void this.loadProjects();};this.provider.onchange=()=>{this.preTrust.checked=false;this.preTrust.disabled=!['claude','codex'].includes(this.provider.value);this.approvalPolicy.value='';this.approvalPolicy.disabled=this.provider.value!=='codex';this.model.value='';this.invalidateLaunch();};for(const n of [this.path,this.model,this.venv,this.prompt,this.windowName,this.cardName,this.sessionName])n.oninput=()=>{if(n===this.path)this.preTrust.checked=false;this.invalidateLaunch();};this.project.onchange=()=>{this.preTrust.checked=false;this.venv.value='';this.path.value=this.project.value;this.path.readOnly=!!this.project.value;this.invalidateLaunch();};this.launchFeedback.setAttribute('role','status');
  this.confirm.classList.add('ui-primary');
  panel(this.launchDialog,e('h2','Start agent from ticket'),[
    e('p','Starts an interactive agent in a dedicated session or a new window. Normal CLI permissions apply.'),
    this.launchFields,this.launchFeedback
  ],this.launchCancel,[this.checkProject,this.launchCancel,this.confirm]);
  document.body.append(this.launchDialog);this.launchDialog.addEventListener('cancel',ev=>{if(this.launching)ev.preventDefault();else this.launchVersion++;});this.confirm.disabled=true;
 }
 setHosts(hosts:Host[]){this.hosts=hosts;if(this.visible)this.render();}
 setVisible(value:boolean){if(this.visible===value)return;this.visible=value;clearTimeout(this.timer);if(value){void this.refresh();this.poll();}else{this.version++;}}
 private poll(){this.timer=window.setTimeout(()=>{if(this.visible){void this.loadActivity();this.poll();}},15000);}
 private async request<T>(path:string,body?:unknown):Promise<T>{const r=await fetch('/api/v1/board/'+path,{method:body===undefined?'GET':'POST',headers:body===undefined?undefined:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(30000),cache:'no-store'});const v=await r.json();if(!r.ok)throw Error(v.error||'Ticket request failed');return v;}
 async refresh(){const version=++this.version;this.feedback.textContent='Loading board…';try{const v=await this.request<{tickets:Card[]}>('tickets');if(version!==this.version)return;this.tickets=v.tickets;this.render();this.feedback.textContent=this.tickets.length?`${this.tickets.length} tickets`:'No tickets yet. Create one here or from Terminal / AI Queue.';void this.loadActivity();}catch(x){if(version===this.version)this.feedback.textContent=String(x);}}
 private async loadActivity(){if(!this.visible)return;try{const v=await this.request<{items:Record<string,{folder_trust?:{title:string;folder:string}|null;state:string;needs_attention:boolean;reason:string}>}>('activity');if(this.visible){this.activity=v.items;this.render();this.updateTrustNotice();}}catch{if(this.visible){this.activity={};this.render();}}}
 private hostName(id:string){return this.hosts.find(h=>h.id===id)?.name||id||'No machine';}
 private setView(view:'board'|'list'){this.view=view;try{localStorage.setItem('cc.tickets.view',view);}catch{/* Optional preference. */}this.render();}
 private filteredTickets(){
  const query=this.search.value.trim().toLowerCase();
  const result=this.tickets.filter(t=>(!this.filter.value||t.status===this.filter.value)&&`${t.title} CC-${t.number} ${this.hostName(t.context.host)} ${t.context.path} ${t.context.provider} ${t.context.model}`.toLowerCase().includes(query));
  return result.sort((a,b)=>this.sort.value==='number'?a.number-b.number:this.sort.value==='priority'?['urgent','high','normal','low'].indexOf(a.priority)-['urgent','high','normal','low'].indexOf(b.priority)||b.updated_at-a.updated_at:b.updated_at-a.updated_at||b.number-a.number);
 }
 private agentState(t:Card){
  const run=t.run;
  if(!run||run.released)return '';
  const a=this.activity[t.id];
  // A launch receipt records a past observation. Done cards need current evidence.
  if(t.status==='done'&&(!a?.state||a.state==='disconnected'||a.state==='unknown'))return '';
  if(a?.state==='awaiting_trust')return a.folder_trust?.title||'Needs folder trust';
  if(a?.needs_attention)return 'Needs attention';
  if(a?.state)return a.state;
  return !run.result?'Launch uncertain — check':run.result.exited?'Exited — review result':run.result.running?'Agent launched · status unknown':'Check launch';
 }
 private render(){
  if(this.dragging)return;
  this.boardView.setAttribute('aria-pressed',String(this.view==='board'));this.listView.setAttribute('aria-pressed',String(this.view==='list'));
  const tickets=this.filteredTickets(),top=this.lanes.scrollTop,left=this.lanes.scrollLeft;
  this.lanes.className=this.view==='list'?'board-lanes ticket-list-view':'board-lanes';
  if(this.view==='list')this.renderList(tickets);
  else this.lanes.replaceChildren(...statuses.filter(([s])=>!this.filter.value||this.filter.value===s).map(([status,label])=>{
    const lane=e('section');lane.className='board-lane';lane.dataset.status=status;lane.setAttribute('aria-label',label);
    const cards=tickets.filter(t=>t.status===status);lane.append(e('h2',`${label} · ${cards.length}`));
    lane.ondragover=ev=>ev.preventDefault();lane.ondrop=ev=>{ev.preventDefault();const id=ev.dataTransfer?.getData('application/x-cc-ticket')||this.dragging;this.dragging='';const t=this.tickets.find(t=>t.id===id);if(t&&t.status!==status)void this.move(t,status);};
    for(const t of cards){
      const card=e('article');card.className='ticket-card';card.draggable=true;card.dataset.ticketId=t.id;
      card.ondragstart=ev=>{this.dragging=t.id;ev.dataTransfer?.setData('application/x-cc-ticket',t.id);};card.ondragend=()=>{this.dragging='';};
      const meta=e('div');meta.className='ticket-card-meta';meta.append(e('small',`CC-${t.number}`));
      if(['high','urgent'].includes(t.priority)){const priority=e('span',t.priority);priority.className='ticket-priority';priority.dataset.priority=t.priority;meta.append(priority);}
      if(t.checks){const check=e('small',`${t.checked}/${t.checks}`);check.title='Checklist progress';meta.append(check);}
      const open=button(t.title,()=>void this.open(t.id));open.className='ticket-card-title';open.title=t.title;card.append(meta,open);
      const footer=e('div');footer.className='ticket-card-footer';
      if(t.context.host){const machine=e('span',this.hostName(t.context.host));machine.title=machine.textContent||'';footer.append(machine);}
      if(t.context.provider)footer.append(e('span',t.context.provider));
      const state=this.agentState(t);if(state){const badge=e('span',state);badge.className='ticket-agent-state';badge.title=this.activity[t.id]?.reason||state;footer.append(badge);}
      if(footer.childNodes.length)card.append(footer);lane.append(card);
    }
    if(!cards.length){const empty=e('p','No tickets');empty.className='ticket-lane-empty';lane.append(empty);}
    return lane;
  }));
  this.lanes.scrollTop=top;this.lanes.scrollLeft=left;this.updateDetailNavigation(tickets);
 }
 private renderList(tickets:Card[]){
  const table=e('table');table.className='ticket-table';table.setAttribute('aria-label','Tickets');const head=e('thead'),header=e('tr');
  for(const label of ['Ticket','Title','Status','Priority','Machine','Agent','Updated']){const th=e('th',label);th.scope='col';header.append(th);}head.append(header);
  const body=e('tbody');
  for(const t of tickets){
    const row=e('tr');row.dataset.ticketId=t.id;row.classList.toggle('selected',t.id===this.current?.id);
    const number=e('td',`CC-${t.number}`),title=e('td'),open=button(t.title,()=>void this.open(t.id));open.className='ticket-list-title';title.append(open);
    const status=e('td'),badge=e('span',statuses.find(([v])=>v===t.status)?.[1]||t.status);badge.className='ticket-status';badge.dataset.status=t.status;status.append(badge);
    const priority=e('td',t.priority),machine=e('td',t.context.host?this.hostName(t.context.host):'—'),agent=e('td',[t.context.provider,t.context.model].filter(Boolean).join(' · ')||'—'),updated=e('td');
    priority.dataset.priority=t.priority;machine.title=machine.textContent||'';agent.title=agent.textContent||'';
    const date=new Date(t.updated_at*1000);updated.textContent=date.toLocaleDateString(undefined,{month:'short',day:'numeric'});updated.title=date.toLocaleString();
    row.append(number,title,status,priority,machine,agent,updated);body.append(row);
  }
  table.append(head,body);this.lanes.replaceChildren(table);
  if(!tickets.length){const empty=e('p','No tickets match these filters.');empty.className='ticket-list-empty';this.lanes.append(empty);}
 }
 private updateDetailNavigation(tickets:Card[]){
  if(!this.draft?.number)return;
  const index=tickets.findIndex(t=>t.id===this.draft!.id);
  const previous=this.editor.querySelector<HTMLButtonElement>('[aria-label="Previous ticket"]'),next=this.editor.querySelector<HTMLButtonElement>('[aria-label="Next ticket"]'),position=this.editor.querySelector('.ticket-detail-position');
  if(previous)previous.disabled=index<=0;if(next)next.disabled=index<0||index>=tickets.length-1;
  if(position)position.textContent=index>=0?`${index+1} of ${tickets.length}`:'Outside filters';
 }
 private browseTicket(direction:number){if(!this.current||this.busy)return;const tickets=this.filteredTickets(),index=tickets.findIndex(t=>t.id===this.current!.id),next=tickets[index+direction];if(index>=0&&next)void this.open(next.id);}
 private async move(t:Card,status:string){try{await this.request(`tickets/${t.id}/move`,{revision:t.revision,status});await this.refresh();}catch(x){this.feedback.textContent=String(x);}}
 async create(context:Partial<TicketContext>={}){if(this.dialog.open)return;this.descriptionEditing=true;this.detailRequest++;this.current=undefined;this.draft={id:uuid(),number:0,revision:'',title:'',description:'',upstream:[],status:'backlog',priority:'normal',context:{...empty(),...context},checklist:[],runs:[],updated_at:0};this.dirty=false;this.drawDetail();this.dialog.showModal();this.editor.querySelector<HTMLTextAreaElement>('[aria-label="Ticket title"]')?.focus();}
 async open(id:string){
  if(this.busy||this.dirty&&this.dialog.open&&!await confirmAction('Discard unsaved ticket changes?', 'Discard changes', 'Unsaved ticket',true))return;
  const request=++this.detailRequest;
  try{const ticket=await this.request<Ticket>(`tickets/${id}`);if(request!==this.detailRequest)return;this.current=ticket;this.draft=structuredClone(ticket);this.descriptionEditing=false;this.dirty=false;this.drawDetail();this.render();if(!this.dialog.open)this.dialog.showModal();}
  catch(x){if(request===this.detailRequest)(this.dialog.open?this.detailFeedback:this.feedback).textContent=String(x);}
 }
 private moveAttributes?:()=>void;
 private async dismissEditor(){
  if(this.busy||(this.dirty&&!await confirmAction('Discard unsaved ticket changes?', 'Discard changes', 'Unsaved ticket',true)))return;
  this.dirty=false;this.detailRequest++;this.dialog.close();
 }
 private drawDetail(){const t=this.draft;if(!t)return;this.titleObserver?.disconnect();this.editor.replaceChildren();this.detailFeedback.textContent='';const h=e('h2',t.number?`CC-${t.number}`:'New ticket');const fields=e('div');fields.className='ticket-fields';const input=(label:string,value:string,changed:(v:string)=>void,multi=false)=>{const n=multi?e('textarea'):e('input');n.value=value;n.setAttribute('aria-label',label);if(n instanceof HTMLTextAreaElement)n.rows=8;n.oninput=()=>{changed(n.value);this.dirty=true;this.detailRequest++;};const l=e('label',label);l.append(n);fields.append(l);return n;};const title=input('Ticket title',t.title,v=>t.title=v,true) as HTMLTextAreaElement;title.rows=1;title.maxLength=240;title.className='ticket-title-input';
  const sizeTitle=()=>{title.style.height='auto';title.style.height=`${title.scrollHeight}px`;};
  title.oninput=()=>{title.value=title.value.replace(/[\r\n]+/g,' ');t.title=title.value;this.dirty=true;this.detailRequest++;sizeTitle();};
  title.onkeydown=event=>{if(event.key==='Enter')event.preventDefault();};
  let titleWidth=0;this.titleObserver=new ResizeObserver(([entry])=>{if(entry.contentRect.width!==titleWidth){titleWidth=entry.contentRect.width;sizeTitle();}});this.titleObserver.observe(title);const desc=input('Ticket Markdown description',t.description,v=>t.description=v,true);desc.maxLength=24000;const status=select(statuses,'Ticket status');status.value=t.status;status.onchange=()=>{t.status=status.value;this.dirty=true;this.detailRequest++;};const priority=select([['low','Low'],['normal','Normal'],['high','High'],['urgent','Urgent']],'Ticket priority');priority.value=t.priority;priority.onchange=()=>{t.priority=priority.value;this.dirty=true;this.detailRequest++;};fields.append(status,priority);
  const preview=e('div');preview.className='ticket-markdown';const descriptionLabel=desc.closest('label')!;
  const previewButton=button('',()=>{this.descriptionEditing=!this.descriptionEditing;void showDescription();});
  const showDescription=async()=>{
    descriptionLabel.hidden=!this.descriptionEditing;preview.hidden=this.descriptionEditing;previewButton.textContent=this.descriptionEditing?'Preview Markdown':'Edit Markdown';
    if(this.descriptionEditing)return;
    const [{default:DOMPurify},{marked}]=await Promise.all([import('dompurify'),import('marked')]);if(t!==this.draft||this.descriptionEditing)return;
    preview.innerHTML=DOMPurify.sanitize(marked.parse(t.description,{async:false}) as string,{FORBID_TAGS:['img','style','iframe','form','object','embed','video','audio'],FORBID_ATTR:['style','src','srcset']});
    for(const link of preview.querySelectorAll('a')){link.target='_blank';link.rel='noopener noreferrer';if(!/^https?:\/\//i.test(link.getAttribute('href')||''))link.removeAttribute('href');}
    for(const c of preview.querySelectorAll('input'))c.disabled=true;
    if(!t.description.trim())preview.append(e('p','No description yet.'));
  };
  void showDescription();
  const context=e('details');context.className='ticket-context';context.append(e('summary','Machine, tmux and agent context (optional)'));const host=select([['','No machine'],...this.hosts.map(h=>[h.id,h.name])],'Ticket machine');host.value=t.context.host;host.onchange=()=>{t.context.host=host.value;t.context.endpoint=undefined;t.context.session='';t.context.window='';t.context.pane='';t.context.session_name='';t.context.window_name='';t.context.window_number=null;this.dirty=true;this.detailRequest++;this.drawDetail();};context.append(host);const savedParent=fields;context.open=!!t.number;const contextFields=e('div');contextFields.className='ticket-fields';for(const [field,label] of [['path','Directory'],['session','Tmux session ID'],['session_name','Tmux session name'],['window','Tmux window ID'],['window_name','Tmux window name'],['pane','Tmux pane ID'],['provider','Agent harness'],['model','Agent model'],['conversation','Agent conversation / session']] as [keyof TicketContext,string][]){const n=e('input');n.value=String(t.context[field]||'');n.setAttribute('aria-label',label);n.oninput=()=>{(t.context as unknown as Record<string,unknown>)[field]=n.value;this.dirty=true;this.detailRequest++;};const l=e('label',label);l.append(n);contextFields.append(l);}const windowNumber=e('input');windowNumber.type='number';windowNumber.min='0';windowNumber.value=t.context.window_number==null?'':String(t.context.window_number);windowNumber.setAttribute('aria-label','Tmux window number');windowNumber.oninput=()=>{t.context.window_number=windowNumber.value===''?null:Number(windowNumber.value);this.dirty=true;this.detailRequest++;};contextFields.append(windowNumber);context.append(contextFields);
  const checklist=e('section');checklist.className='ticket-checklist';const drawChecks=()=>{checklist.replaceChildren(e('h3','Checklist'));for(const c of t.checklist){const row=e('div');const done=e('input');done.type='checkbox';done.checked=c.done;done.setAttribute('aria-label',`Done: ${c.text}`);done.onchange=()=>{c.done=done.checked;this.dirty=true;this.detailRequest++;};const text=e('input');text.value=c.text;text.maxLength=500;text.setAttribute('aria-label','Checklist item');text.oninput=()=>{c.text=text.value;this.dirty=true;this.detailRequest++;};row.append(done,text,button('Remove',()=>{t.checklist=t.checklist.filter(v=>v.id!==c.id);this.dirty=true;this.detailRequest++;drawChecks();}));checklist.append(row);}checklist.append(button('Add checklist item',()=>{if(t.checklist.length<100){t.checklist.push({id:uuid(),text:'',done:false});this.dirty=true;this.detailRequest++;drawChecks();}}));};drawChecks();
  const actions=e('div');actions.className=this.current?'ticket-actions':'ticket-actions ticket-actions-new';const save=button('Save ticket',()=>void this.save());save.className='ui-button ui-primary';if(this.current){const start=button('Start agent',()=>{if(this.dirty){this.detailFeedback.textContent='Save your ticket changes before launching.';return;}void this.openLaunch(this.current!);});const active=[...t.runs].reverse().find(r=>!r.released);start.disabled=!!active;actions.append(start);if(active){const run=e('section');run.className='ticket-run';run.append(e('h3','Agent launch'),e('p',`${active.provider} · ${active.model||'Harness default'} · ${active.approval_policy==='approve-for-me'?'Automatic review (workspace-write) · ':''}${this.hostName(active.host)} · ${active.project} · ${active.pre_trust?'Human preauthorized exact-folder trust · ':''}${active.python_venv?'Python venv: '+active.python_venv+' · ':''}${active.target_session_name?'Named session: '+active.target_session_name:active.target_session?'New window in '+active.target_session:'Dedicated session'}`),e('p',active.result?.folder_trust?'Needs folder trust: '+active.result.folder_trust.folder+'. Open this agent in Agents to review and answer.':active.result?.replacement?'The foreground agent changed. Saved launch context is retained; check the terminal.':active.result?.exited?'Agent exited. Review its result before marking Done.':active.result?.running?'Agent launched. See AI Queue for live work and approvals.':'Delivery uncertain or still starting. Check the existing launch; it will not be retried.'));const liveStatus=run.querySelectorAll('p')[1];if(liveStatus){liveStatus.dataset.ticketTrust=t.id;liveStatus.dataset.fallback=liveStatus.textContent||'';}if(active.result?.conversation)run.append(e('p',`Conversation: ${active.result.conversation}`));const prompt=e('details');prompt.append(e('summary','Submitted prompt'),e('pre',active.prompt));run.append(prompt,button('Check launch',()=>void this.check(t)),button('Allow another agent',async()=>{if(await confirmAction('The previous agent must have exited, or the checked launch must be absent. Allow a separate new launch?', 'Allow another agent', 'Release launch receipt?') && this.draft===t)void this.release(t);}));this.editor.append(run);}
   for(const [label,kind] of [['Open terminal','terminal'],['Open files','files'],['Open agent conversation','agent']]){const b=button(label,()=>void this.navigate(t,kind));if(kind==='terminal')b.hidden=compactClient();actions.append(b);}}
  if(!this.current)actions.append(button('Cancel',()=>void this.dismissEditor()));
  actions.append(save);
  const header=e('header');header.className='ticket-detail-header';
  const navigation=e('div');navigation.className='ticket-detail-navigation';
  const filtered=this.filteredTickets(),index=filtered.findIndex(v=>v.id===t.id);
  const previous=button('←',()=>this.browseTicket(-1)),next=button('→',()=>this.browseTicket(1));previous.append(e('span',' Previous'));next.prepend(e('span','Next '));previous.setAttribute('aria-label','Previous ticket');next.setAttribute('aria-label','Next ticket');previous.disabled=index<=0;next.disabled=index<0||index>=filtered.length-1;
  const position=e('small',index>=0?`${index+1} of ${filtered.length}`:'New ticket');position.className='ticket-detail-position';if(t.number)navigation.append(previous,position,next);const close=dialogClose(()=>void this.dismissEditor());
  header.append(h,navigation,close,this.detailFeedback);
  const layout=e('div');layout.className='ticket-detail-layout';const main=e('section');main.className='ticket-detail-main';
  const sidebar=e('aside');sidebar.className='ticket-detail-sidebar';sidebar.setAttribute('aria-label','Ticket attributes');
  const attributes=e('div');attributes.className='ticket-attributes';
  for(const [label,control] of [['Status',status],['Priority',priority]] as [string,HTMLSelectElement][]){const field=e('label',label);field.append(control);attributes.append(field);}
  const positionAttributes=()=>{
    if(compactClient())descriptionLabel.before(attributes);
    else sidebar.prepend(attributes);
  };
  positionAttributes();
  this.moveAttributes=positionAttributes;

  if(t.number){const saved=e('p',`Updated ${new Date(t.updated_at*1000).toLocaleString()}`);saved.className='ticket-updated';sidebar.append(saved);}
  const upstream=e('section');upstream.className='ticket-upstream';upstream.append(e('h3','Upstream tickets'));const references=e('div');
  const changed=()=>{this.dirty=true;this.detailRequest++;};
  const drawUpstream=()=>{references.replaceChildren();for(const [index,entry]of (t.upstream||[]).entries()){
    const row=e('div');row.className='ticket-upstream-row';const key=e('input');key.value=entry.label;key.placeholder='RHAIRFE-123 or owner/repo#123';key.maxLength=200;key.setAttribute('aria-label',`Upstream ticket ${index+1}`);key.oninput=()=>{entry.label=key.value;changed();};
    const url=e('input');url.type='url';url.value=entry.url;url.placeholder='https://… (optional)';url.maxLength=2048;url.setAttribute('aria-label',`Upstream URL ${index+1}`);url.oninput=()=>{entry.url=url.value.trim();changed();};
    const open=e('a','Open');open.target='_blank';open.rel='noopener noreferrer';const updateLink=()=>{let valid=false;try{const parsed=new URL(entry.url);valid=['https:','http:'].includes(parsed.protocol)&&!parsed.username&&!parsed.password;}catch{}open.hidden=!valid;if(valid)open.href=entry.url;else open.removeAttribute('href');};url.addEventListener('input',updateLink);updateLink();
    const remove=button('Remove',()=>{t.upstream!.splice(index,1);changed();drawUpstream();});remove.setAttribute('aria-label',`Remove upstream ticket ${index+1}`);row.append(key,url,open,remove);references.append(row);
  }add.disabled=(t.upstream?.length||0)>=20;};
  const add=button('Add upstream ticket',()=>{(t.upstream??=[]).push({label:'',url:''});changed();drawUpstream();references.querySelector<HTMLInputElement>('.ticket-upstream-row:last-child input')?.focus();});
  upstream.append(references,add);drawUpstream();
  const nextAction=t.next_action??={owner:'',text:''};
  const owner=select([['','No next action'],['human','You'],['agent','Agent'],['external','External dependency']],'Waiting on');
  owner.value=nextAction.owner;
  const ownerField=e('label','Waiting on');ownerField.append(owner);
  const action=input('Next action',nextAction.text,v=>nextAction.text=v);action.maxLength=500;
  action.required=!!owner.value;action.disabled=!owner.value;
  owner.onchange=()=>{nextAction.owner=owner.value;action.disabled=!owner.value;action.required=!!owner.value;if(!owner.value){nextAction.text='';action.value='';}changed();};
  sidebar.append(ownerField,action.closest('label')!,context);main.append(savedParent,previewButton,preview,upstream,checklist);
  const run=this.editor.querySelector('.ticket-run');if(run)main.append(run);
  if(t.runs.length){
   const history=e('section');history.className='ticket-run-history';history.append(e('h3','Run history'));
   for(const run of [...t.runs].reverse()){
    const item=e('details');const result=run.result;
    const phase=run.released?'Released':result?.replacement?'Original process replaced':result?.exited?'Exited at last check':result?.found===false?'Not found at last check':result?.running?'Running at last check':'Unverified';
    item.append(e('summary',`${new Date(run.created_at*1000).toLocaleString()} · ${this.hostName(run.host)} · ${run.provider} · ${phase}`));
    item.append(e('p',`${run.model||'Harness default'} · ${run.project}`),e('p',`Launch ID: ${run.id}`));
    const target=result?.recorded_target||result;
    if(target?.session)item.append(e('p',`Recorded tmux target: ${target.session_name||target.session} · ${target.window||'—'} · ${target.pane||'—'}`));
    if(result?.verified_conversation){
     item.append(e('p',`Verified original session: ${result.verified_conversation.session}`));
     item.append(e('p',`Conversation selector ID: ${result.verified_conversation.candidate_id}`));
    }else if(result?.conversation)item.append(e('p',`Recorded session (not independently verified): ${result.conversation}`));
    else item.append(e('p','No verified conversation was captured. Check the original launch while the agent is still running.'));
    if(run.checked_at)item.append(e('p',`Last checked ${new Date(run.checked_at*1000).toLocaleString()}`));
    const prompt=e('details');prompt.append(e('summary','Submitted prompt'),e('pre',run.prompt));item.append(prompt);
    history.append(item);
   }
   main.append(history);
  }

  layout.append(main,sidebar);this.editor.replaceChildren(header,layout,actions);this.updateTrustNotice();

 }
 private updateTrustNotice(){for(const p of this.editor.querySelectorAll<HTMLElement>('[data-ticket-trust]')){const a=this.activity[p.dataset.ticketTrust!];p.textContent=a?.state==='awaiting_trust'?`${a.folder_trust?.title||'Needs folder trust'}. Open this agent in Agents to review and answer.`:a?.state?`Live agent state: ${a.state}. See Agents for current details.`:p.dataset.fallback||'';}}
 private async save(){const t=this.draft;if(!t||this.busy)return;this.detailRequest++;this.busy=true;const controls=[...this.editor.querySelectorAll<HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement|HTMLButtonElement>('input,select,textarea,button')].map(n=>[n,n.disabled] as const);for(const [n] of controls)n.disabled=true;this.detailFeedback.textContent='Saving…';try{const saved=await this.request<Ticket>('tickets',{id:t.id,revision:t.revision||null,title:t.title,description:t.description,upstream:t.upstream||[],next_action:t.next_action,status:t.status,priority:t.priority,context:t.context,checklist:t.checklist,host_revision:this.hosts.find(h=>h.id===t.context.host)?.connection_revision||null});this.current=saved;this.draft=structuredClone(saved);this.dirty=false;this.drawDetail();this.detailFeedback.textContent='Saved';await this.refresh();}catch(x){this.detailFeedback.textContent=String(x);}finally{this.busy=false;for(const [n,disabled] of controls)if(n.isConnected)n.disabled=disabled;}}
 private async check(t:Ticket){if(this.dirty){this.detailFeedback.textContent='Save ticket edits before checking the launch.';return;}try{await this.request(`tickets/${t.id}/check`,{revision:t.revision});await this.open(t.id);await this.refresh();}catch(x){this.detailFeedback.textContent=String(x);}}
 private async release(t:Ticket){if(this.dirty){this.detailFeedback.textContent='Save ticket edits first.';return;}try{await this.request(`tickets/${t.id}/release`,{revision:t.revision});await this.open(t.id);await this.refresh();}catch(x){this.detailFeedback.textContent=String(x);}}
 private async navigate(t:Ticket,kind:string){if(this.dirty){this.detailFeedback.textContent='Save your ticket changes before opening a linked workspace.';return;}try{const v=await this.request<{host:string;path:string;terminal?:QueueTarget;agent_current?:boolean}>(`tickets/${t.id}/target`);if(kind==='files'){if(!v.path)throw Error('No directory linked to this ticket.');await this.files(v.host,v.path);this.dialog.close();}else{if(kind==='agent'&&v.agent_current===false)throw Error('Check launch to verify the original agent process, or use its terminal context to inspect it.');if(!v.terminal)throw Error('The saved tmux target is no longer available. Its context is retained in the ticket.');await(kind==='agent'?this.agent(v.terminal):this.terminal(v.terminal));this.dialog.close();}}catch(x){this.detailFeedback.textContent=String(x);}}
 private invalidateLaunch(){this.launchVersion++;this.prepared=undefined;this.confirm.disabled=true;this.launchFeedback.textContent='Check project to confirm these launch settings.';}
 private async openLaunch(t:Ticket){this.launchTicket=t;this.invalidateLaunch();this.dialog.close();this.machine.replaceChildren(...this.hosts.map(h=>{const o=e('option',h.name);o.value=h.id;return o;}));this.machine.value=this.hosts.some(h=>h.id===t.context.host)?t.context.host:this.hosts[0]?.id||'';this.provider.value=['codex','claude','pi','goose'].includes(t.context.provider)?t.context.provider:'codex';this.preTrust.checked=false;this.preTrust.disabled=!['claude','codex'].includes(this.provider.value);this.model.value=t.context.model;this.approvalPolicy.value='';this.approvalPolicy.disabled=this.provider.value!=='codex';this.windowName.value=`CC-${t.number}`;this.cardName.value=labelBytes(`CC-${t.number}: ${t.title}`,240);this.prompt.value=`Ticket CC-${t.number}: ${t.title}\n\n${t.description}${t.upstream?.length?'\n\nUpstream tickets:\n'+t.upstream.map(u=>`- ${u.label}${u.url?' '+u.url:''}`).join('\n'):''}${t.checklist.length?'\n\nChecklist:\n'+t.checklist.map(c=>`- [${c.done?'x':' '}] ${c.text}`).join('\n'):''}\n\nWork on this ticket in the selected project. Summarize changes, validation, and anything still needing human review.`;this.launchDialog.showModal();await this.loadProjects();}
 private async loadProjects(){this.venv.value='';this.invalidateLaunch();const version=this.launchVersion;this.destination.replaceChildren(new Option('New dedicated session',''));try{const inventory=fetch(`/api/v1/hosts/${encodeURIComponent(this.machine.value)}/inventory`,{signal:AbortSignal.timeout(25000)}).then(r=>{if(!r.ok)throw Error();return r.json();}).catch(()=>({sessions:[]}));const r=await fetch(`/api/v1/hosts/${encodeURIComponent(this.machine.value)}/projects`,{signal:AbortSignal.timeout(25000)});const v=await r.json();if(!r.ok)throw Error(v.error||'Could not load projects');const sessions=await inventory;if(version!==this.launchVersion)return;this.destination.replaceChildren(new Option('New dedicated session',''),new Option('Named session (create or reuse)','named'),...(sessions.sessions||[]).filter((s:{name:string})=>!s.name.startsWith('cc-view-')).map((s:{id:string;name:string})=>new Option(`New window in ${s.name} (${s.id})`,s.id)));this.project.replaceChildren(...(v.projects||[]).map((p:{path:string;name:string})=>{const o=e('option',`${p.name} · ${p.path}`);o.value=p.path;return o;}));const manual=e('option','Another directory…');manual.value='';this.project.append(manual);const context=this.launchTicket?.context;const path=context?.host===this.machine.value?context.path:'';if(path){const o=[...this.project.options].find(o=>o.value===path);this.project.value=o?path:'';this.path.value=path;}else this.path.value=this.project.value;this.path.readOnly=!!this.project.value;this.launchFeedback.textContent=v.discovery_error?'Live discovery unavailable; pinned or manual directories can still be used.':'Review the prompt, then check project.';}catch(x){this.project.replaceChildren(new Option('Another directory…',''));this.path.readOnly=false;this.launchFeedback.textContent=String(x);}}
 private async prepare(){const t=this.launchTicket,host=this.hosts.find(h=>h.id===this.machine.value);if(!t||!host||this.launching)return;this.invalidateLaunch();const version=this.launchVersion;this.launchFeedback.textContent='Checking directory and harness…';try{const p=await this.request<Prepared>(`tickets/${t.id}/prepare`,{revision:t.revision,host:host.id,connection_revision:host.connection_revision,path:this.path.value,pre_trust:this.preTrust.checked,python_venv:this.venv.value.trim()||null,provider:this.provider.value,model:this.model.value.trim()||null,approval_policy:this.provider.value==='codex'?this.approvalPolicy.value||null:null,target_session:this.destination.value==='named'?null:this.destination.value||null,target_session_name:this.destination.value==='named'?this.sessionName.value:null,window_name:this.windowName.value.trim()||null,card_name:this.cardName.value.trim()||null,prompt:this.prompt.value});if(version!==this.launchVersion)return;this.prepared=p;this.path.value=p.project;this.confirm.disabled=false;this.launchFeedback.textContent=`Ready to start ${p.provider} · ${p.model||'Harness default'} · ${p.approval_policy==='approve-for-me'?'Automatic review (workspace-write) · ':''}${p.project} · ${p.pre_trust?'PRE-TRUST (this launch only) · ':'Folder trust: native prompt · '}${p.python_venv?'Python venv: '+p.python_venv+' · ':''}${this.destination.value==='named'?'Named session: '+this.sessionName.value:(this.destination.selectedOptions[0]?.textContent||'New dedicated session')}`;}catch(x){if(version===this.launchVersion)this.launchFeedback.textContent=String(x);}}
 private async launch(){const t=this.launchTicket,p=this.prepared;if(!t||!p||this.launching)return;let errorText='';this.launching=true;this.confirm.disabled=true;this.checkProject.disabled=true;this.launchCancel.disabled=true;for(const n of this.launchFields.querySelectorAll<HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement>('input,select,textarea'))n.disabled=true;try{let result=await this.request<Result>(`tickets/${t.id}/launch`,{token:p.token});for(let i=0;result.found&&!result.exited&&(!result.running||!result.identity)&&i<6;i++){this.launchFeedback.textContent='Session created. Checking agent startup…';await new Promise(resolve=>setTimeout(resolve,500));const latest=await this.request<Ticket>(`tickets/${t.id}`);result=await this.request<Result>(`tickets/${t.id}/check`,{revision:latest.revision});}this.launchFeedback.textContent='Agent launch recorded. Open the ticket to check its status or AI Queue.';}catch(x){errorText=`${String(x)} Check this ticket’s launch before starting another agent.`;this.launchFeedback.textContent=errorText;}finally{this.launching=false;this.prepared=undefined;this.checkProject.disabled=false;this.launchCancel.disabled=false;this.confirm.disabled=true;for(const n of this.launchFields.querySelectorAll<HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement>('input,select,textarea'))n.disabled=false;this.launchDialog.close();await this.open(t.id);if(errorText)this.detailFeedback.textContent=errorText;await this.refresh();}}
}
