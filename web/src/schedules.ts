import {confirmAction,editor,field as makeField} from './ui/dialog';
import {showJob,uuid} from './schedule-job';
import {dialogClose} from './dialog-close';
import {inspectWorkflow,workflowRequest,type DraftLocation} from './workflow-definition';
import {chain,openWorkflow,type WorkflowRun} from './workflow-runs';
import type {QueueTarget} from './queue';
type Timing={kind:'cron';expression:string;timezone:string}|{kind:'once';local:string;timezone:string};
type Fields={title:string;timing:Timing;enabled:boolean;singleton:boolean;close_when_done:boolean;host:string;path:string;provider:string;model:string|null;python_venv:string|null;prompt:string};
type Schedule=Fields&{execution?:{kind:'workflow';fallback?:string;sources?:Record<string,string>;profile:string;revision:number;notify:'digest'|'exceptions';targets:Record<string,number>};id:string;revision:number;retired?:boolean;completed?:boolean;next_at:number|null;cadence?:string;latest_run?:Run|null};
type Run={workflow?:WorkflowRun['workflow'];started?:number;ended?:number;final_reply?:{text:string;truncated:boolean;native_session?:string;conversation:string};close_when_done?:boolean;close_status?:string;instance?:string;host:string;endpoint:string;due:number;manual_id?:string;phase:string;note:string;launch_id:string|null;window:string|null;pane:string|null};
type Host={id:string;name:string;connection_revision:string};
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text='')=>{const n=document.createElement(tag);n.textContent=text;return n;};
const button=(text:string,action:()=>void)=>{const n=el('button',text);n.type='button';n.onclick=action;return n;};
async function api<T>(path:string,body?:unknown):Promise<T>{
 const response=await fetch('/api/v1/'+path,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 const data=await response.json();if(!response.ok)throw Error(data.error||'Schedule request failed');return data as T;
}
const time=(seconds:number,timeZone:string)=>new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short',timeZone}).format(new Date(seconds*1000));
const phases:Record<string,string>={missed:'Missed',claimed:'Claimed',attempted:'Launch attempted',skipped:'Skipped',failed:'Launch failed',uncertain:'Launch uncertain',launched:'Launched',finished:'No longer active'};
const runPhase=(r:Run)=>r.workflow?'Markov · '+r.phase:r.close_status==='closed'?'Auto-closed':r.close_status?'Check close':phases[r.phase]||'Unknown';
const label=(t:Timing)=>t.kind==='cron'?t.expression+' · '+t.timezone:t.local.replace('T',' ')+' · '+t.timezone;
function result(r:Run){
 if(!r.workflow||!r.workflow.digest.length)return runPhase(r);
 const rows=r.workflow.digest;
 const counts=[
  ['exception',rows.filter(d=>d.exceptions.length).length],
  ['coverage gap',rows.filter(d=>d.gaps.length).length],
  ['routine',rows.filter(d=>!d.exceptions.length&&d.changes.length).length]
 ] as const;
 return counts.filter(([,n])=>n).map(([name,n])=>n+' '+name+(n>1&&name!=='routine'?'s':'')).join(' · ')||'Quiet';
}
function view(item:Schedule,r:Run){
 if(r.workflow)openWorkflow({...r,schedule:item.id,title:item.title,workflow:r.workflow,started:r.started??r.due,sequence:0});
}
export class SchedulesWorkspace {
 private root=document.getElementById('schedules-pane')!;
 private list=el('div');private status=el('p');private dialog=el('dialog');private history=el('dialog');private historyBody=el('section');
 private hosts:Host[]=[];private pending=new Set<string>();private visible=false;private seq=0;private historySeq=0;
 constructor(private openAgent:(target:QueueTarget)=>Promise<void>,private openDraft:(draft:DraftLocation)=>Promise<void>){
  const head=el('div');head.className='schedules-toolbar';head.append(el('h2','Schedules'),button('New schedule',()=>void this.openNew()),button('Refresh',()=>void this.refresh()));
  this.status.setAttribute('role','status');this.list.className='schedules-list';this.dialog.setAttribute('aria-label','Schedule editor');
  head.querySelector('button')!.classList.add('schedule-primary');
  this.history.className='schedule-history';this.history.setAttribute('aria-label','Schedule run history');
  const historyHead=el('div');historyHead.className='schedule-history-head';historyHead.append(el('h2','Run history'),dialogClose(()=>this.history.close()));
  this.history.append(historyHead,this.historyBody);this.history.onclose=()=>{this.historySeq++;};
  this.root.append(head,this.status,this.list,this.history,this.dialog);
 }
 private async openNew(){
  try{this.hosts=await api<Host[]>('hosts');this.edit();}catch(e){this.status.textContent=String(e);}
 }
 setVisible(value:boolean){if(this.visible===value)return;this.visible=value;if(value)void this.refresh();}
 private async refresh(){
  const seq=++this.seq;
  try{
   const [items,hosts]=await Promise.all([api<Schedule[]>('schedules'),api<Host[]>('hosts')]);if(seq!==this.seq)return;this.hosts=hosts;
   this.status.textContent=items.length?'':'No schedules yet.';
   const reserved=new Set(items.filter(i=>i.enabled).map(i=>i.execution?.fallback).filter(Boolean));
   this.list.replaceChildren(...items.sort((a,b)=>a.title.localeCompare(b.title)||Number(b.enabled)-Number(a.enabled)).map(item=>{
    const row=el('article');row.className='schedule-row';
    const identity=el('div');identity.className='schedule-identity';
    const cadence=item.timing.kind==='once'?'Once · '+label(item.timing):(item.cadence||item.timing.expression)+' · '+item.timing.timezone;
    const execution=item.execution,workflow=!!execution||!!item.latest_run?.workflow;
    const harness=execution?.profile==='harness-update',pi=execution?.profile==='ensure-pi-node',managed=harness||pi||execution?.profile==='observatory-collect';
    const host=hosts.find(h=>h.id===item.host)?.name||item.host;
    const kind=el('strong');kind.className='schedule-kind';
    row.dataset.kind=workflow?'workflow':'agent';
    const details=el('details');
    if(workflow){
     kind.append(chain(-1),'Markov');
     if(managed){
      kind.append(el('span',harness?'Harness update v1':pi?'Managed pi Node v1':'Observatory collection v1'));
      details.append(el('summary','Job details'),el('p',harness||pi?'Singleton · exceptions wake Gordon':'Singleton · skip if busy · exceptions wake Gordon'),
       el('p',harness?'Update installed Claude Code, Codex and pi. Check versions and report failures without restarting agents. Enabling requires a Command decision.':pi?'Install Node if missing or older than 22.19 and verify pi 1.11.0. Enabling requires a Command decision.':'Check health, start one collection when idle, and track that run over SSH. Enabling requires a Command decision.'),
       el('p','Revision '+item.revision+' · '+item.id));
     }else if(execution){
      const targets=Object.entries(execution.targets);
      kind.append(el('span',execution.profile+' v'+execution.revision+' · '+targets.length+' target'+(targets.length===1?'':'s')));
      details.append(el('summary','Watch list'),el('p','Read only · '+(execution.notify==='exceptions'?'Exceptions wake Gordon':'Digest only')),
       ...targets.map(([key,ticket])=>el('p',(execution.sources?.[key]?.replace('https://github.com/','').replace('/pull/',' #').replace('https://gitlab.com/','GitLab ').replace('/-/merge_requests/',' !')||key)+' · CC-'+ticket)));
     }else details.append(el('summary','Details'),el('p','Read-only workflow'));
    }else{
     kind.append('Agent · '+item.provider,el('span',item.model||'Default model'));
     const prompt=el('p',item.prompt);prompt.className='schedule-prompt';
     details.append(el('summary','Details'),el('p','Revision '+item.revision+' · '+item.id),el('p','Python environment · '+(item.python_venv??'Project default')),el('p',[item.singleton?'Singleton':'Overlap allowed',item.close_when_done?'Close when done':''].filter(Boolean).join(' · ')),el('p',item.path),el('p',label(item.timing)),prompt);
    }
    identity.append(kind,el('h3',item.title),el('p',[host,cadence].filter(Boolean).join(' · ')));
    if(!workflow&&item.prompt){const preview=el('p',item.prompt.slice(0,160));preview.className='schedule-preview';identity.append(preview);}
    identity.append(details);
    const next=el('div');next.className='schedule-fact';
    next.append(el('span','Next run'),el('strong',item.retired?'Retired':item.completed?'Completed':item.next_at!=null?time(item.next_at,item.timing.timezone):item.enabled?'Not scheduled':'Paused'));
    if(item.completed)next.title='The one-time launch was accepted. This does not confirm task completion.';
    const latest=el('div');latest.className='schedule-fact';latest.append(el('span','Latest run'));
    if(item.latest_run)latest.append(this.runBadge(item.latest_run),el('p',time(item.latest_run.due,item.timing.timezone)),...this.openAction(item.latest_run,this.status));
    else latest.append(el('strong','No runs yet'));
    const actions=el('div');actions.className='schedule-actions';
    actions.append(button('Run history',()=>void this.runs(item)));
    const recent=item.latest_run;
    if(managed&&recent)latest.append(el('p',recent.note));
    if(!managed&&recent?.workflow)actions.prepend(button('Console & digest',()=>view(item,recent)));
    if(managed){
     const show=(edit:boolean)=>showJob(this.dialog,item,host,edit,()=>void this.refresh());
     actions.prepend(button('View workflow',()=>show(false)));
     if(!item.enabled&&!item.retired)actions.append(button('Edit',()=>show(true)));
    }else if(execution){
     const edit=button('Edit',()=>void editDraft());
     edit.title='Open YAML and targets in Files. Saving a draft leaves the live workflow unchanged.';
     const editDraft=async()=>{
      if(edit.disabled)return;
      edit.disabled=true;
      try{
       const draft=await workflowRequest<DraftLocation>(item.id,item.revision);
       if(this.visible&&seq===this.seq)await this.openDraft(draft);
      }catch(error){this.status.textContent=String(error);}
      finally{edit.disabled=false;}
     };
     actions.prepend(button('View workflow',()=>inspectWorkflow(item,host,()=>void editDraft(),revision=>{void this.refresh().then(()=>{this.status.textContent='Watch list updated · revision '+revision+' · effective next slot';});})),edit);
    }
    if(reserved.has(item.id)){
     actions.append(el('small','Paused fallback · managed by Markov'));
     if(!item.enabled&&!item.retired)actions.append(button('Edit',()=>this.edit(item,true)));
    }
    else if(!item.retired&&!workflow){
     const edit=button('Edit',()=>this.edit(item)),run=button('Run now…',()=>void this.change(item,'run')),retire=button('Retire…',()=>void this.change(item,'retire'));
     edit.disabled=this.pending.has(item.id);run.disabled=retire.disabled=edit.disabled||!!item.completed;
     actions.append(edit,run);
     if(item.enabled&&!item.completed){const pause=button('Pause',()=>void this.change(item,'pause'));pause.disabled=edit.disabled;actions.append(pause);}
     actions.append(retire);
    }
    row.append(identity,next,latest,actions);
    return row;
   }));
  }catch(e){if(seq===this.seq)this.status.textContent=String(e);}
 }
 private runBadge(r:Run){const chip=el('strong',result(r));chip.className='schedule-run-phase';chip.dataset.phase=r.phase;if(r.workflow?.digest.some(d=>d.exceptions.length||d.gaps.length))chip.dataset.attention='true';return chip;}
 private openAction(r:Run,feedback:HTMLElement){
  if(r.workflow||r.phase!=='launched'||!r.launch_id||!r.window||!r.pane)return [];
  const open=button('Open agent',()=>{void (async()=>{
   open.disabled=true;feedback.textContent='Checking the original launch…';
   try{
    const q=new URLSearchParams({endpoint:r.endpoint,launch_id:r.launch_id!});
    const live=await api<{found:boolean;running:boolean;exited:boolean;replacement?:boolean;identity?:string;launch_id:string;connection_revision:string;session:string;window:string;pane:string}>('hosts/'+encodeURIComponent(r.host)+'/agents/launch-status?'+q);
    if(!live.found||!live.running||live.exited||live.replacement||!live.identity||r.instance!==undefined&&live.identity!==r.instance||live.launch_id!==r.launch_id||live.window!==r.window||live.pane!==r.pane)throw Error('The original agent is no longer available or could not be verified.');
    await this.openAgent({host:r.host,connection:live.connection_revision,session:live.session,window:live.window,pane:live.pane,instance:live.identity});
    this.history.close();feedback.textContent='';
   }catch(e){feedback.textContent=String(e);}finally{open.disabled=false;}
  })();});
  return [open];
 }
 private async runs(item:Schedule){
  const seq=++this.historySeq;if(!this.history.open)this.history.showModal();
  this.historyBody.replaceChildren(el('h3',item.title),el('p','Loading…'));
  try{const rows=await api<Run[]>('schedules/'+item.id+'/runs');if(seq!==this.historySeq)return;
   const feedback=el('p');feedback.setAttribute('role','status');
   this.historyBody.replaceChildren(el('h3',item.title),feedback,...rows.map(r=>{
    const row=el('article');row.className='schedule-run';row.append(this.runBadge(r),el('p',time(r.due,item.timing.timezone)+(r.manual_id?' · Manual':' · Scheduled')),el('p',r.note),...this.openAction(r,feedback));
    if(['observatory-collect','ensure-pi-node','harness-update'].includes(item.execution?.profile||'')&&r.workflow){
     const report=r.workflow.job_digest;
     const detail=el('details');
     detail.append(el('summary','Job receipt'),el('p','CC run '+r.workflow.id+' · revision '+r.workflow.schedule_revision));
     if(report)detail.append(el('p',report.outcome+' · '+report.reason.replaceAll('_',' ')+(report.run_id?(item.execution?.profile!=='observatory-collect'?' · Markov run ':' · Observatory run ')+report.run_id:'')));
     if(report?.harnesses)for(const [name,result] of Object.entries(report.harnesses)){
      detail.append(el('p',name+' · '+result.method+' · '+result.status.replaceAll('_',' ')+
       (result.before||result.after?' · '+(result.before||'unknown')+' → '+(result.after||'unknown'):'')));
     }
     row.append(detail);return row;
    }
    if(r.workflow){
     row.append(button('Console & digest',()=>view(item,r)));return row;
    }
    if(r.final_reply){
     const report=el('details'),reply=r.final_reply;
     report.append(el('summary',reply.truncated?'Final reply (excerpt)':'Final reply'),el('div',reply.text),
      el('small','Session · '+(reply.native_session||reply.conversation)));
     report.className='schedule-report';row.append(report);
    }
    if(r.launch_id){const details=el('details');details.append(el('summary','Launch receipt'),el('p',r.launch_id));row.append(details);}
    return row;
   }));
   if(!rows.length)this.historyBody.append(el('p','No runs yet.'));
  }catch(e){if(seq===this.historySeq)this.historyBody.append(el('p',String(e)));}
 }
 private async change(item:Schedule,action:'run'|'retire'|'pause'){
  if(this.pending.has(item.id)||item.completed)return;
  const host=this.hosts.find(h=>h.id===item.host)?.name||item.host;
  if(action==='pause'&&!await confirmAction('Pause '+item.title+'? Running agents will not be stopped.', 'Pause schedule', 'Pause timer?'))return;
  if(action!=='pause'&&!await confirmAction(action==='run'?`Run “${item.title}” once now on ${host}?\n${item.provider} · ${item.path}\nThis leaves its timer unchanged and respects the singleton setting.`:`Retire “${item.title}”? Its history will remain and running agents will not be stopped.`, action==='run'?'Run now':'Retire schedule', 'Review schedule action', action==='retire'))return;
  this.pending.add(item.id);
  const path='schedules/'+encodeURIComponent(item.id), id=uuid();
  void this.refresh();
  let feedback='';
  try{
   if(action==='pause'){
    await api(path+'/pause',{revision:item.revision});
    feedback='Schedule paused. Existing agents were left running.';
   }else if(action==='retire'){
    await api(path+'/retire',{revision:item.revision});
    feedback='Schedule retired. Existing agents and run history were kept.';
   }else{
    let run:Run;
    try{run=await api<Run>(path+'/runs',{id,revision:item.revision});}
    catch(e){
     try{run=await api<Run>(path+'/runs/'+id);}
     catch{throw Error(`${String(e)} Check Run history before trying again. Manual receipt ID ${id}.`);}
    }
    feedback=`Manual run: ${run.phase}. ${run.note}`;

   }
  }catch(e){feedback=String(e);}
  finally{this.pending.delete(item.id);await this.refresh();this.status.textContent=feedback;}
 }
 private edit(item?:Schedule,reserved=false){
  if(this.dialog.open)return;
  const form=el('form'), feedback=el('p');feedback.setAttribute('role','status');const previewList=el('ul');
  const field=(name:string,control:HTMLElement)=>{const label=makeField(name,control);form.append(label);return label;};
  const input=(name:string,value:string,kind='text')=>{const node=el('input');node.type=kind;node.value=value;return {node,label:field(name,node)};};
  const select=(name:string,choices:[string,string][],value:string)=>{const node=el('select');for(const [id,text] of choices){const option=el('option',text);option.value=id;node.append(option);}node.value=value;field(name,node);return node;};
  const title=input('Name',item?.title||'').node;title.required=true;title.maxLength=120;
  title.parentElement!.classList.add('wide');
  const presets:[string,string][]=[
   ['0 * * * *','Hourly on the hour'],['0 9 * * *','Daily at 9 AM'],
   ['0 9 * * 1-5','Weekdays at 9 AM'],['0 9 * * 1','Mondays at 9 AM']
  ];
  const initialCron=item?.timing.kind==='cron'?item.timing.expression:'0 9 * * 1-5';
  const matchingPreset=(value:string)=>presets.find(([expr])=>expr===value.trim())?.[0]||'custom';
  const kind=select('Repeat',[['once','Once'],...presets,['custom','Custom cron']],item?.timing.kind==='once'?'once':matchingPreset(initialCron));
  kind.parentElement!.classList.add('third');
  const cron=input('Cron expression',initialCron);cron.node.maxLength=120;
  const recurring=()=>kind.value!=='once';
  kind.oninput=()=>{
   if(recurring()&&kind.value!=='custom')cron.node.value=kind.value;
  };
  cron.node.oninput=()=>{kind.value=matchingPreset(cron.node.value)};
  const once=input('Run at',item?.timing.kind==='once'?item.timing.local:'','datetime-local');
  const timezone=input('IANA timezone',item?.timing.timezone||Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC').node;timezone.required=true;
  for(const control of [cron.node,once.node,timezone])control.parentElement!.classList.add('half');
  const zones=el('datalist');zones.id='schedule-zones';
  const intl=Intl as typeof Intl & {supportedValuesOf?:(key:'timeZone')=>string[]};
  for(const zone of new Set([timezone.value,'UTC',...(intl.supportedValuesOf?.('timeZone')??[])]))zones.append(new Option("",zone));
  timezone.setAttribute('list',zones.id);
  timezone.after(zones);
  const metadata=el('p','Minute · Hour · Day of month · Month · Day of week');
  const toggle=()=>{
   cron.label.hidden=metadata.hidden=!recurring();
   once.label.hidden=recurring();
   cron.node.required=recurring();
   once.node.required=!recurring();
  };
  toggle();
  const timing=():Timing=>recurring()?{kind:'cron',expression:cron.node.value.trim(),timezone:timezone.value.trim()}:{kind:'once',local:once.node.value,timezone:timezone.value.trim()};
  let check=0;
  const invalidate=()=>{check++;previewList.replaceChildren();feedback.textContent='';};
  for(const n of [kind,cron.node,once.node,timezone])n.addEventListener('input',()=>{toggle();invalidate();});
  const preview=button('Preview next runs',()=>{
   const generation=++check;const t=timing();
   void api<{next_runs:number[];description:string}>('schedules/preview',t).then(({next_runs:rows,description})=>{
    if(generation!==check)return;
    previewList.replaceChildren(...rows.map(row=>el('li',time(row,t.timezone))));
    feedback.textContent=rows.length?description:'No future run.';
   }).catch(e=>{if(generation===check){previewList.replaceChildren();feedback.textContent=String(e);}});
  });
  preview.className='ui-button';const timingRow=el('div');timingRow.className='schedule-timing-preview';timingRow.append(metadata,preview);form.append(timingRow,previewList);
  const launch=el('h3','Agent launch');launch.className='ui-section';form.append(launch);
  const choices:[string,string][]=this.hosts.map(h=>[h.id,h.name]);
  if(item&&!choices.some(([id])=>id===item.host))choices.push([item.host,item.host+' (unavailable)']);
  const host=select('Machine',choices,item?.host||choices[0]?.[0]||'');host.required=true;
  const project=select('Project',[['','Enter a directory manually']],'');
  const path=input('Absolute project directory',item?.path||'').node;path.required=true;
  const provider=select('Harness',[['codex','Codex'],['claude','Claude'],['pi','pi'],['goose','Goose']],item?.provider||'codex');
  const model=input('Model (optional)',item?.model||'').node;
  const venv=input('Python venv (blank inherits project default)',item?.python_venv||'').node;
  host.parentElement!.classList.add('third');project.parentElement!.classList.add('wide');
  path.placeholder='/absolute/project/directory';
  let request=0;
  const machines=this.hosts;
  const populateProjects=async()=>{
   const seq=++request,machine=machines.find(h=>h.id===host.value);
   project.disabled=true;
   project.replaceChildren(new Option('Loading projects…',''));
   const current=()=>seq===request&&form.isConnected;
   try{
    if(!machine?.connection_revision)throw Error();
    const result=await api<{connection_revision:string;projects:{path:string;name:string;pinned:boolean}[]}>(
     'hosts/'+encodeURIComponent(machine.id)+'/projects');
    if(!current())return;
    if(machine.connection_revision!==result.connection_revision)throw Error();
    const options=result.projects.filter(p=>p.path.startsWith('/'))
     .sort((a,b)=>Number(b.pinned)-Number(a.pinned)||a.name.localeCompare(b.name))
     .map(p=>new Option((p.pinned?'★ ':'')+p.name+' · '+p.path,p.path));
    project.replaceChildren(new Option(options.length?'Choose a project or enter a directory':'No projects found · enter a directory',''),...options);
    project.disabled=!options.length;
   }catch{
    if(current())project.replaceChildren(new Option('Projects unavailable · enter a directory',''));
   }
  };
  host.onchange=()=>{
   path.value=venv.value='';
   void populateProjects();
  };
  project.onchange=()=>{
   if(path.value!==project.value)venv.value='';
   path.value=project.value;
   if(!project.value)path.focus();
  };
  path.oninput=()=>{project.value=''};

  for(const control of [provider,model,venv])control.parentElement!.classList.add('third');
  venv.parentElement!.firstChild!.textContent='Python venv (optional)';
  venv.placeholder='Project default';
  const prompt=el('textarea');prompt.rows=4;prompt.required=true;prompt.maxLength=24000;prompt.value=item?.prompt||'';field('Prompt for each new agent',prompt);
  const singleton=input('Singleton (skip while an earlier run is active)', '', 'checkbox').node;singleton.checked=item?.singleton??true;
  const close=input('Close when done (scheduled launches only)', '', 'checkbox').node;close.checked=item?.close_when_done??false;
  form.append(el('small','Saves up to 16,000 characters of the final reply in run history. Requires verified Ready and waits at least 10 minutes after coordinator acknowledgement. Manual runs stay open.'));
  const enabled=input('Enabled (allow CC to launch at the configured times)', '', 'checkbox').node;enabled.checked=item?.enabled??false;
  if(reserved){
   host.disabled=enabled.disabled=true;
   form.append(el('small','Markov owns the active timer. This fallback stays paused on its current machine.'));
  }
  const save=el('button','Save schedule');
  const busy=editor(this.dialog,item?'Edit schedule':'New schedule',form,save,feedback);
  void populateProjects();
  const id=item?.id||uuid();let saving=false;

  form.onsubmit=async e=>{
   e.preventDefault();if(saving)return;saving=true;check++;busy(true);feedback.textContent='Saving…';
   try{
    const entry:Fields={title:title.value.trim(),timing:timing(),enabled:enabled.checked,singleton:singleton.checked,close_when_done:close.checked,host:host.value,path:path.value.trim(),provider:provider.value,model:model.value.trim()||null,python_venv:venv.value.trim()||null,prompt:prompt.value};
    await api('schedules',{id,revision:item?.revision??null,entry});this.dialog.close();await this.refresh();
   }catch(e){feedback.textContent=String(e);}finally{saving=false;busy(false);}
  };
 }
}
