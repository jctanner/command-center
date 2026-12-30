import {confirmAction} from './ui/dialog';
import {ProviderSettings} from './capacity';
import {CommandWakes} from './command-wakes';
import {AgentLayoutSettings} from './agent-layout';
import {ContainerProfilesSettings} from './container-profiles';
import {TokenUsage} from './token-usage';
export type FeatureFlags={slack:boolean;email:boolean;jira:boolean};
type Snapshot={revision:string;features:FeatureFlags};
type Machines={activate():void;canLeave():Promise<boolean>};
const el=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T;
export class SettingsWorkspace {
 private providers=new ProviderSettings();
 private coordinatorPane=document.createElement('section');
 private coordinator=new CommandWakes(this.coordinatorPane);
 private agents=new AgentLayoutSettings();private containers=new ContainerProfilesSettings();private usage=new TokenUsage();private request=0;private visible=false;private section:'machines'|'features'|'appearance'|'usage'|'containers'|'agents'|'coordinator'|'providers'='machines';private saved?:Snapshot;private draftRevision='';private dirty=false;private busy=false;private conflict=false;
 private fields=new Map<keyof FeatureFlags,HTMLInputElement>();private feedback=el('features-feedback');
 constructor(private machines:Machines,private changed:(flags:FeatureFlags)=>void,private open:(workspace:keyof FeatureFlags)=>void){
  const agentsTab=document.createElement('button');agentsTab.id='settings-agents-tab';agentsTab.textContent='Agents';agentsTab.setAttribute('aria-pressed','false');document.querySelector('.settings-tabs')!.append(agentsTab);el('settings-pane').append(this.agents.element);agentsTab.onclick=()=>this.select('agents');
  const coordinatorTab=document.createElement('button');
  coordinatorTab.id='settings-coordinator-tab';coordinatorTab.textContent='Coordinator';coordinatorTab.setAttribute('aria-pressed','false');
  coordinatorTab.onclick=()=>this.select('coordinator');
  agentsTab.after(coordinatorTab);el('settings-pane').append(this.coordinatorPane,this.providers.pane);
  const providerTab=document.createElement('button');providerTab.id='settings-providers-tab';providerTab.textContent='Providers';providerTab.onclick=()=>this.select('providers');coordinatorTab.after(providerTab);
  const tab=document.createElement('button');tab.id='settings-containers-tab';tab.textContent='Containers';tab.setAttribute('aria-pressed','false');document.querySelector('.settings-tabs')!.append(tab);el('settings-pane').append(this.containers.element);tab.onclick=()=>this.select('containers');
  el('settings-usage-tab').onclick=()=>this.select('usage');
  el('settings-appearance-tab').onclick=()=>this.select('appearance');
  el('settings-machines-tab').onclick=()=>this.select('machines');el('settings-features-tab').onclick=()=>this.select('features');
  for(const name of ['slack','email','jira'] as const){const field=el<HTMLInputElement>('feature-'+name);this.fields.set(name,field);field.onchange=()=>{this.dirty=JSON.stringify(this.draft())!==JSON.stringify(this.saved?.features);this.controls();};el('open-feature-'+name).onclick=async()=>{if(this.saved?.features[name]&&await this.canLeave())this.open(name);};}
  el('save-features').onclick=()=>void this.save();el('reload-features').onclick=async()=>{if(!this.busy&&(!this.dirty||await confirmAction('Discard unsaved feature changes?', 'Discard changes','Unsaved settings',true)))void this.refresh(true);};
  this.controls();
 }
 private draft():FeatureFlags{return{slack:this.fields.get('slack')!.checked,email:this.fields.get('email')!.checked,jira:this.fields.get('jira')!.checked};}
 private controls(){for(const [name,field] of this.fields){field.disabled=this.busy||!this.saved;el<HTMLButtonElement>('open-feature-'+name).disabled=!this.saved?.features[name]||this.busy;}el<HTMLButtonElement>('save-features').disabled=this.busy||!this.saved||!this.dirty||this.conflict;el<HTMLButtonElement>('reload-features').disabled=this.busy;}
 private receive(value:Snapshot,reset=false){
  this.saved=value;
  if(!this.dirty||reset){this.dirty=false;this.conflict=false;this.draftRevision=value.revision;for(const [name,field] of this.fields)field.checked=value.features[name];}
  else if(this.draftRevision!==value.revision){this.conflict=true;this.feedback.textContent='Features changed elsewhere. Your choices are kept; reload saved settings before editing again.';}
  this.controls();this.changed(value.features);
 }
 async refresh(reset=false){
  if(this.busy)return;const request=++this.request;
  try{const r=await fetch('/api/v1/settings/features',{cache:'no-store',signal:AbortSignal.timeout(15000)});const data=await r.json();if(request!==this.request)return;if(!r.ok)throw Error(data.error||'Feature settings unavailable');this.receive(data,reset);if(reset)this.feedback.textContent='Saved feature settings reloaded.';}
  catch(error){if(request===this.request)this.feedback.textContent=String(error);}
 }
 private async save(){
  if(this.busy||!this.saved||this.conflict)return;++this.request;this.busy=true;this.controls();this.feedback.textContent='Saving features…';
  try{const r=await fetch('/api/v1/settings/features',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:this.draftRevision,features:this.draft()}),signal:AbortSignal.timeout(30000)});const data=await r.json();if(!r.ok){if(r.status===409)this.conflict=true;throw Error(data.error||'Could not save features');}this.receive(data,true);this.feedback.textContent='Features saved for all clients. Source settings and saved data are retained.';}
  catch(error){this.feedback.textContent=String(error);}finally{this.busy=false;this.controls();}
 }
 async newContainerProfile(host:string){if(!await this.canLeave())return false;this.containers.requestCreate(host);this.select('containers',true);return true;}
 async canLeave(){if(this.section==='agents')return this.agents.canLeave();if(this.section==='containers')return this.containers.canLeave();if(this.section==='appearance'||this.section==='usage')return true;if(this.section==='machines')return this.machines.canLeave();if(this.busy)return false;if(this.dirty&&!await confirmAction('Discard unsaved feature changes?', 'Discard changes','Unsaved settings',true))return false;this.dirty=false;if(this.saved)this.receive(this.saved,true);return true;}
 async select(section:'machines'|'features'|'appearance'|'usage'|'containers'|'agents'|'coordinator'|'providers',force=false){if(section!==this.section&&!force&&!await this.canLeave())return;this.section=section;
  void this.providers.setVisible(this.visible&&section==='providers');el('settings-providers-tab').setAttribute('aria-pressed',String(section==='providers'));
  this.coordinator.setVisible(this.visible&&section==='coordinator');
  el('settings-coordinator-tab').setAttribute('aria-pressed',String(section==='coordinator'));
  this.agents.setVisible(this.visible&&section==='agents');el('settings-agents-tab').setAttribute('aria-pressed',String(section==='agents'));this.containers.setVisible(this.visible&&section==='containers');el('settings-containers-tab').setAttribute('aria-pressed',String(section==='containers'));this.usage.setVisible(this.visible&&section==='usage');el('settings-usage').hidden=section!=='usage';el('settings-usage-tab').setAttribute('aria-pressed',String(section==='usage'));el('settings-appearance').hidden=section!=='appearance';el('settings-appearance-tab').setAttribute('aria-pressed',String(section==='appearance'));el('settings-machines').hidden=section!=='machines';el('settings-features').hidden=section!=='features';el('settings-machines-tab').setAttribute('aria-pressed',String(section==='machines'));el('settings-features-tab').setAttribute('aria-pressed',String(section==='features'));if(this.visible){if(section==='machines')this.machines.activate();else if(this.section==='features')void this.refresh();}}
 setVisible(visible:boolean){const entering=visible&&!this.visible;this.visible=visible;void this.providers.setVisible(visible&&this.section==="providers");this.coordinator.setVisible(visible&&this.section==="coordinator");this.agents.setVisible(visible&&this.section==='agents');this.containers.setVisible(visible&&this.section==='containers');this.usage.setVisible(visible&&this.section==='usage');el('settings-pane').hidden=!visible;if(entering){if(this.section==='machines')this.machines.activate();else if(this.section==='features')void this.refresh();}}
}
