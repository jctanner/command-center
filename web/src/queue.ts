import {button as uiButton,field,panel} from './ui/dialog';
import {Workstreams} from './workstreams';
import {WorkflowRuns,type WorkflowRun} from './workflow-runs';
import {automatedRow} from './chat-origin';
import type {CommandWorkspace} from './command';
import {historyAtBottom,resizeChatComposer,transientScrollbar} from './chat-scroll';
import {agentLayout,receiveAgentLayout,loadAgentLayout,saveAgentLayout,type AgentLayout} from './agent-layout';
import {AgentDetails} from './agent-details';
import {AcpChat,type AcpTarget,type AcpSnapshot} from './acp-chat';
import {AgentTokenMetrics,type TokenMetrics} from './agent-token-metrics';
import {QuestionControls,type InputQuestion} from './agent-question';
import {BackgroundTasks,backgroundLabel,type BackgroundSnapshot} from './agent-background';
import {AgentModeSwitcher} from './agent-mode';
import {AgentRestarter} from './agent-restart';
import {AgentCloser} from './agent-close';
import {chatMarkdown,conversationFilePaths} from './chat-markdown';
import {AgentOutbox,OutboxSendError,type OutboxEntry} from './agent-outbox';
import { groupActivityRuns, activityElement, type AgentActivityEntry } from './agent-activity';
import {AgentCardEditor,type AgentCard,type CardTarget} from './agent-card-editor';
import { AgentNotifications } from './notifications';
import { AgentLauncher, type LaunchedAgent } from './agent-launch';
import { compactClient, compactViewport } from './layout';
type ReadState = { key: string; instance: string; revision: number; finished: boolean; new_approval: boolean; unread_reply: boolean; needs_attention: boolean; conversation?: string; reply_cursor?: string; history_id?: string };
type AgentState = 'working' | 'ready' | 'approval' | 'awaiting_trust' | 'rate_limited' | 'unknown' | 'disconnected';
type Activity = { state: AgentState; source: string; reason: string; evidence_at?: number; observed_at: number; transition?: string };
export type AgentFileTarget={host:string;connection:string;path:string};
export type QueueTarget = { instance?:string|null;host: string; connection: string; session: string; window: string; pane: string };
type Item = {schedule?:{id:string;title:string;due:number;launch:string};wake_watch?:'watched'|'paused'|'muted';wake_control?:{worker:string;revision:number};ticket_number?:number;runtime_seconds?:number|null;acp?:{command_running?:boolean;broker:string;instance:string;endpoint?:string;conversation?:string};token_metrics?:TokenMetrics|null; folder_trust?:InputQuestion|null; background_tasks?:BackgroundSnapshot|null;card?:AgentCard;attention?: ReadState; id: string; session: string; session_name: string; window: string; window_name: string; pane: string; project: string; agent: string; prompt: string; context: string; status?: 'attention' | 'live' | 'disconnected'; activity?: Activity; last_seen?: number };
type Host = { id: string; name: string; connection_revision: string; error?: string; limited: boolean; items: Item[] };
type Snapshot = { workflow_runs?:WorkflowRun[]; layout?:AgentLayout|null;checked_at: number; hosts: Host[] };
type Message = { kind?:'command'|'command_output'; id: string; role: 'user' | 'assistant'; text: string; timestamp: string; order?: number; truncated?: boolean };
type Conversation = { id: string; session: string; timestamp: string; linked: boolean };
type Approval = { id: string; title: string; context: string; choices: { id: string; label: string }[]; token?: string; submitted?: boolean };
type InputRequest = InputQuestion;
const inputSource=(source?:string)=>['pi_bridge','terminal_question','claude_input'].includes(source||'');
type Detail = {pending_native_session?:string|null;pending_native_input_available?:boolean;token_metrics?:TokenMetrics|null;folder_trust?:InputQuestion|null;input_request?:InputRequest|null; background_tasks?:BackgroundSnapshot|null;outbox_entries?:OutboxEntry[]; card?:AgentCard;survey?:Omit<Approval,'context'>|null;approval?: Approval; read_state?: ReadState; activity?: Activity; instance?: string; context: string; project: string; provider: string; selected?: string; association: string; conversations: Conversation[]; messages: Message[]; activities?: AgentActivityEntry[]; activity_limited?: boolean; older_cursor?: number; send_available: boolean; send_reason?: string; message_token?: string; attention: boolean; history_version?: string; history_unchanged?: boolean; history_branch?: string; history_reset?: boolean; history_notice?: string };
const node = <K extends keyof HTMLElementTagNameMap>(tag: K, text = ''): HTMLElementTagNameMap[K] => { const n = document.createElement(tag); n.textContent = text; return n; };
const stateOf = (item: Item): AgentState => item.activity?.state || (item.status === 'disconnected' ? 'disconnected' : item.status === 'attention' || (!item.status && item.prompt !== 'Live agent') ? 'approval' : 'unknown');
const projectName = (path: string) => path.split('/').filter(Boolean).at(-1) || '/';
const agentTitle = (item: Item) => item.card?.name || (item.acp&&['Claude ACP','Codex ACP'].includes(item.window_name)?projectName(item.project):compactClient() && ['claude','codex','pi','pi-coding-agent'].includes(item.window_name.toLowerCase()) ? projectName(item.project) : item.window_name);
const waiting = (item: Item) => ['approval','awaiting_trust'].includes(stateOf(item));
const unread = (state?: ReadState) => !!state && (state.finished || state.new_approval || state.unread_reply);
const needsAttention = (item: Item) => waiting(item) || unread(item.attention);
const stateLabel = (state: AgentState, source?: string) => ({ awaiting_trust:'Needs folder trust',rate_limited:'Usage limited',working: 'Working', ready: 'Ready', approval: source === 'terminal_question' ? 'Input (detected)' : inputSource(source) ? 'Awaiting input' : source === 'terminal_prompt' ? 'Approval (detected)' : 'Awaiting approval', unknown: 'Unknown', disconnected: 'Disconnected' })[state];
const rank: Record<AgentState, number> = { awaiting_trust:0,approval: 0, ready: 1, working: 2, rate_limited:3, unknown: 3, disconnected: 4 };
function runtimeLabel(seconds:unknown){
  if(typeof seconds!=='number'||!Number.isSafeInteger(seconds)||seconds<0)return '—';
  const minutes=Math.floor(seconds/60),hours=Math.floor(minutes/60),days=Math.floor(hours/24);
  return days?`${days}d${hours%24?`${hours%24}h`:''}`:hours?`${hours}h${minutes%60?`${minutes%60}m`:''}`:`${minutes}m`;
}
function stateBadge(activity?: Activity, fallback: AgentState = 'unknown') {
  const badge = node('span', activity?.source==='codex_pending'?'New session':stateLabel(activity?.state || fallback, activity?.source));
  badge.className = 'agent-state'; badge.dataset.state = activity?.state || fallback;
  badge.title = activity ? `${activity.reason} · Source: ${activity.source}${activity.evidence_at != null ? ` · Reported ${new Date(activity.evidence_at * 1000).toLocaleString()}` : ''}` : 'No verified provider status available';
  badge.setAttribute('aria-label', `Agent state: ${badge.textContent}`);
  return badge;
}
export class AttentionQueue {
  private cardActionError?:string;private orderBusy=false;private dragging?:{key:string;revision:number;x?:number;y?:number;moved?:boolean;target?:string;before?:boolean};
  private acpChat!:AcpChat;private nativeNodes:HTMLElement[]=[];private nativeHidden=new Map<HTMLElement,boolean>();
  private notifications = new AgentNotifications();
  private mute = node('button', 'Mute notifications');
  private modeSwitcher:AgentModeSwitcher;
  private switchMode=node('button','Switch connection mode…');
  private restartAgent=node('button','Restart agent…');private agentRestarter:AgentRestarter;
  private closeAgent=node('button','Close agent…');private agentCloser:AgentCloser;private cardMenu=node('div');private editCard=node('button','Edit card');private cardNotes=node('p');private cardVersions=new Map<string,AgentCard>();private cardEditor:AgentCardEditor;
  private visible = false;
  private refreshing?: Promise<void>;
  private snapshot?: Snapshot;
  private selected = '';
  private host = '';
  private project = '';
  private root = document.getElementById('queue-pane')!;
  private list = node('div');
  private detail = node('section');
  private body = node('div');
  private feedback = node('p');
  private hostIssues = node('dialog');private hostIssueChecked=node('p');private hostIssueSignature='';
  private hostIssueSummary = node('button');
  private hostIssueBody = node('div');
  private hostSelect = node('select');
  private projectSelect = node('select');
  private statusSelect = node('select');
  private search=node('input');private searchStatus=node('span');
  private title = node('h2');
  private location = node('p');
  private detailFeedback = node('p');
  private activityBadge = stateBadge();
  private liveActivity = node('div');
  private backgroundTasks=new BackgroundTasks();
  private detailUnavailable = false;
  private lastDetailPoll = 0;
  private pendingReplies = new Map<string, { at: number; reply: string; activity: string }>();
  private history = node('div');
  private outbox!: AgentOutbox;private agentOutboxes:HTMLButtonElement[]=[];
  private outboxDrafts=new Map<string,{key:string;text:string}>();
  private outboxMessages = node('div');
  private context = node('pre');
  private conversationSelect = node('select');
  private association = node('p');
  private older = node('button', 'Load older messages');
  private composer = node('textarea');
  private sendButton = node('button', 'Send message');
  private sendFeedback = node('p');
  private deliveryReview = node('button', 'I’ve checked delivery');
  private detailData?: Detail;
  private detailKey = '';
  private detailRequest = 0;
  private loadingDetail = false;
  private drafts = new Map<string, string>();
  private recall?:{scope:string;key:string;entries:string[];index:number;draft:string};
  private conversations = new Map<string, string>();
  private uncertain = new Set<string>();
  private submitting = false;
  private openedForRead = '';
  private reading = false;
  private readAvailable = false;
  private lastReadAttempt = '';
  private markRead = node('button', 'Mark read');
  private metadata = node('div');
  private detailsPanel!:AgentDetails;
  private detailsButton = node('button', 'Details');
  private historyBadge=node('span','Project history');private subtitle = node('p');
  private chatNotice = node('p');
  private cardTokens=new Map<string,AgentTokenMetrics>();
  private tokenMetrics=new AgentTokenMetrics(true);
  private trustControls=new QuestionControls(value=>{this.submitting=value;this.updateSend();},()=>{void this.loadDetail(true);},'folder-trust');
  private surveyRow = node('section');
  private approvalCard = node('section');
  private questionControls=new QuestionControls(value=>{this.submitting=value;this.updateSend();},()=>{void this.loadDetail();void this.refresh();});
  private approvalFeedback = new Map<string, string>();
  private approvalPending = new Set<string>();
  private filterPanel = node('dialog');private filterTrigger=node('button','Filters');private filterChecked=node('p');private chatTabbar=node('div');private dockedHeader?:HTMLElement;private headerAnchor?:Comment;
  private filterSummary = node('p');
  private clearFilters = uiButton('Clear filters');
  constructor(private open: (target: QueueTarget) => Promise<void>,private openFile:(target:AgentFileTarget)=>Promise<void>,private openProfiles:(host:string)=>Promise<boolean>) {
    window.addEventListener('cc-agent-layout',()=>this.render());window.addEventListener('blur',()=>{if(this.dragging){this.clearPinnedDrag();this.render();}});
    this.modeSwitcher=new AgentModeSwitcher(async()=>{await this.refresh();if(this.selected)await this.loadDetail(true);});
    this.agentRestarter=new AgentRestarter(async()=>{await this.refresh();if(this.selected)await this.loadDetail(true);});
    this.switchMode.type='button';this.switchMode.onclick=()=>{const c=this.chosen();if(c)this.openModeSwitch(c.h,c.item);};
    this.restartAgent.type='button';this.restartAgent.onclick=()=>{const c=this.chosen();if(c)this.openAgentRestart(c.h,c.item);};
    this.agentCloser=new AgentCloser(async()=>{this.body.dataset.detail='false';await this.refresh();});
    this.closeAgent.type='button';this.closeAgent.className='danger';this.closeAgent.onclick=()=>{const c=this.chosen();if(c)this.openAgentClose(c.h,c.item);};
    this.cardMenu.className='agent-card-menu';this.cardMenu.setAttribute('role','menu');this.cardMenu.setAttribute('aria-label','Agent actions');this.cardMenu.hidden=true;document.body.append(this.cardMenu);
    document.addEventListener('pointerdown',e=>{if(!this.cardMenu.contains(e.target as Node))this.cardMenu.hidden=true;});
    this.cardMenu.onkeydown=e=>{const buttons=[...this.cardMenu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];let index=buttons.indexOf(document.activeElement as HTMLButtonElement);if(e.key==='Escape'){this.cardMenu.hidden=true;e.preventDefault();}else if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();buttons[(index+(e.key==='ArrowDown'?1:buttons.length-1))%buttons.length]?.focus();}};
    this.outbox=new AgentOutbox(()=>this.renderOutbox(),entry=>this.reconcileOutboxDraft(entry));
    const agentOutbox=()=>{const button=this.outbox.button('Agent outbox',()=>{const c=this.chosen();return c?.item.attention?.instance?{host:c.h.id,session:c.item.session,window:c.item.window,pane:c.item.pane,instance:c.item.attention.instance}:undefined;});button.title='Receipts for this exact agent process';this.agentOutboxes.push(button);return button;};

    this.outboxMessages.className='agent-outbox-messages';
    this.outboxMessages.setAttribute('aria-label','Pending and submitted messages');
    this.cardEditor=new AgentCardEditor((target,card)=>{const id=`${target.host}/${target.connection_revision}/${target.session}/${target.window}/${target.pane}`;this.cardVersions.set(`${id}/${target.instance}`,card);for(const h of this.snapshot?.hosts||[])for(const item of h.items)if(item.id===id&&item.attention?.instance===target.instance)item.card=card;this.render();});
    this.editCard.onclick=()=>{const c=this.chosen();if(c)this.openCardEditor(c.h,c.item);};
    const notificationButton = node('button', 'Notifications'); notificationButton.id = 'agent-notifications'; notificationButton.setAttribute('aria-label', 'Notifications'); notificationButton.title = 'Notifications';
    document.querySelector('.header-actions')!.prepend(notificationButton);
    const notificationDialog = node('dialog'); notificationDialog.className = 'notification-dialog'; notificationDialog.setAttribute('aria-label', 'Agent notifications');
    const status = node('p'); status.setAttribute('role', 'status');
    const enable = node('button', 'Enable notifications'), disable = node('button', 'Disable notifications'), close = node('button', 'Close');
    const soundControls=node('section');soundControls.className='notification-sound-controls';
    const soundLabel=node('label'),sound=document.createElement('input');sound.type='checkbox';sound.setAttribute('aria-label','Play notification sound');soundLabel.append(sound,document.createTextNode('Play notification sound'));
    const volumeLabel=node('label','Volume'),volume=document.createElement('input'),level=node('span');volume.type='range';volume.min='0';volume.max='100';volume.step='5';volume.setAttribute('aria-label','Notification volume');level.className='notification-volume-value';level.setAttribute('aria-hidden','true');volumeLabel.append(volume,level);
    const preview=node('button','Test sound'),soundStatus=node('p');soundStatus.id='notification-sound-status';soundStatus.setAttribute('aria-live','polite');sound.setAttribute('aria-describedby',soundStatus.id);let soundBusy=false;
    const update=()=>{
      status.textContent=this.notifications.status();enable.disabled=compactClient()||!this.notifications.available();disable.disabled=!this.notifications.enabled();
      const available=!compactClient()&&this.notifications.available()&&this.notifications.enabled()&&Notification.permission==='granted'&&this.notifications.sound.available();
      if(!soundBusy)sound.checked=this.notifications.sound.enabled();sound.disabled=!available||soundBusy;volume.disabled=!available||soundBusy;preview.disabled=!available||soundBusy;
      volume.value=String(Math.round(this.notifications.sound.volume()*100));level.textContent=volume.value+'%';soundStatus.textContent=compactClient()?'Sound alerts are available in desktop layouts.':this.notifications.sound.status();
    };
    enable.onclick=()=>{void this.notifications.enable().then(update);};disable.onclick=()=>{this.notifications.disable();update();};
    const soundAction=async(action:()=>Promise<void>)=>{if(soundBusy)return;soundBusy=true;update();try{await action();}catch{/* Audio status explains a failed user-gesture unlock. */}finally{soundBusy=false;update();}};
    sound.onchange=()=>{const value=sound.checked;void soundAction(()=>this.notifications.sound.setEnabled(value));};volume.oninput=()=>{this.notifications.sound.setVolume(Number(volume.value)/100);update();};preview.onclick=()=>void soundAction(()=>this.notifications.sound.preview());
    soundControls.append(node('h3','Sound'),soundLabel,volumeLabel,preview,soundStatus,node('p','CC plays one short chime for new notification events, including completion and approval/input requests. Per-agent mute and read suppression also silence it. OS notification sound is separate when CC sound is off.'));
    close.onclick=()=>notificationDialog.close();
    enable.classList.add('ui-primary');
    panel(notificationDialog,node('h2','Agent notifications'),[status,node('p','Preferences apply to this browser. Phone push notifications are not available yet. Alerts contain the machine and window names, without message or tool contents.'),enable,disable,soundControls],close,[close]);
    document.body.append(notificationDialog);
    notificationButton.onclick=()=>{update();notificationDialog.showModal();};
    window.addEventListener('cc-notification-sound',()=>{if(notificationDialog.open)update();});window.addEventListener('storage',()=>{if(notificationDialog.open)update();});
    this.mute.onclick = () => { const state = this.chosen()?.item.attention; if (state) { this.notifications.toggleMute(JSON.stringify([state.key, state.instance])); this.render(); } };
    const heading = node('div'); heading.className = 'queue-heading';
    const title = node('div'); title.append(node('h1', 'AI Queue'), node('p', 'Live agents and requests across your machines.'));

    const launcher = new AgentLauncher(agent => this.openLaunched(agent),host=>this.openProfiles(host));
    const startAgent = node('button', 'Start agent'); startAgent.className = 'queue-start-agent primary'; startAgent.onclick = () => { void launcher.open(this.host || this.chosen()?.h.id); };
    const filters = node('div'); filters.className = 'queue-filters';
    this.search.type='search';this.search.className='queue-search';this.search.setAttribute('aria-label','Search agents');this.search.autocomplete='off';this.search.maxLength=240;
    this.searchStatus.className='queue-search-status';this.searchStatus.setAttribute('role','status');
    this.search.oninput=()=>this.render();this.search.onkeydown=event=>{
      if(event.isComposing)return;
      if(event.key==='Escape'){event.preventDefault();this.search.value='';this.render();}
      else if(!event.ctrlKey&&!event.shiftKey&&!event.altKey&&!event.metaKey&&(event.key==='ArrowDown'||event.key==='ArrowUp'||event.key==='Enter')){const cards=[...this.list.querySelectorAll<HTMLButtonElement>('.queue-card')];const card=event.key==='ArrowUp'?cards.at(-1):cards[0];if(card){event.preventDefault();card.focus();if(event.key==='Enter')card.click();}}
    };

    this.hostSelect.setAttribute('aria-label', 'Queue machine'); this.projectSelect.setAttribute('aria-label', 'Queue project');
    this.statusSelect.setAttribute('aria-label', 'Agent status');
    this.options(this.statusSelect, 'All agents', [['needs_attention', 'Needs attention'],['awaiting_trust','Needs folder trust'], ['attention', 'Awaiting input / approval'], ['ready', 'Ready for a message'], ['working', 'Working'], ['rate_limited','Usage limited'], ['unknown', 'Unknown'], ['disconnected', 'Disconnected']], '');
    this.hostSelect.onchange = () => { this.openedForRead = ''; this.host = this.hostSelect.value; this.project = ''; this.render(); };
    this.projectSelect.onchange = () => { this.openedForRead = ''; this.project = this.projectSelect.value; this.render(); };
    this.statusSelect.onchange = () => { this.openedForRead = ''; this.render(); };
    const refresh = node('button', 'Refresh'); refresh.setAttribute('aria-label','Refresh queue'); refresh.onclick = () => { this.cardActionError=undefined;void this.refresh(); if (this.selected) void this.loadDetail(); };
    const done=uiButton('Done',()=>this.closeFilters(),'primary');
    this.clearFilters.onclick=()=>{
      this.host=this.project='';
      this.statusSelect.value='';
      this.openedForRead='';
      this.render();
      this.statusSelect.focus();
    };
    filters.append(field('Status',this.statusSelect),field('Machine',this.hostSelect),field('Project',this.projectSelect));
    this.filterPanel.className='queue-filter-dialog';
    this.filterPanel.id='queue-filter-dialog';
    const filterTitle=node('h2','Agent filters and tools');
    filterTitle.id='queue-filter-title';
    this.filterPanel.setAttribute('aria-labelledby',filterTitle.id);
    this.filterSummary.className='queue-filter-summary';
    this.filterSummary.setAttribute('role','status');
    this.filterTrigger.type='button';
    this.filterTrigger.className='queue-filter-trigger';
    this.filterTrigger.setAttribute('aria-haspopup','dialog');
    this.filterTrigger.setAttribute('aria-controls',this.filterPanel.id);
    this.filterTrigger.onclick=()=>{this.filterPanel.showModal();this.statusSelect.focus();};
    this.filterPanel.addEventListener('cancel',e=>{e.preventDefault();this.closeFilters();});
    const needsYou=node('button','Needs You');needsYou.type='button';needsYou.id='agents-needs-you';needsYou.setAttribute('aria-haspopup','dialog');
    const tools=node('div');tools.className='queue-filter-tools';const allOutboxes=node('button','All outboxes');allOutboxes.type='button';allOutboxes.onclick=()=>{this.closeFilters();this.outbox.open();};const manage=node('button','Workstreams');manage.type='button';manage.onclick=()=>{this.closeFilters();this.streams.edit();};tools.append(refresh,allOutboxes,manage);
    const labelTools=node('h3','Tools');
    labelTools.className='ui-section';
    this.filterChecked.className='queue-filter-checked';
    panel(this.filterPanel,filterTitle,[filters,this.filterSummary,labelTools,tools,this.filterChecked],done,[this.clearFilters,done],'compact');
    document.body.append(this.filterPanel);
    heading.append(title,startAgent,needsYou,this.search,this.filterTrigger,this.searchStatus);
    this.list.className = 'queue-list'; this.list.setAttribute('aria-label', 'Live agents');
    this.detail.className = 'queue-detail'; this.detail.setAttribute('aria-label', 'Request details');
    this.feedback.setAttribute('role', 'status');
    this.body.className = 'queue-body'; this.body.append(this.list, this.detail);
    this.hostIssues.className='queue-host-dialog';this.hostIssues.id='queue-machine-status';this.hostIssues.setAttribute('aria-labelledby','queue-machine-status-title');const issueTitle=node('h2','Machine availability');issueTitle.id='queue-machine-status-title';const issueClose=node('button','Close');issueClose.type='button';issueClose.setAttribute('aria-label','Close machine status');issueClose.autofocus=true;issueClose.onclick=()=>this.hostIssues.close();this.hostIssueBody.className='queue-host-diagnostics';this.hostIssueSummary.id='queue-host-status';this.hostIssueSummary.type='button';this.hostIssueSummary.hidden=true;this.hostIssueSummary.setAttribute('aria-haspopup','dialog');this.hostIssueSummary.setAttribute('aria-controls',this.hostIssues.id);this.hostIssueSummary.onclick=()=>{this.hostIssues.showModal();issueClose.focus();};this.hostIssues.addEventListener('close',()=>{if(this.visible){if(!this.hostIssueSummary.hidden)this.hostIssueSummary.focus({preventScroll:true});else startAgent.focus({preventScroll:true});}});panel(this.hostIssues,issueTitle,[this.hostIssueChecked,this.hostIssueBody],issueClose,[issueClose]);document.body.append(this.hostIssues);document.querySelector('.header-actions')!.insertBefore(this.hostIssueSummary,document.getElementById('connection'));
    this.chatTabbar.className='queue-chat-tabbar';this.chatTabbar.hidden=true;this.feedback.className='queue-feedback';this.root.append(heading,this.chatTabbar,this.feedback,this.body);
    const back = node('button', '← Agents'); back.className = 'queue-back'; back.setAttribute('aria-label', '← Agents'); back.onclick = () => { delete this.body.dataset.detail; this.syncPresentation(); };
    const openButton = node('button', 'Open terminal'); openButton.className = 'primary queue-terminal-link';
    const updateTerminalLink = () => { openButton.hidden = compactClient(); };
    updateTerminalLink(); compactViewport.addEventListener('change', updateTerminalLink);
    openButton.onclick = () => { if (compactClient()) return; const entry = this.chosen(); if (entry) void this.open({ host: entry.h.id, connection: entry.h.connection_revision, session: entry.item.session, window: entry.item.window, pane: entry.item.pane }); };
    const createTicket=node('button','Create ticket');createTicket.onclick=()=>{const c=this.chosen();if(c)document.dispatchEvent(new CustomEvent('cc-create-ticket',{detail:{host:c.h.id,session:c.item.session,session_name:c.item.session_name,window:c.item.window,window_name:c.item.window_name,pane:c.item.pane,path:c.item.project,provider:c.item.agent,conversation:c.item.acp?.conversation||this.detailData?.conversations.find(v=>v.id===this.detailData?.selected)?.session||''}}));};
    const actions = node('div'); actions.className = 'queue-detail-actions'; this.historyBadge.className='queue-history-badge';this.historyBadge.hidden=true;actions.append(back,this.historyBadge,this.detailsButton,openButton);
    this.detailsButton.className = 'queue-details-button'; this.detailsButton.setAttribute('aria-controls', 'queue-agent-metadata');
    this.metadata.id = 'queue-agent-metadata'; this.metadata.className = 'queue-agent-metadata'; this.metadata.hidden = true;
    this.detailsButton.setAttribute('aria-expanded', String(!this.metadata.hidden));
    this.subtitle.className = 'queue-chat-subtitle'; this.chatNotice.className = 'queue-chat-notice'; this.chatNotice.hidden = true;
    compactViewport.addEventListener('change', () => { this.closeFilters(false);this.syncPresentation(); });
    this.detailFeedback.setAttribute('role', 'status'); this.sendFeedback.setAttribute('role', 'status');
    this.conversationSelect.setAttribute('aria-label', 'Conversation history');
    this.conversationSelect.onchange = () => { this.openedForRead = this.selected; this.conversations.set(this.selected, this.conversationSelect.value); void this.loadDetail(true); };
    this.history.className = 'agent-history'; this.history.setAttribute('aria-label', 'Conversation messages'); this.history.tabIndex = 0;
    transientScrollbar(this.history);
    this.history.onscroll = () => { void this.acknowledge(); };
    this.markRead.onclick = () => { void this.acknowledge(true); }; this.markRead.hidden = true;
    document.addEventListener('visibilitychange', () => { if (!document.hidden) void this.acknowledge(); });
    this.older.onclick = () => { if (this.detailData?.older_cursor != null) void this.loadDetail(false, this.detailData.older_cursor); };
    const screen = node('details'); screen.className = 'agent-screen'; screen.append(node('summary', 'Live terminal context'), this.context); this.context.tabIndex = 0;
    this.composer.setAttribute('aria-label', 'Message to agent'); this.composer.placeholder = 'Message this agent…'; this.composer.rows = 3; this.composer.maxLength = 12000;
    this.composer.oninput = () => { this.recall=undefined; this.drafts.set(this.draftKey(), this.composer.value); this.fitComposer(); this.updateSend(); };
    const form = node('form'); form.className = 'agent-composer';
    form.onsubmit = event => { event.preventDefault(); void this.send(); };
    let composing=false;
    this.composer.enterKeyHint='send';this.composer.setAttribute('aria-describedby','agent-composer-help');
    this.composer.addEventListener('compositionstart',()=>{composing=true;});
    this.composer.addEventListener('compositionend',()=>{composing=false;});
    this.composer.addEventListener('blur',()=>{composing=false;});
    this.composer.addEventListener('keydown',event=>{
      if(!event.shiftKey&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&!event.isComposing&&event.keyCode!==229&&!composing&&this.recallMessage(event))return;
      if(event.key!=='Enter'||event.shiftKey||event.ctrlKey||event.metaKey||event.altKey||event.isComposing||event.keyCode===229||composing)return;
      event.preventDefault();if(!event.repeat)form.requestSubmit();
    });
    this.sendButton.type = 'submit'; this.sendButton.setAttribute('aria-label', 'Send message'); this.sendButton.className = 'primary';
    const inputRow = node('div'); inputRow.className = 'composer-input'; inputRow.append(this.composer, this.sendButton);
    const composerHelp=node('small','Enter to send or queue · Shift+Enter for a new line · ↑/↓ on the first/last line recalls sent messages. Queued messages wait for verified Ready status. Uncertain terminal input is never retried automatically.');composerHelp.id='agent-composer-help';
    form.append(inputRow, composerHelp, this.sendFeedback);
    this.deliveryReview.type = 'button'; this.deliveryReview.hidden = true;
    this.deliveryReview.onclick = () => { this.uncertain.delete(this.draftKey()); this.deliveryReview.hidden = true; this.sendFeedback.textContent = ''; void this.loadDetail(); };
    form.append(this.deliveryReview);
    const chatHeader = node('div'); chatHeader.className = 'queue-chat-header'; chatHeader.append(actions, this.title, this.subtitle);
    this.cardNotes.className='agent-card-notes';this.metadata.append(this.activityBadge,this.tokenMetrics.element,agentOutbox(),this.editCard,this.restartAgent,this.switchMode,this.closeAgent,this.cardNotes,createTicket, this.location, this.detailFeedback, this.conversationSelect, this.association, this.markRead, this.mute, screen);
    this.history.append(this.older);
    this.surveyRow.className = 'agent-survey';
    this.surveyRow.setAttribute('aria-label', 'Claude survey');
    this.surveyRow.hidden = true;
    this.approvalCard.className = 'agent-approval'; this.approvalCard.setAttribute('aria-label', 'Tool approval'); this.approvalCard.hidden = true;
    this.liveActivity.className = 'agent-live-activity'; this.liveActivity.setAttribute('role', 'status'); this.liveActivity.setAttribute('aria-live', 'polite');
    this.nativeNodes=[chatHeader,this.chatNotice,this.metadata,this.backgroundTasks.element,this.history,this.liveActivity,this.surveyRow,this.approvalCard,form];
    this.acpChat=new AcpChat({restart:()=>{const c=this.chosen();if(c)this.openAgentRestart(c.h,c.item);},mode:()=>{const c=this.chosen();if(c)this.openModeSwitch(c.h,c.item);},back:()=>{delete this.body.dataset.detail;this.syncPresentation();},edit:()=>{const c=this.chosen();if(c)this.openCardEditor(c.h,c.item);},mute:()=>this.mute.click(),ticket:()=>createTicket.click(),open:()=>openButton.click(),file:async path=>{const c=this.chosen();if(c)await this.openFile({host:c.h.id,connection:c.h.connection_revision,path});},observe:snapshot=>this.observeAcp(snapshot),unavailable:()=>{const c=this.chosen();if(c?.item.acp){c.item.activity={state:'disconnected',source:'acp_stream',reason:'ACP connection unavailable',observed_at:Date.now()/1000};this.render();}},closed:()=>{void this.refresh();}});
    this.detail.append(...this.nativeNodes);
    this.detail.addEventListener('click',event=>{
      if(!this.command||!this.selected||this.openedForRead===this.selected||
         !(event.target instanceof Element&&event.target.closest('.agent-history,.agent-composer')))return;
      this.openedForRead=this.selected;
      if(this.chosen()?.item.acp)this.render();else void this.acknowledge();
    });
    this.detailsPanel=new AgentDetails(this.detailsButton,this.metadata);
    this.render(); void this.refresh();
    window.setInterval(() => { if (!document.hidden || this.notifications.enabled()) void this.refresh(); if(!document.hidden&&this.visible)void this.outbox.refresh(); }, 6000);
    window.setInterval(() => {
      if (document.hidden || !this.visible || !this.selected || this.submitting || this.chosen()?.item.acp) return;
      const active = this.currentActivity()?.state === 'working' || this.pendingReplies.has(this.draftKey());
      if (Date.now() - this.lastDetailPoll >= (active ? 1800 : 5800)) void this.loadDetail();
    }, 2000);
  }
  private workflows=new WorkflowRuns(this.body);
  private command?:CommandWorkspace;
  private coordinatorKey?:string;
  private agentsSelection?:{selected:string;opened:string;detail?:string};
  setCommand(command?:CommandWorkspace){
    if(command===this.command)return;
    if(this.visible)this.setVisible(false);
    if(command){
      this.agentsSelection={selected:this.selected,opened:this.openedForRead,detail:this.body.dataset.detail};
      this.selected=this.openedForRead='';
      this.body.dataset.detail='true';
    }else if(this.agentsSelection){
      const {selected,opened,detail}=this.agentsSelection;
      this.selected=selected;this.openedForRead=opened;
      if(detail)this.body.dataset.detail=detail;else delete this.body.dataset.detail;
      this.agentsSelection=undefined;
    }
    this.command=command;
    command?.orbit.attachWorkflows(this.workflows);
  }
  refreshCoordinators(){if(this.command)void this.refresh();}
  selectCoordinator(){
    if(!this.command)return;
    this.render();
    this.openedForRead=this.selected;
    if(this.chosen()?.item.acp)this.render();
  }
  setVisible(value: boolean) { if(!value){this.workflows.close();this.closeFilters(false);this.dockHeader();this.hostIssueSummary.hidden=true;if(this.hostIssues.open)this.hostIssues.close();}if(!value)this.clearPinnedDrag();this.visible = value;if(!value)this.detailsPanel.reset(); if(value)void this.outbox.refresh(); this.syncPresentation(); if (value) { this.render(); void this.refresh(); if (this.selected) void this.loadDetail(); } }
  async openTarget(target:QueueTarget){
    this.workflows.close();
    await this.refresh();let host=this.snapshot?.hosts.find(h=>h.id===target.host&&h.connection_revision===target.connection);
    let item=host?.items.find(i=>i.session===target.session&&i.window===target.window&&i.pane===target.pane);
    if(!item||target.instance&&item.attention?.instance!==target.instance){
      // A bounded inventory may omit a newly launched target. Verify that exact
      // process directly rather than inventing an association from pane identity.
      const query=new URLSearchParams({session:target.session,window:target.window,pane:target.pane,connection_revision:target.connection});
      const response=await fetch(`/api/v1/hosts/${encodeURIComponent(target.host)}/agents/conversation?${query}`,{signal:AbortSignal.timeout(25000)});
      const data:Detail&{error?:string}=await response.json();
      if(!response.ok||!data.instance||target.instance&&data.instance!==target.instance)throw Error(data.error||'The original agent is unavailable or changed. Saved ticket context is retained.');
      this.snapshot??={checked_at:Date.now()/1000,hosts:[]};
      if(!host){host={id:target.host,name:target.host,connection_revision:target.connection,limited:true,items:[]};this.snapshot.hosts=this.snapshot.hosts.filter(h=>h.id!==target.host);this.snapshot.hosts.push(host);}
      const id=`${target.host}/${target.connection}/${target.session}/${target.window}/${target.pane}`;
      item={id,session:target.session,session_name:target.session,window:target.window,window_name:data.provider,pane:target.pane,project:data.project,agent:data.provider,prompt:'Live agent',context:data.context,status:'live',activity:data.activity,attention:data.read_state};
      host.items=host.items.filter(i=>i.id!==id);host.items.push(item);
    }
    this.host='';this.project='';this.statusSelect.value='';this.selected=item.id;this.openedForRead=item.id;this.body.dataset.detail='true';this.render();
  }

  async openLaunched(agent: LaunchedAgent) {
    await this.refresh();
    const host = this.snapshot?.hosts.find(h => h.id === agent.host);
    if (!host || host.connection_revision !== agent.connection_revision) throw new Error('Machine changed or queue unavailable. Check launch to reopen the agent.');
    const id = `${agent.host}/${agent.connection_revision}/${agent.session}/${agent.window}/${agent.pane}`;
    if (!host.items.some(item => item.id === id)) {
      host.items.push({ acp:agent.acp,id, session: agent.session, session_name: agent.session_name, window: agent.window, window_name: agent.provider, pane: agent.pane, project: agent.project, agent: agent.provider, prompt: 'Live agent', context: agent.context, status: 'live', activity: { state: 'unknown', source: 'launch', reason: 'Agent started; checking provider status', observed_at: Math.floor(Date.now() / 1000) } });
    }
    this.host = ''; this.project = ''; this.statusSelect.value = '';
    this.workflows.close();
    this.selected = id; this.openedForRead = id; this.body.dataset.detail = 'true'; this.render();
  }
  private acpTarget(host:Host,item:Item):AcpTarget{return{host:host.id,connection_revision:host.connection_revision,endpoint:item.acp!.endpoint||host.connection_revision,broker:item.acp!.broker,instance:item.acp!.instance,label:agentTitle(item),machine:host.name,path:item.project,session:item.session,window:item.window,pane:item.pane,disconnected:!!host.error||stateOf(item)==='disconnected',muted:item.attention?this.notifications.isMuted(JSON.stringify([item.attention.key,item.attention.instance])):false};}
  private async inspectWorker(h:Host,item:Item){
    if(item.acp)return this.acpChat.inspectPermissions(this.acpTarget(h,item),item.acp.conversation,item.activity?.transition);
    const base='/api/v1/hosts/'+encodeURIComponent(h.id)+'/agents/';
    const query=new URLSearchParams({session:item.session,window:item.window,pane:item.pane,connection_revision:h.connection_revision});
    const response=await fetch(base+'conversation?'+query,{cache:'no-store',signal:AbortSignal.timeout(25000)});
    if(!response.ok)throw Error('Unable to verify the live agent.');
    const data:Detail=await response.json(),a=data.approval;
    if(!data.instance||data.instance!==item.attention?.instance||data.activity?.state!=='approval'||data.activity.transition!==item.activity?.transition)
      throw Error('This agent or prompt changed. Review the latest request.');
    if(!a)return data.context?[{title:"Terminal excerpt",original:data.context,choices:[]}]:[];
    if(a.submitted)throw Error('A decision has already been submitted.');
    if(!a.token||a.id!==item.activity?.transition)throw Error('No matching approval grant. Check the agent.');
    return [{title:a.title,original:a.context,choices:a.choices.map(choice=>({label:choice.label,send:async()=>{
      const result=await fetch(base+'approval',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:a.token,choice:choice.id}),signal:AbortSignal.timeout(25000)});
      if(!result.ok)throw Error((await result.json()).error||'Approval unconfirmed.');
    }}))}];
  }
  private observeAcp(snapshot:AcpSnapshot){const chosen=this.chosen();if(!chosen?.item.acp||chosen.item.acp.instance!==snapshot.instance)return;const before=JSON.stringify([chosen.item.activity?.state,chosen.item.activity?.reason,chosen.item.attention,chosen.item.acp.command_running,chosen.item.card?.revision]);chosen.item.acp.command_running=!!snapshot.command_running;chosen.item.token_metrics=snapshot.token_metrics;this.cardTokens.get(chosen.item.id)?.update(snapshot.token_metrics,!!chosen.h.error||stateOf(chosen.item)==='disconnected');chosen.item.activity=snapshot.activity;chosen.item.status=snapshot.activity?.state==='approval'?'attention':snapshot.activity?.state==='disconnected'?'disconnected':'live';chosen.item.attention=snapshot.read_state as ReadState;chosen.item.acp.conversation=snapshot.session_id;if(snapshot.card&&snapshot.card_instance)this.mergeCard(chosen.item,snapshot.card_instance,snapshot.card);if(before!==JSON.stringify([chosen.item.activity?.state,chosen.item.activity?.reason,chosen.item.attention,chosen.item.acp.command_running,chosen.item.card?.revision]))this.render();}
  private mergeCard(item:Item,instance:string,card:AgentCard){const key=`${item.id}/${instance}`,old=this.cardVersions.get(key);if(old&&old.revision>card.revision)item.card=old;else{item.card=card;this.cardVersions.set(key,card);}if(this.cardVersions.size>512)this.cardVersions.delete(this.cardVersions.keys().next().value!);}
  private openModeSwitch(host:Host,item:Item,restart=false){
    const instance=item.attention?.instance;if(!instance||!(['codex','claude'].includes(item.agent)||restart&&item.agent==='goose'&&item.acp)||stateOf(item)==='disconnected')return;
    void this.modeSwitcher.open({host:host.id,connection_revision:host.connection_revision,session:item.session,window:item.window,pane:item.pane,instance,label:`${host.name} · ${agentTitle(item)}`,mode:restart?'acp_restart':item.acp?'native':'acp',...(item.acp?{broker:item.acp.broker,broker_instance:item.acp.instance}:{})});
  }
  private openAgentRestart(host:Host,item:Item,changeModel=false){if(item.acp){this.openModeSwitch(host,item,true);return;}const instance=item.attention?.instance;if(!instance||stateOf(item)==='disconnected')return;void this.agentRestarter.open({host:host.id,connection_revision:host.connection_revision,session:item.session,window:item.window,pane:item.pane,instance,label:`${host.name} · ${agentTitle(item)}`},changeModel?{
      current:item.token_metrics?.model,
      options:[...new Set(host.items.filter(other=>other.agent===item.agent&&!other.acp).map(other=>other.token_metrics?.model).filter((name):name is string=>!!name))]
    }:undefined);}
  private openAgentClose(host:Host,item:Item){if(item.acp){void this.acpChat.closeTarget(this.acpTarget(host,item));return;}const instance=item.attention?.instance;if(!instance||stateOf(item)==='disconnected')return;void this.agentCloser.open({host:host.id,connection_revision:host.connection_revision,session:item.session,window:item.window,pane:item.pane,instance,label:`${host.name} · ${agentTitle(item)}`});}
  private openCardActions(host:Host,item:Item,x:number,y:number){
    const action=(text:string,run:()=>void)=>{const button=node('button',text);button.type='button';button.setAttribute('role','menuitem');button.onclick=()=>{this.cardMenu.hidden=true;run();};button.disabled=!item.attention?.instance||stateOf(item)==='disconnected';return button;};
    const edit=action('Edit card',()=>this.openCardEditor(host,item));const pin=action(item.card?.pinned?'Unpin card':'Pin card',()=>{void this.setCardPinned(host,item);});const close=action('Close agent…',()=>this.openAgentClose(host,item));close.className='danger';const restart=action(item.acp?'Restart & update broker…':'Restart agent…',()=>this.openAgentRestart(host,item));restart.title=item.acp?'Resume this conversation using the current deployed broker':'';const mode=action('Switch connection mode…',()=>this.openModeSwitch(host,item));mode.disabled ||= !['codex','claude'].includes(item.agent);mode.title=['codex','claude'].includes(item.agent)?'Resume the same '+item.agent+' conversation in '+(item.acp?'native':'ACP')+' mode':'Pi resume handoffs are not verified';const moves:HTMLButtonElement[]=[];if(this.canReorder(item)){for(const [label,step]of [['Move pinned card up',-1],['Move pinned card down',1]]as const){const move=action(label,()=>{void this.stepPinned(item.card!.order_key!,step);});const keys=this.visiblePinnedKeys(),index=keys.indexOf(item.card!.order_key!);move.disabled=index<0||index+step<0||index+step>=keys.length;moves.push(move);}}const modelActions=item.acp?[]:[action('Change model…',()=>this.openAgentRestart(host,item,true))];
    const work=item.card?.order_key&&!item.schedule?[action('Workstream…',()=>this.streams.edit(item.card?.order_key))]:[];
    const notifications:HTMLButtonElement[]=[];
    if(item.wake_control&&item.wake_watch&&!host.error){
      const muted=item.wake_watch==='muted';
      const toggle=action(muted?'Resume coordinator notifications':'Stop coordinator notifications',()=>void this.changeWatch(item));
      toggle.title='Only this agent instance. Your own alerts and pending wakes are unchanged.';
      notifications.push(toggle);
    }
    this.cardMenu.replaceChildren(edit,...work,pin,...moves,...notifications,...modelActions,restart,mode,close);this.cardMenu.hidden=false;this.cardMenu.style.left=`${Math.max(8,Math.min(x,innerWidth-this.cardMenu.offsetWidth-8))}px`;this.cardMenu.style.top=`${Math.max(8,Math.min(y,innerHeight-this.cardMenu.offsetHeight-8))}px`;edit.focus();
  }
  private async changeWatch(item:Item){
    if(!item.wake_control)return;
    this.cardActionError=undefined;
    try {
      const result=await fetch('/api/v1/command/wakes',{
        method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(30000),
        body:JSON.stringify({action:'set_muted',...item.wake_control,muted:item.wake_watch!=='muted'}),
      });
      if(!result.ok)throw new Error(String(result.status));
    } catch {
      this.cardActionError='Could not confirm coordinator notifications. Check the refreshed card before trying again.';
    }
    await this.refreshing;
    await this.refresh();
  }
  private canReorder(item:Item){return !!item.card?.pinned&&!!item.card.order_key&&agentLayout()?.pinned_sort==='manual'&&!this.orderBusy;}
  private visiblePinnedKeys(){return [...this.list.querySelectorAll<HTMLElement>('[data-order-key]')].map(card=>card.dataset.orderKey!);}
  private async stepPinned(key:string,step:number){const keys=this.visiblePinnedKeys(),index=keys.indexOf(key),target=keys[index+step];if(target)await this.movePinned(key,target,step<0,agentLayout()?.revision);}
  private async movePinned(key:string,target:string,before:boolean,revision?:number){const layout=agentLayout();if(!layout||layout.pinned_sort!=='manual'||this.orderBusy||key===target)return;if(revision!==layout.revision){this.cardActionError='Pinned order changed while moving. Check the list and try again.';this.render();return;}const order=layout.order.filter(k=>k!==key),index=order.indexOf(target);if(index<0||!layout.order.includes(key))return;order.splice(index+(before?0:1),0,key);this.cardActionError=undefined;this.orderBusy=true;this.render();try{await saveAgentLayout({revision:layout.revision,order});this.feedback.textContent='Pinned order saved.';}catch(e){this.feedback.dataset.error='true';this.cardActionError=String(e)+' Order was not retried.';this.feedback.textContent=this.cardActionError;try{await loadAgentLayout();}catch{/* Keep the last observed order. */}}finally{this.orderBusy=false;this.render();const card=this.list.querySelector<HTMLElement>(`[data-order-key="${key}"]`);card?.focus({preventScroll:true});}}
  private clearPinnedDrag(){this.dragging=undefined;for(const card of this.list.querySelectorAll('.queue-card'))card.classList.remove('pin-drop-before','pin-drop-after','pin-dragging');}
  private bindPinnedDrag(card:HTMLButtonElement,handle:HTMLElement,key:string){
    handle.classList.add('queue-pin-drag');handle.title='Drag to reorder. Alt+↑/↓ or card menu also moves this card.';handle.setAttribute('aria-label','Drag pinned card to reorder');
    card.draggable=true;card.ondragstart=e=>{if(this.orderBusy||!agentLayout())return e.preventDefault();this.dragging={key,revision:agentLayout()!.revision};e.dataTransfer?.setData('text/plain',key);if(e.dataTransfer)e.dataTransfer.effectAllowed='move';card.classList.add('pin-dragging');};
    card.ondragover=e=>{if(!this.dragging)return;e.preventDefault();const before=e.clientY<card.getBoundingClientRect().top+card.offsetHeight/2;for(const c of this.list.querySelectorAll('.queue-card'))c.classList.remove('pin-drop-before','pin-drop-after');card.classList.add(before?'pin-drop-before':'pin-drop-after');this.dragging.target=key;this.dragging.before=before;};
    card.ondrop=e=>{if(!this.dragging)return;e.preventDefault();const drag=this.dragging;this.clearPinnedDrag();void this.movePinned(drag.key,key,!!drag.before,drag.revision);};card.ondragend=()=>{this.clearPinnedDrag();this.render();};
    handle.onclick=e=>{e.preventDefault();e.stopPropagation();};handle.onpointerdown=e=>{if(e.pointerType==='mouse'||e.button!==0||!agentLayout())return;e.preventDefault();e.stopPropagation();this.dragging={key,revision:agentLayout()!.revision,x:e.clientX,y:e.clientY};handle.setPointerCapture(e.pointerId);};
    handle.onpointermove=e=>{const drag=this.dragging;if(!drag||drag.x===undefined)return;if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y!)<6&&!drag.moved)return;drag.moved=true;card.classList.add('pin-dragging');const target=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>('.queue-card[data-order-key]');if(target&&this.list.contains(target)){drag.target=target.dataset.orderKey;drag.before=e.clientY<target.getBoundingClientRect().top+target.offsetHeight/2;for(const c of this.list.querySelectorAll('.queue-card'))c.classList.remove('pin-drop-before','pin-drop-after');target.classList.add(drag.before?'pin-drop-before':'pin-drop-after');}const box=this.list.getBoundingClientRect();if(e.clientY<box.top+24)this.list.scrollTop-=12;if(e.clientY>box.bottom-24)this.list.scrollTop+=12;};
    handle.onpointerup=e=>{const drag=this.dragging;if(!drag||drag.x===undefined)return;e.preventDefault();e.stopPropagation();this.clearPinnedDrag();if(drag.moved&&drag.target)void this.movePinned(drag.key,drag.target,!!drag.before,drag.revision);else this.render();};handle.onpointercancel=()=>{this.clearPinnedDrag();this.render();};handle.onlostpointercapture=()=>{if(this.dragging?.x!==undefined){this.clearPinnedDrag();this.render();}};
  }
  private async setCardPinned(host:Host,item:Item){const instance=item.attention?.instance;if(!instance)return;try{await this.cardEditor.setPinned({host:host.id,connection_revision:host.connection_revision,session:item.session,window:item.window,pane:item.pane,instance,...(item.acp?{acp:item.acp.broker}:{}),label:agentTitle(item)},!item.card?.pinned);}catch(error){this.feedback.dataset.error='true';this.feedback.textContent=`${String(error)} Refresh this card before trying again.`;}}
  private openCardEditor(host:Host,item:Item){const instance=item.attention?.instance;if(!instance||stateOf(item)==='disconnected'){this.feedback.textContent='Refresh this agent before editing its card.';return;}void this.cardEditor.open({host:host.id,connection_revision:host.connection_revision,session:item.session,window:item.window,pane:item.pane,instance,...(item.acp?{acp:item.acp.broker}:{}),label:agentTitle({...item,card:undefined})});}
  private fitComposer() {
    resizeChatComposer(this.history,()=>{
      this.composer.rows = 1;
      this.composer.style.height = '';
      if (this.composer.value) this.composer.style.height = `${Math.min(132, Math.max(40, this.composer.scrollHeight))}px`;
    });
  }
  private syncPresentation(dock=true) {
    this.acpChat?.setVisible(this.visible&&(!compactClient()||this.body.dataset.detail==='true'));
    const conversation = !this.command && this.visible && compactClient() && this.body.dataset.detail === 'true';
    document.documentElement.classList.toggle('queue-chat-active', conversation);
    if(dock)this.dockHeader(this.chosen()?.item.acp?this.acpChat.headerElement:this.chosen()?this.nativeNodes[0]:undefined);this.fitComposer();
  }
  private closeFilters(focus=true){if(this.filterPanel.open)this.filterPanel.close();if(focus&&this.visible)this.filterTrigger.focus({preventScroll:true});}
  private dockHeader(header?:HTMLElement){const next=!compactClient()&&this.visible?header:undefined;if(next===this.dockedHeader&&(!next||next.parentElement===this.chatTabbar))return;if(this.dockedHeader&&this.headerAnchor){this.headerAnchor.replaceWith(this.dockedHeader);this.headerAnchor=undefined;}this.dockedHeader=next;this.chatTabbar.hidden=!next;if(next){this.headerAnchor=document.createComment('chat header');next.before(this.headerAnchor);this.chatTabbar.append(next);}}
  private options(select: HTMLSelectElement, all: string, entries: [string, string][], selected: string) {
    select.replaceChildren(...[['', all], ...entries].map(([value, label]) => { const o = node('option', label); o.value = value; return o; })); select.value = selected;
  }
  private entries() {const terms=this.search.value.slice(0,240).trim().toLocaleLowerCase().split(/\s+/).filter(Boolean).slice(0,16);return (this.snapshot?.hosts || []).flatMap(h => h.items.map(item => ({ h, item }))).filter(({ h, item }) => (!this.host || h.id === this.host) && (!this.project || JSON.stringify([h.id, item.project]) === this.project) && (!this.statusSelect.value || (this.statusSelect.value === 'needs_attention' ? needsAttention(item) : this.statusSelect.value === 'attention' ? waiting(item) : stateOf(item) === this.statusSelect.value))&&terms.every(term=>[item.acp?'acp':'native',item.card?.name,item.card?.notes,h.name,h.id,item.agent,item.project,item.window_name,item.session_name].filter(Boolean).join(' ').toLocaleLowerCase().includes(term))); }

  private chosen() { return (this.snapshot?.hosts || []).flatMap(h => h.items.map(item => ({ h, item }))).find(e => e.item.id === this.selected); }
  private clearRecall(){if(this.recall)this.drafts.set(this.recall.key,this.recall.draft);this.recall=undefined;}
  private recallMessage(event:KeyboardEvent){
    if(!['ArrowUp','ArrowDown'].includes(event.key)||this.composer.readOnly||this.composer.disabled)return false;
    const data=this.detailData,chosen=this.chosen();if(!data?.instance||!chosen)return false;
    const input=this.composer,up=event.key==='ArrowUp',cursor=input.selectionStart;
    if(cursor!==input.selectionEnd||(up?input.value.slice(0,cursor).includes('\n'):input.value.slice(cursor).includes('\n')))return false;
    const scope=JSON.stringify([chosen.h.id,chosen.h.connection_revision,this.draftKey(),data.selected,data.history_branch]);
    if(this.recall?.scope!==scope)this.recall=undefined;
    if(!this.recall){
      if(!up)return false;
      const target={host:chosen.h.id,session:chosen.item.session,window:chosen.item.window,pane:chosen.item.pane,instance:data.instance,conversation:data.selected};
      const entries=[...data.messages.filter(m=>m.role==='user'&&!m.truncated&&!this.outbox.origin(target,m.id)).map(m=>this.outbox.visibleUserText(target,m.id,m.text,data.provider)),...this.outbox.recallPending(target)]
        .filter(text=>text.trim()&&new TextEncoder().encode(text).length<=12000).slice(-50);
      if(!entries.length)return false;
      this.recall={scope,key:this.draftKey(),entries,index:entries.length,draft:input.value};
    }
    const state=this.recall;event.preventDefault();
    state.index=Math.max(0,Math.min(state.entries.length,state.index+(up?-1:1)));
    input.value=state.index===state.entries.length?state.draft:state.entries[state.index];
    input.setSelectionRange(up?0:input.value.length,up?0:input.value.length);
    this.drafts.set(this.draftKey(),input.value);this.fitComposer();this.updateSend();
    if(state.index===state.entries.length)this.recall=undefined;
    return true;
  }
  setSearchShortcut(keys:string){this.search.placeholder=keys?'Find agents ('+keys+')':'Find agents';}
  shortcutAvailable(action:'search'|'cycle'){
    if(this.workflows.open||this.command||!this.visible||this.dragging||!this.cardMenu.hidden||this.submitting)return false;
    if([...this.body.querySelectorAll('.agent-approval:not([hidden]) button')].some(b=>b.getClientRects().length))return false;
    return action==='search'?!(compactClient()&&this.body.dataset.detail==='true'):!!this.list.querySelector('.queue-card');
  }
  focusAgentSearch(){
    if(!this.shortcutAvailable('search'))return false;
    this.search.focus();this.search.select();return true;
  }
  cycleVisibleAgent(direction:-1|1):boolean {
    if(!this.shortcutAvailable('cycle'))return false;
    const cards=[...this.list.querySelectorAll<HTMLButtonElement>('.queue-card')];
    if(!cards.length)return false;
    const index=cards.findIndex(card=>card.dataset.agentId===this.selected);
    const next=cards[index<0?(direction===1?0:cards.length-1):index+direction];
    const origin=document.activeElement;
    const fromComposer=origin instanceof HTMLTextAreaElement&&origin.matches('.agent-composer textarea');
    if(!next)return !fromComposer; // No switch at the edge; keep text selection available there.
    const id=next.dataset.agentId;
    const focusCard=this.list.contains(origin);
    if(fromComposer)origin.blur();
    next.click();
    const selected=[...this.list.querySelectorAll<HTMLButtonElement>('.queue-card')].find(card=>card.dataset.agentId===id);
    if(selected?.getClientRects().length&&focusCard)selected.focus({preventScroll:true});
    else if(fromComposer){if(this.chosen()?.item.acp)this.acpChat.focusComposer();else this.composer.focus({preventScroll:true});}
    if(selected?.getClientRects().length)selected.scrollIntoView({block:'nearest',inline:'nearest'});
    return true;
  }
  private streams=new Workstreams(()=>this.render());
  private expandedSchedules=new Set<string>();
  private draftKey() { return `${this.selected}/${this.detailData?.instance || 'unverified'}`; }
  private render() {
    if (!this.visible||this.dragging||this.streams.dragging) return;
    const hosts = this.snapshot?.hosts || [];
    for(const host of hosts)for(const item of host.items)if(item.card&&item.attention?.instance)this.mergeCard(item,item.attention.instance,item.card);
    this.options(this.hostSelect, 'All machines', hosts.map(h => [h.id, h.name]), this.host);
    const projects = new Map<string, string>();
    for (const h of hosts.filter(h => !this.host || h.id === this.host)) for (const item of h.items) projects.set(JSON.stringify([h.id, item.project]), `${h.name} · ${item.project}`);
    this.options(this.projectSelect, 'All projects', [...projects], this.project);
    const layout=agentLayout(),positions=new Map((layout?.order||[]).map((key,index)=>[key,index]));
    const entries = this.entries().sort((a,b)=>{const pinned=Number(!!b.item.card?.pinned)-Number(!!a.item.card?.pinned);if(pinned)return pinned;if(a.item.card?.pinned&&b.item.card?.pinned&&layout?.pinned_sort!=='activity')return (positions.get(a.item.card.order_key||'')??Number.MAX_SAFE_INTEGER)-(positions.get(b.item.card.order_key||'')??Number.MAX_SAFE_INTEGER)||a.h.name.localeCompare(b.h.name)||a.item.id.localeCompare(b.item.id);return Number(needsAttention(b.item))-Number(needsAttention(a.item))||rank[stateOf(a.item)]-rank[stateOf(b.item)]||a.h.name.localeCompare(b.h.name)||a.item.id.localeCompare(b.item.id);});
    if(this.command){
      const choices=hosts.flatMap(h=>h.items.flatMap(item=>{
        const name=item.card?.name||item.window_name,instance=item.attention?.instance;
        if(!instance||h.error||stateOf(item)==='disconnected'||!/^cc-coordinator(?:[. -]|$)/i.test(name))return [];
        return [{key:JSON.stringify([h.id,h.connection_revision,item.id,instance,item.acp?.instance]),id:item.id,label:name+' · '+h.name,pane:item.pane}];
      }));
      const labels=choices.map(c=>c.label);
      for(const c of choices)if(labels.indexOf(c.label)!==labels.lastIndexOf(c.label))c.label+=' · '+c.pane;
      const picked=this.command.choose(choices,!!this.snapshot);
      if(this.selected!==picked?.id||this.coordinatorKey!==picked?.key){
        this.openedForRead='';
        this.detail.querySelector<HTMLTextAreaElement>('.agent-composer textarea:focus')?.blur();
        // A restarted CLI can reuse the same pane and queue ID.
        if(picked&&this.selected===picked.id){
          this.detailKey='';
          this.conversations.delete(picked.id);
        }
      }
      this.coordinatorKey=picked?.key;
      this.selected=picked?.id||'';
      const selected=this.chosen();
      const workers=hosts.flatMap(h=>h.items.flatMap(item=>{
        const instance=item.attention?.instance,state=stateOf(item);
        if(!instance||item.id===this.selected)return [];
        const metrics=item.token_metrics,context=metrics?.context;
        const used=context?.used,capacity=context?.window;
        const fill=!metrics?.stale&&metrics?.association!=='project'&&(!metrics?.instance||metrics.instance===instance)&&
          used!=null&&used>=0&&capacity!=null&&capacity>0?Math.min(1,used/capacity):undefined;
        return [{provider:item.agent,acp:item.acp,conversation:item.attention?.history_id,schedule:item.schedule,watch:item.wake_watch,name:agentTitle(item),machine:h.name,state:h.error?'disconnected':state,
          runtime:item.runtime_seconds,fill,ticket:item.ticket_number,
          target:{host:h.id,connection:h.connection_revision,session:item.session,window:item.window,pane:item.pane,instance}}];
      }));
      this.command.updateApprovals(hosts.flatMap(h=>h.error?[]:h.items.flatMap(item=>{
        const instance=item.attention?.instance;
        if(!instance||!item.wake_watch||stateOf(item)!=='approval'||item.activity?.source==='terminal_question')return [];
        const target={host:h.id,connection:h.connection_revision,session:item.session,window:item.window,pane:item.pane,instance};
        const label=[agentTitle(item),item.ticket_number?'CC-'+item.ticket_number:'',h.name,item.agent,item.pane].filter(Boolean).join(' · ');
        return [{key:JSON.stringify([target,item.acp?.instance,item.acp?.conversation,item.activity?.transition,item.activity?.source,label,item.prompt]),
          target,label,prompt:item.prompt,input:inputSource(item.activity?.source),inspect:()=>this.inspectWorker(h,item)}];
      })));
      this.command.orbit.update(selected?stateOf(selected.item):'offline',workers,hosts,
        selected?.item.attention?.instance?{host:selected.h.id,instance:selected.item.attention.instance}:undefined);

    }else if (!entries.some(e => e.item.id === this.selected) && !(this.openedForRead === this.selected && this.chosen())&&!(this.search.value.trim()&&this.chosen())) this.selected = entries[0]?.item.id || '';
    const focusedCard=this.list.contains(document.activeElement)?(document.activeElement as HTMLElement).closest<HTMLElement>('.queue-card')?.dataset.agentId:undefined;
    this.searchStatus.textContent=this.search.value.trim()?`${entries.length} matching agent${entries.length===1?'':'s'}`:'';
    const scroll = this.list.scrollTop;
    this.cardTokens.clear();
    const streamKey=(item:Item)=>item.schedule?'':item.card?.order_key||'';
    if(!this.command)this.streams.members=hosts.flatMap(h=>h.items.flatMap(item=>streamKey(item)?[{
      key:streamKey(item),label:agentTitle(item)+' · '+h.name,
      state:h.error?'disconnected':[stateOf(item).replaceAll('_',' '),unread(item.attention)?'unread':'',
        item.activity?.evidence_at?new Date(item.activity.evidence_at*1000).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}):''].filter(Boolean).join(' · ')
    }]:[]));
    const cards=(this.command?[]:entries).map(({ h, item }) => {
      const b = node('button'); b.className = item.id === this.selected ? 'queue-card selected' : 'queue-card'; b.dataset.agentId=item.id;if(item.card?.pinned&&item.card.order_key)b.dataset.orderKey=item.card.order_key;b.setAttribute('aria-pressed', String(item.id === this.selected)); b.classList.toggle('needs-attention', needsAttention(item));
      b.oncontextmenu=event=>{event.preventDefault();this.openCardActions(h,item,event.clientX,event.clientY);};b.onkeydown=event=>{if(event.altKey&&!event.ctrlKey&&!event.shiftKey&&!event.metaKey&&['ArrowDown','ArrowUp'].includes(event.key)&&this.canReorder(item)){event.preventDefault();void this.stepPinned(item.card!.order_key!,event.key==='ArrowUp'?-1:1);return;}if(!event.ctrlKey&&!event.shiftKey&&!event.altKey&&!event.metaKey&&['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();const cards=[...this.list.querySelectorAll<HTMLButtonElement>('.queue-card')],i=cards.indexOf(b);cards[event.key==='Home'?0:event.key==='End'?cards.length-1:(i+(event.key==='ArrowDown'?1:cards.length-1))%cards.length]?.focus();}else if(event.key==='ContextMenu'||event.shiftKey&&event.key==='F10'){event.preventDefault();const rect=b.getBoundingClientRect();this.openCardActions(h,item,rect.left,rect.bottom);}};b.title='Right-click or Shift+F10 for agent actions';
      const folder = node('span', compactClient() ? projectName(item.project) : item.project); folder.title = item.project; folder.hidden = compactClient() && agentTitle(item) === projectName(item.project);
      b.classList.toggle('pinned',!!item.card?.pinned);
      if(item.card?.color&&/^#[0-9a-f]{6}$/i.test(item.card.color)){b.classList.add('has-custom-color');b.style.setProperty('--agent-card-color',item.card.color);}
      folder.className='queue-card-path';
      const machine=node('small',`${h.name} / ${item.agent}`);machine.className='queue-card-machine';
      const name=node('strong',item.card?.name||(waiting(item)?item.prompt:agentTitle(item)));if(item.schedule)name.append(' · '+new Date(item.schedule.due*1000).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}));
      name.className='queue-card-name';name.title=name.textContent||'';
      const metrics=item.token_metrics;const model=metrics?.association==='process'&&metrics.provider===item.agent&&(!metrics.instance||metrics.instance===item.attention?.instance)?metrics.model?.trim():'';const harness=model?`${item.agent} / ${model}`:item.agent;
      const context=node('small');context.className='queue-card-context';if(item.acp){const badge=node('span','ACP');badge.className='agent-protocol';context.append(badge,document.createTextNode(' · '));}context.title=`${h.name} · ${harness} · ${item.project} · ${item.session_name} / ${item.window_name} / ${item.pane}`;
      if(item.wake_watch&&!h.error&&stateOf(item)!=='disconnected'){
        const label=item.wake_watch==='muted'?'Coordinator notifications muted':item.wake_watch==='paused'?'Coordinator watch paused':'Watched by coordinator';
        const eye=node('span');eye.className='queue-watch '+item.wake_watch;eye.title=label;
        eye.setAttribute('role','img');eye.setAttribute('aria-label',label);
        machine.prepend(eye);context.prepend(eye.cloneNode(true));context.title+=' · '+label;
      }
      const attention=[item.attention?.finished?'Finished':'',item.attention?.new_approval?(inputSource(item.activity?.source)?'New input request':'New approval'):'',item.attention?.unread_reply?'Unread reply':''].filter(Boolean);
      if(attention.length){const dot=node('span');dot.className='queue-card-unread';dot.setAttribute('role','img');dot.setAttribute('aria-label',attention.join(' · '));dot.title=attention.join(' · ');context.append(dot);}
      context.append(document.createTextNode(`${h.name} · ${harness} · ${projectName(item.project)}`));
      if(item.acp?.command_running){const command=node('span','Command running');command.className='queue-background-count';context.append(command);}
      const background=backgroundLabel(item.background_tasks,stateOf(item)==='disconnected');if(background){for(const parent of [machine,context]){const badge=node('span',background);badge.className='queue-background-count';if(parent===context)parent.prepend(badge,document.createTextNode(' · '));else parent.append(badge);}}
      b.title=`${name.textContent}\n${context.title}\nRight-click or Shift+F10 for agent actions`;
      if(stateOf(item)==='rate_limited'){const limit=node('small',item.activity?.reason||'Provider usage limit');limit.className='queue-card-note';limit.title=limit.textContent||'';b.append(limit);}
      if(item.folder_trust){const trust=node('small',item.folder_trust.title);trust.className='queue-card-prompt';b.append(trust);}
      const tokens=new AgentTokenMetrics();this.cardTokens.set(item.id,tokens);tokens.update(item.token_metrics,!!h.error||stateOf(item)==='disconnected');const duration=node('span',runtimeLabel(item.runtime_seconds));duration.className='queue-card-runtime';duration.title=`${h.error||stateOf(item)==='disconnected'?'Last observed runtime':'Runtime'} since ${item.acp?'ACP broker':'agent process'} start${duration.textContent==='—'?' unavailable':`: ${duration.textContent}`}`;duration.setAttribute('aria-label',duration.title);tokens.element.append(duration);
      b.append(machine,stateBadge(item.activity,stateOf(item)),name,folder,context,node('small',`${item.session_name} / ${item.window_name} / ${item.pane}`),tokens.element);
      b.dataset.hasPrompt=String(!!item.card?.name&&waiting(item));
      if(item.card?.notes){const note=node('span',item.card.notes);note.className='agent-card-note-preview queue-card-note';note.title=item.card.notes;b.append(note);}if(item.card?.name&&waiting(item)){const prompt=node('span',item.prompt);prompt.className='agent-card-note-preview queue-card-prompt';prompt.title=item.prompt;b.append(prompt);}
      const flags = node('span'); flags.className = 'attention-flags';
      if (item.attention?.finished) flags.append(node('span', 'Finished'));
      if (item.attention?.new_approval) flags.append(node('span', inputSource(item.activity?.source) ? 'New input request' : 'New approval'));
      if (item.attention?.unread_reply) flags.append(node('span', 'Unread reply'));
      b.append(flags);
      if(item.card?.pinned){const label=node('span',this.canReorder(item)?'⠿':'Pinned');label.className='queue-card-pin-label';b.append(label);if(this.canReorder(item))this.bindPinnedDrag(b,label,item.card!.order_key!);}
      this.streams.bind(b,streamKey(item));
      b.onclick = () => {
        this.workflows.close();
        const firstOpen = this.openedForRead !== item.id;
        this.selected = item.id; this.openedForRead = item.id; this.body.dataset.detail = 'true'; this.render();
        requestAnimationFrame(() => {
          if (this.selected !== item.id) return;
          if (firstOpen) this.history.scrollTop = this.history.scrollHeight;
          void this.acknowledge();
        });
      }; return b;
    });
    const groups=new Map<string,number[]>();
    cards.forEach((_,i)=>{const key=entries[i].item.schedule?.id;if(key){const members=groups.get(key)||[];members.push(i);groups.set(key,members)}});
    const list:HTMLElement[]=this.command?[]:this.streams.warning();
    const shown=new Set<string>();
    const filtering=!!(this.search.value.trim()||this.host||this.project||this.statusSelect.value);
    for(const [i,b] of cards.entries()){
      const work=this.streams.group(streamKey(entries[i].item));
      if(work){
        if(!shown.has(work.id)){
          shown.add(work.id);
          list.push(this.streams.section(work,cards.filter((_,n)=>work.members.includes(streamKey(entries[n].item))),filtering));
        }
        continue;
      }
      const group=entries[i].item.schedule;
      if(!group){list.push(b);continue}
      const members=groups.get(group.id)!;if(i!==members[0])continue;
      const expanded=this.expandedSchedules.has(group.id)||members.length===1;
      const blocked=members.filter(n=>waiting(entries[n].item)).length;
      const count=members.length+' run'+(members.length===1?'':'s');
      const toggle=node('button',(expanded?'▾ ':'▸ ')+group.title+' · '+count+(blocked?' · '+blocked+' waiting':''));
      toggle.className='queue-schedule';toggle.dataset.schedule=group.id;toggle.disabled=members.length===1;
      toggle.setAttribute('aria-expanded',String(expanded));
      toggle.onclick=()=>{if(expanded)this.expandedSchedules.delete(group.id);else this.expandedSchedules.add(group.id);this.render();this.list.querySelector<HTMLButtonElement>('[data-schedule="'+CSS.escape(group.id)+'"]')?.focus({preventScroll:true})};
      list.push(toggle);
      const sorted=[...members].sort((a,b)=>Number(waiting(entries[b].item))-Number(waiting(entries[a].item))||entries[b].item.schedule!.due-entries[a].item.schedule!.due);
      if(expanded)list.push(...sorted.map(n=>cards[n]));
      else list.push(cards[sorted.find(n=>entries[n].item.id===this.selected)??sorted[0]]);
    }
    if(!this.command&&!filtering)for(const work of this.streams.groups)if(!shown.has(work.id))list.push(this.streams.section(work,[],false));
    const workflows=this.host||this.project||this.statusSelect.value?[]:this.workflows.cards(this.search.value);
    const focusedWorkflow=document.activeElement;
    this.list.replaceChildren(...workflows,...list);
    if(focusedWorkflow instanceof HTMLButtonElement&&workflows.includes(focusedWorkflow))focusedWorkflow.focus({preventScroll:true});
    if(focusedCard)[...this.list.querySelectorAll<HTMLButtonElement>('.queue-card')].find(b=>b.dataset.agentId===focusedCard)?.focus({preventScroll:true});
    this.list.scrollTop = scroll;
    if (!entries.length&&!workflows.length&&!list.length) this.list.append(node('p', this.snapshot ? 'No agents match these filters.' : 'Checking machines…'));
    this.syncPresentation(false);
    this.root.querySelector('h1')!.textContent = compactClient() ? 'Agents' : 'AI Queue';
    const total=hosts.reduce((count,h)=>count+h.items.length,0);
    const query=this.search.value.trim();
    const count=this.snapshot?`${entries.length} of ${total} agent${total===1?'':'s'}`:'Checking machines…';
    const summary=query?`${count} · Clearing filters keeps “${query}”.`:count;
    if(this.filterSummary.textContent!==summary)this.filterSummary.textContent=summary;
    this.clearFilters.disabled=!(this.host||this.project||this.statusSelect.value);
    const chosen = this.chosen();
    const card=chosen?.item.card;
    const chatColor=card?.color&&card.chat_color!==false&&/^#[0-9a-f]{6}$/i.test(card.color)?card.color:'';
    this.detail.classList.toggle('has-chat-color',!!chatColor);
    if(chatColor)this.detail.style.setProperty('--agent-chat-color',chatColor);
    else this.detail.style.removeProperty('--agent-chat-color');
    const nextHeader=chosen?.item.acp?this.acpChat.headerElement:chosen?this.nativeNodes[0]:undefined;if(this.dockedHeader&&this.dockedHeader!==nextHeader)this.dockHeader();
    const activeFilters=Number(!!this.host)+Number(!!this.project)+Number(!!this.statusSelect.value);this.filterTrigger.textContent=activeFilters?`Filters (${activeFilters})`:'Filters';this.filterTrigger.title=activeFilters?`${activeFilters} active filters`:'Agent filters and tools';
    this.detailsPanel.setContext(chosen&&!chosen.item.acp?`${chosen.item.id}/${chosen.item.attention?.instance||''}`:'',chosen?`${agentTitle(chosen.item)} · ${chosen.h.name} · ${chosen.item.agent} · ${chosen.item.project}`:'');
    if(chosen?.item.acp){
      if(!this.nativeHidden.size){for(const node of this.nativeNodes)this.nativeHidden.set(node,node.hidden);this.detailData=undefined;this.detailKey='';this.detailRequest++;this.loadingDetail=false;}
      for(const node of this.nativeNodes)node.remove();
      if(!this.acpChat.element.parentElement)this.detail.append(this.acpChat.element);
      this.acpChat.setTarget(this.acpTarget(chosen.h,chosen.item),this.openedForRead===chosen.item.id);
    }else{
      this.acpChat.setTarget(undefined);this.acpChat.element.remove();
      if(this.nativeHidden.size){this.detail.append(...this.nativeNodes);for(const [node,hidden]of this.nativeHidden)node.hidden=hidden;this.nativeHidden.clear();}
    for(const button of this.agentOutboxes)button.disabled=!chosen?.item.attention?.instance;
    this.restartAgent.disabled=this.closeAgent.disabled=this.editCard.disabled=!chosen?.item.attention?.instance||stateOf(chosen.item)==='disconnected';this.switchMode.disabled=this.editCard.disabled||!chosen||!['codex','claude'].includes(chosen.item.agent);this.switchMode.title=chosen&&['codex','claude'].includes(chosen.item.agent)?'Resume this conversation in '+(chosen.item.acp?'native':'ACP')+' mode':'Pi resume handoffs are not verified';this.cardNotes.textContent=chosen?.item.card?.notes||'';this.cardNotes.hidden=!this.cardNotes.textContent;
    this.mute.hidden = !chosen?.item.attention;
    if (chosen?.item.attention) { this.mute.textContent = this.notifications.isMuted(JSON.stringify([chosen.item.attention.key, chosen.item.attention.instance])) ? 'Unmute notifications' : 'Mute notifications'; }
    this.historyBadge.hidden=this.detailData?.association!=='project'||this.detailKey!==this.selected;
    this.subtitle.textContent = chosen ? `${chosen.h.name} · ${projectName(chosen.item.project)}${this.detailData?.association === 'project' && this.detailKey === this.selected ? ' · Project history' : ''}` : '';
    this.title.textContent = chosen ? (chosen.item.card?.name || (waiting(chosen.item) ? chosen.item.prompt : agentTitle(chosen.item))) : 'Nothing to review';this.title.title=this.title.textContent;
    this.location.textContent = chosen ? `${chosen.h.name} · ${chosen.item.project}` : 'Codex, Claude and pi panes appear here while running, including when they are not waiting for input.';
    const badge = stateBadge(this.currentActivity(), chosen ? stateOf(chosen.item) : 'unknown');
    this.activityBadge.replaceWith(badge); this.activityBadge = badge;
    if (chosen && stateOf(chosen.item) === 'disconnected') {
      this.detailRequest++; this.loadingDetail = false;
      if (this.detailData) { this.detailData.message_token = undefined; if (this.detailData.approval) this.detailData.approval.token = undefined; }
      this.detailFeedback.textContent = chosen.item.activity?.reason || 'Agent disconnected';
      this.chatNotice.hidden = false; this.chatNotice.textContent = this.detailFeedback.textContent;
    }
    if (this.detailKey !== this.selected) {
      this.clearRecall(); this.detailRequest++; this.loadingDetail = false; this.readAvailable = false; this.detailKey = this.selected; this.detailData = undefined; this.detailUnavailable = false;
      this.composer.value = ''; this.history.replaceChildren(); this.conversationSelect.replaceChildren(); this.association.textContent = ''; this.context.textContent = chosen?.item.context || '';
      this.sendFeedback.textContent = ''; this.chatNotice.hidden = true; this.older.hidden = true; this.updateSend();
      if (chosen) void this.loadDetail(true);
    }
    this.detail.querySelector<HTMLFormElement>('form')!.hidden = !chosen;
    this.detail.querySelector('.agent-screen > summary')!.textContent = chosen && stateOf(chosen.item) === 'disconnected' ? 'Last observed terminal context' : 'Live terminal context';
    this.conversationSelect.hidden = !chosen || !!this.detailData?.folder_trust || this.detailData?.activity?.state==='awaiting_trust';
    this.updateSend();
    this.markRead.hidden = !unread(this.detailData?.read_state || chosen?.item.attention);
    }
    this.dockHeader(nextHeader);
    this.command?.mount(chosen?this.detail.querySelector<HTMLFormElement>('form.agent-composer'):null);
    const issues = hosts.filter(h => h.error);
    this.feedback.dataset.error = this.cardActionError?'true':'false';
    this.feedback.textContent = this.cardActionError || (this.snapshot ? `Checked ${new Date(this.snapshot.checked_at * 1000).toLocaleTimeString()}` : 'Checking machines…');
    this.filterChecked.textContent=this.feedback.textContent;
    this.hostIssueSummary.hidden=issues.length===0;
    const issueLabel=`${issues.length} machine${issues.length===1?'':'s'} unavailable`;this.hostIssueSummary.textContent=`⚠ ${issues.length}`;this.hostIssueSummary.title=issueLabel;this.hostIssueSummary.setAttribute('aria-label',issueLabel);this.hostIssueChecked.textContent=this.snapshot?`Checked ${new Date(this.snapshot.checked_at*1000).toLocaleTimeString()}`:'Checking machines…';
    const issueSignature=JSON.stringify(issues.map(h=>[h.id,h.name,h.error,h.limited]));
    if(issueSignature!==this.hostIssueSignature){this.hostIssueSignature=issueSignature;this.hostIssueBody.replaceChildren(...issues.map(host=>{
      const section=node('section');const keyChanged=!!host.error&&/REMOTE HOST IDENTIFICATION HAS CHANGED|Host key verification failed/i.test(host.error);
      section.append(node('strong',`${host.name} · ${keyChanged?'SSH identity not verified':'Unavailable'}`));
      if(keyChanged)section.append(node('p','A different OS on a dual-boot machine can present a different SSH key. CC will reconnect when the trusted OS returns. Verify any new key independently before updating SSH trust.'));
      const detail=node('pre',host.error||'Machine unavailable');section.append(detail);return section;
    }));if(!issues.length)this.hostIssueBody.append(node('p','All machines available.'));}
  }
  private updateSend() {
    if(this.chosen()?.item.acp)return;
    const data = this.detailData;
    this.sendButton.disabled = this.submitting || !!data?.input_request || (this.chosen() ? stateOf(this.chosen()!.item) === 'disconnected' : true) || !data?.send_available || !data.message_token || !this.composer.value.trim() || new TextEncoder().encode(this.composer.value).length > 12000 || this.uncertain.has(this.draftKey());
    this.sendButton.textContent=this.currentActivity()?.state==='working'?'Queue message':'Send message';
    this.sendButton.title=this.sendButton.textContent;
    this.composer.readOnly = this.submitting || !data?.instance || !!data?.approval || !!data?.input_request || !!data?.attention;
    this.renderApproval();
    this.renderActivity();
    this.deliveryReview.hidden = !this.uncertain.has(this.draftKey());
  }
  private currentActivity() {
    const chosen = this.chosen();
    if (!chosen) return undefined;
    const queued = chosen.item.activity;
    if (queued?.state === 'disconnected') return queued;
    const detailed = this.detailKey === this.selected ? this.detailData?.activity : undefined;
    return detailed && (!queued || detailed.observed_at >= queued.observed_at) ? detailed : queued;
  }
  private latestReply(data = this.detailData) {
    const message = [...(data?.messages || [])].reverse().find(m => m.role === 'assistant');
    return message ? `${message.id}/${message.text}` : '';
  }
  private activitySignature(activity = this.currentActivity()) {
    return activity ? `${activity.state}/${activity.source}/${activity.transition || activity.evidence_at || ''}` : '';
  }
  private renderActivity() {
    const chosen=this.chosen(),data=this.detailKey===this.selected?this.detailData:undefined;
    const sameProcess=!!chosen?.item.attention?.instance&&data?.instance===chosen.item.attention.instance;
    let metrics=sameProcess?data?.token_metrics:chosen?.item.token_metrics;
    if(sameProcess&&data?.association==='process'&&chosen?.item.attention?.history_id&&chosen.item.attention.history_id!==data.selected)metrics=undefined;
    if(chosen&&sameProcess&&data?.association==='process'&&data.selected&&metrics?.association==='process'&&metrics.instance===data.instance&&metrics.conversation===data.selected&&metrics.provider===chosen.item.agent&&(!chosen.item.attention?.history_id||chosen.item.attention.history_id===metrics.conversation)&&!this.detailUnavailable&&!chosen.h.error&&stateOf(chosen.item)!=='disconnected'){
      const old=chosen.item.token_metrics;
      if((!!old||metrics.observed_at>=(this.snapshot?.checked_at||0))&&(!old||old.instance===metrics.instance&&old.conversation===metrics.conversation)){
        if(old&&old.observed_at>metrics.observed_at)metrics=old;
        else chosen.item.token_metrics=metrics;
        this.cardTokens.get(chosen.item.id)?.update(metrics);
      }
    }
    this.tokenMetrics.element.hidden=!chosen;this.tokenMetrics.update(metrics,this.detailUnavailable||!!chosen&&stateOf(chosen.item)==='disconnected'||!!chosen?.h.error);


    const selected=this.chosen();const detailed=this.detailKey===this.selected&&this.detailData?.instance===selected?.item.attention?.instance?this.detailData?.background_tasks:undefined;const queued=selected?.item.background_tasks;const background=detailed&&(!queued||detailed.observed_at>=queued.observed_at)?detailed:queued;this.backgroundTasks.update(background,this.detailUnavailable||this.currentActivity()?.state==='disconnected');
    const activity = this.currentActivity(), key = this.draftKey(), pending = this.pendingReplies.get(key);
    if (pending && (Date.now() - pending.at > 15 * 60 * 1000 || this.latestReply() !== pending.reply ||
      (activity?.state === 'ready' && this.activitySignature(activity) !== pending.activity))) this.pendingReplies.delete(key);
    let text = '', busy = false;
    if (!this.chosen()) text = '';
    else if (this.detailUnavailable || activity?.state === 'disconnected') text = 'Live activity unavailable · reconnecting';
    else if(activity?.state==='awaiting_trust'||this.detailData?.folder_trust) text=this.detailData?.folder_trust?.receipt?.status==='declined'?'Folder trust declined · agent remains blocked':'Waiting for folder trust · review the folder disclosure';
    else if (this.detailData?.approval || activity?.state === 'approval') text = inputSource(activity?.source) ? (this.detailData?.input_request?.token ? 'Waiting for input · choose an answer below' : this.detailData?.input_request?.submitted ? 'Answer sent · waiting for agent activity' : 'Waiting for input · respond in terminal') : 'Waiting for your approval';
    else if (this.submitting) { text = 'Submitting…'; busy = true; }
    else if (activity?.state === 'working') { text = 'Agent is working…'; busy = true; }
    else if (this.pendingReplies.has(key)) { text = pending && Date.now() - pending.at > 30000 ? 'Waiting for a reply · live status unavailable' : 'Message sent · waiting for agent activity…'; busy = true; }
    else if (activity?.state === 'ready') text = 'Ready';
    else text = 'Live status unverified';
    this.liveActivity.hidden = !text;
    this.liveActivity.dataset.busy = String(busy);
    this.liveActivity.title = activity?.reason || 'No verified live provider status is available';
    if (this.liveActivity.textContent !== text) this.liveActivity.textContent = text;
  }
  private approvalKey() { return `${this.draftKey()}/${this.detailData?.approval?.id || this.detailData?.survey?.id || ''}`; }
  private renderApproval() {
    const survey = this.detailData?.survey;
    this.surveyRow.hidden = !survey || !!(this.detailData?.approval || this.detailData?.folder_trust || this.detailData?.input_request);
    if (survey && !this.surveyRow.hidden) {
      const key = this.approvalKey();
      const button = node('button', 'Dismiss');
      button.type = 'button';
      button.disabled = this.detailUnavailable || this.submitting || !survey.token || !!survey.submitted ||
        this.approvalPending.has(key) || !this.chosen() || stateOf(this.chosen()!.item) === 'disconnected';
      button.onclick = () => { if (key === this.approvalKey()) void this.decide('dismiss'); };
      const status = this.approvalFeedback.get(key) || (survey.submitted ? 'Dismissal requested' : 'Optional Claude feedback survey');
      this.surveyRow.replaceChildren(node('span', status), button);
    }
    const trust=this.detailData?.folder_trust;
    if(trust){if(this.approvalCard.nextElementSibling!==this.history)this.history.before(this.approvalCard);const chosen=this.chosen();this.approvalCard.hidden=false;this.approvalCard.setAttribute('aria-label','Folder trust');if(chosen)this.trustControls.render(this.approvalCard,{host:chosen.h.id,session:chosen.item.session,window:chosen.item.window,pane:chosen.item.pane,instance:this.detailData?.instance||'',conversation:''},trust,this.submitting||this.detailUnavailable||stateOf(chosen.item)==='disconnected');return;}
    const form=this.detail.querySelector('form');if(form&&this.approvalCard.nextElementSibling!==form)this.detail.insertBefore(this.approvalCard,form);
    const approval = this.detailData?.approval;
    const question=this.detailData?.input_request || (this.detailData?.activity?.source==='claude_input'?{id:'native-waiting',title:'Claude is waiting for input',context:this.detailData.context.slice(-12000)}:undefined);
    this.approvalCard.hidden = !approval&&!question;
    this.approvalCard.setAttribute('aria-label',approval?'Tool approval':'Input request');
    if(!approval&&question){
      const chosen=this.chosen();
      if(chosen)this.questionControls.render(this.approvalCard,{host:chosen.h.id,session:chosen.item.session,window:chosen.item.window,pane:chosen.item.pane,instance:this.detailData?.instance||'',conversation:this.detailData?.selected||''},question,this.submitting||stateOf(chosen.item)==='disconnected');
      this.detail.querySelector<HTMLFormElement>('form')!.hidden=true;return;
    }
    this.detail.querySelector<HTMLFormElement>('form')!.hidden = !!approval || !this.chosen();
    if (!approval) { this.approvalCard.replaceChildren(); return; }
    if (document.activeElement === this.composer) this.composer.blur();
    const key = this.approvalKey(), review = node('details');
    review.open = this.approvalCard.querySelector('details')?.open ?? true;
    review.append(node('summary', 'Review tool request'), node('pre', approval.context));
    const choices = node('div'); choices.className = 'approval-choices';
    const blocked = this.submitting || !approval.token || approval.submitted || this.approvalPending.has(key) || stateOf(this.chosen()!.item) === 'disconnected';
    for (const choice of approval.choices) {
      const button = node('button', choice.label); button.disabled = !!blocked;
      button.onclick = () => { void this.decide(choice.id); }; choices.append(button);
    }
    const feedback = node('p', this.approvalFeedback.get(key) || (approval.submitted ? 'Decision submitted. Waiting for the agent to continue. Do not submit it again.' : 'Choose exactly what to allow or decline.'));
    feedback.setAttribute('role', 'status');
    this.approvalCard.replaceChildren(node('strong', 'Approval required'), node('p', approval.title), review, choices, feedback);
  }
  private async decide(choice: string) {
    const approval = this.detailData?.approval ?? this.detailData?.survey, chosen = this.chosen();
    if (!approval?.token || !chosen || this.submitting || approval.submitted || this.approvalPending.has(this.approvalKey())) return;
    const key = this.approvalKey(), selected = this.selected;
    this.submitting = true; this.detailRequest++; this.loadingDetail = false;
    this.approvalPending.add(key); this.approvalFeedback.set(key, choice === 'dismiss' ? 'Dismissing survey…' : 'Submitting decision…'); this.updateSend();
    try {
      const response = await fetch(`/api/v1/hosts/${encodeURIComponent(chosen.h.id)}/agents/approval`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: approval.token, choice }), signal: AbortSignal.timeout(25000) });
      const body = await response.json();
      if (!response.ok) {
        if ([400, 409, 429].includes(response.status)) this.approvalPending.delete(key);
        throw new Error(body.error || 'Could not submit decision');
      }
      this.approvalFeedback.set(key, choice === 'dismiss' ? 'Dismissal requested' : 'Decision submitted. Waiting for the agent to continue.');
    } catch (error) {
      this.approvalFeedback.set(key, `${String(error)}${this.approvalPending.has(key) ? ' Check the agent before responding again; delivery may be uncertain.' : ' Refresh and review the latest request.'}`);
    } finally {
      this.submitting = false; approval.token = undefined;
      this.updateSend(); if (this.selected === selected) void this.loadDetail();
      void this.refresh();
    }
  }
  private async loadDetail(reset = false, before?: number) {
    const chosen = this.chosen(); if (!chosen || chosen.item.acp || this.submitting || (this.loadingDetail && !reset)) return;
    if (stateOf(chosen.item) === 'disconnected') {
      this.detailFeedback.textContent = chosen.item.activity?.reason || 'Agent disconnected';
      this.chatNotice.hidden = false; this.chatNotice.textContent = this.detailFeedback.textContent;
      if (this.detailData) { this.detailData.message_token = undefined; if (this.detailData.approval) this.detailData.approval.token = undefined; }
      this.updateSend(); return;
    }
    this.loadingDetail = true; this.readAvailable = false; this.lastDetailPoll = Date.now();
    const { h, item } = chosen, key = this.selected, request = ++this.detailRequest;
    const query = new URLSearchParams({ session: item.session, window: item.window, pane: item.pane, connection_revision: h.connection_revision });
    const conversation = this.conversations.get(key); if (conversation) query.set('conversation', conversation);
    if (this.detailData?.history_branch) query.set('known_branch', this.detailData.history_branch);
    if (before != null) query.set('before', String(before));
    else if (!reset && this.detailData?.history_version) query.set('known_version', this.detailData.history_version);
    if (reset) this.detailFeedback.textContent = 'Loading conversation…';
    try {
      const response = await fetch(`/api/v1/hosts/${encodeURIComponent(h.id)}/agents/conversation?${query}`, { signal: AbortSignal.timeout(25000) });
      const data: Detail & {error?: string} = await response.json();
      if (!response.ok) throw new Error(data.error || 'Conversation unavailable');
      if (request !== this.detailRequest || key !== this.selected) return;
      if(this.command&&data.instance!==item.attention?.instance)throw Error('Coordinator process changed. Select the current coordinator again.');
      const previous = this.detailData;
      const live=data.conversations.find(c=>c.linked);
      const waitingForTrust=!!data.folder_trust || data.activity?.state==='awaiting_trust';
      if(waitingForTrust)this.conversations.delete(key);
      else if(query.has('conversation')&&((data.pending_native_session&&data.pending_native_session!==previous?.pending_native_session)||(previous?.pending_native_session&&live?.session===previous.pending_native_session))){
        this.conversations.delete(key);this.detailData=data;window.setTimeout(()=>{if(this.selected===key)void this.loadDetail(true);},0);return;
      }
      if (data.history_unchanged && previous) {
        data.messages = previous.messages; data.activities = previous.activities; data.activity_limited = previous.activity_limited; data.older_cursor = previous.older_cursor; data.history_branch = previous.history_branch; data.history_notice = previous.history_notice;
      } else if (!data.history_reset && before != null && previous && previous.selected === data.selected && previous?.instance === data.instance) {
        const known = new Set(previous.messages.map(m => m.id));
        data.messages = [...data.messages.filter(m => !known.has(m.id)), ...previous.messages];
        const activityIds = new Set((previous.activities || []).map(a => a.id));
        data.activities = [...(data.activities || []).filter(a => !activityIds.has(a.id)), ...(previous.activities || [])];
        data.message_token = previous.message_token; data.read_state = previous.read_state;
      } else if (!data.history_reset && !reset && previous && previous.selected === data.selected && previous?.instance === data.instance && (previous.messages.length || previous.activities?.length)) {
        const known = new Set(data.messages.map(m => m.id));
        const first = Number(data.messages[0]?.id || 0);
        data.messages = [...previous.messages.filter(m => !known.has(m.id) && Number(m.id) < first), ...data.messages];
        const activityIds = new Set((data.activities || []).map(a => a.id));
        const activityFirst = Math.min(first || Infinity, data.activities?.[0]?.position ?? Infinity);
        data.activities = [...(previous.activities || []).filter(a => !activityIds.has(a.id) && a.position < activityFirst), ...(data.activities || [])];
        data.older_cursor = previous.older_cursor;
      }
      if(data.card&&data.instance&&data.instance===item.attention?.instance){this.mergeCard(item,data.instance,data.card);this.title.textContent=item.card?.name||(waiting(item)?item.prompt:agentTitle(item));this.title.title=this.title.textContent;this.cardNotes.textContent=item.card?.notes||'';this.cardNotes.hidden=!this.cardNotes.textContent;const label=this.list.querySelector('.queue-card.selected strong');if(label)label.textContent=this.title.textContent;}
      if(previous?.selected!==data.selected||previous?.instance!==data.instance||previous?.history_branch!==data.history_branch||data.history_reset)this.clearRecall();
      this.detailUnavailable = false; this.detailData = data; this.readAvailable = before == null;
      const draft = this.drafts.get(this.draftKey()) || '';
      if(this.composer.value!==draft){this.composer.value=draft;this.fitComposer();}
      this.context.textContent = data.context;
      const sendReason = waitingForTrust && !data.folder_trust ? 'Review folder trust in the terminal. This menu cannot be answered from chat.' : data.provider !== 'pi' && !data.approval && !data.folder_trust && compactClient() && data.send_reason ? (data.attention ? 'Awaiting approval. Respond from a desktop terminal.' : 'Messaging is unavailable here. Use a desktop terminal.') : data.send_reason;
      this.detailFeedback.textContent = sendReason || (previous?.instance && previous.instance !== data.instance ? 'Agent process changed. Drafts for the previous process have been kept separately.' : data.activity?.reason || 'Provider status unknown.');
      const unlinkedPi = data.provider === 'pi' && !data.folder_trust && ['none','project'].includes(data.association);
      const historyWarning = unlinkedPi
        ? (data.association === 'project'
            ? 'Showing project history, not a verified transcript of this running pi pane.'
            : 'Live pi history is not linked. An empty chat does not mean the agent is idle or that it has not replied.')
          + ' Check the tmux pane for current output.'
        : '';
      this.chatNotice.textContent = [historyWarning, !data.approval ? sendReason : ''].filter(Boolean).join(' ');
      this.chatNotice.hidden = !this.chatNotice.textContent;
      this.historyBadge.hidden=data.association!=='project';
      this.subtitle.textContent = `${h.name} · ${projectName(item.project)}${data.association === 'project' ? ' · Project history' : ''}`;
      const badge = stateBadge(this.currentActivity()); this.activityBadge.replaceWith(badge); this.activityBadge = badge;
      this.conversationSelect.hidden=waitingForTrust;
      this.options(this.conversationSelect, waitingForTrust?'Waiting for folder trust':data.pending_native_session?'Current new session · '+data.pending_native_session.slice(0,8):'Choose a project conversation', data.conversations.map(c => [c.id, `${c.timestamp || 'Conversation'} · ${(c.session || c.id).slice(0, 8)}${c.linked ? ' · process linked' : ''}`]), data.selected || '');
      this.association.textContent = waitingForTrust?'Folder trust is required. The live conversation will open automatically when available.':data.association==='process_pending'?'Live session identified. Its history will appear after you send the first message.':data.association === 'process' ? 'Conversation linked to this running process.' : data.association === 'project' ? 'Project conversation. This log is not verified as belonging to the running pane.' : 'Choose a conversation from this project. If the CLI exposes a process-linked log, it is selected automatically.';
      this.older.hidden = data.older_cursor == null;
      const top = this.history.scrollTop, height = this.history.scrollHeight;
      const nearBottom = historyAtBottom(this.history,document.activeElement===this.composer?2:59);
      const historyBounds=this.history.getBoundingClientRect();
      const visibleMessage=[...this.history.querySelectorAll<HTMLElement>('.agent-message[data-message-id]')].find(n=>{const r=n.getBoundingClientRect();return r.bottom>historyBounds.top&&r.top<historyBounds.bottom;});
      const anchor=visibleMessage?{id:visibleMessage.dataset.messageId,offset:visibleMessage.getBoundingClientRect().top-historyBounds.top}:undefined;
      if (!data.history_unchanged) {
        const sameConversation = previous?.selected === data.selected && previous?.instance === data.instance && this.detailKey === key && !data.history_reset;
        const expanded = new Set(sameConversation ? [...this.history.querySelectorAll<HTMLDetailsElement>('.agent-activity[open]')].map(n => n.dataset.activityId) : []);
        const groupMembers=new Set<string>();if(sameConversation)for(const group of this.history.querySelectorAll<HTMLDetailsElement>('.agent-activity-run[open]')){try{for(const id of JSON.parse(group.dataset.members||'[]'))groupMembers.add(id);}catch{/* Ignore obsolete view state. */}}
        const focused = document.activeElement instanceof HTMLElement && this.history.contains(document.activeElement)
          ? document.activeElement.closest<HTMLDetailsElement>('.agent-activity,.agent-activity-run')?.dataset.activityId : undefined;
        if(focused&&!focused.startsWith('run:'))groupMembers.add(focused);
        const fileReferences=conversationFilePaths(data.messages);
        const entries: {position: number; order: number; element: HTMLElement;activity?:AgentActivityEntry}[] = data.messages.map(message => {
          const article = node('article'); article.className = `agent-message ${message.role}`; article.dataset.messageId=message.id;
          const body=message.kind?node('pre',message.text):message.role === 'assistant' ? chatMarkdown(message.text,{project:data.project||item.project,machine:h.name,references:fileReferences,download:{host:h.id,connection:h.connection_revision},openFile:path=>this.openFile({host:h.id,connection:h.connection_revision,path})}) : node('div', message.text);
          if(message.kind)body.classList.add('agent-command-text');else if(message.role==='user')body.classList.add('agent-user-text');
          article.append(node('small', `${message.kind==='command'?'Command':message.kind==='command_output'?'Command output':message.role === 'user' ? 'You' : 'Agent'}${message.timestamp ? ` · ${new Date(message.timestamp).toLocaleString()}` : ''}`), body);
          if (message.truncated) article.append(node('small', 'Message shortened for this view. Open the CLI for the full text.'));
          return {position: Number(message.id), order: message.order ?? -1, element: article};
        });
        for (const activity of data.activities || []) entries.push({position: activity.position, order: activity.order, activity, element: activityElement(activity, expanded.has(activity.id))});
        entries.sort((a,b) => a.position - b.position || a.order - b.order);
        this.history.replaceChildren(...groupActivityRuns(entries,groupMembers));
        if (sameConversation && focused) {
          const details=[...this.history.querySelectorAll<HTMLDetailsElement>('.agent-activity,.agent-activity-run')];
          const detail=details.find(n=>n.dataset.activityId===focused)||details.find(n=>n.classList.contains('agent-activity-run')&&focused.startsWith('run:')&&JSON.parse(n.dataset.members||'[]').includes(focused.slice(4)));
          detail?.querySelector('summary')?.focus({preventScroll:true});
        }
        if (data.activity_limited) this.history.prepend(node('p', 'Some older activity is omitted from this page. Message history is unchanged.'));
        if (!entries.length) {const empty=node('p', waitingForTrust?'Conversation history will appear after the folder-trust step.':data.pending_native_session&&!data.selected?(data.send_available?'New session. Send its first message here.':'New session. Check the terminal before sending.'):data.selected ? 'No native conversation messages yet.' : data.conversations.length ? (unlinkedPi ? 'Choose a project conversation to browse its history. It may belong to a different pi session.' : 'Select a conversation to read its history.') : 'No conversation log found for this project. Live terminal context is available below.');empty.className='agent-history-empty';this.history.append(empty);}
      }
      if (!data.history_unchanged && !data.selected && data.conversations.length && !data.pending_native_session && !waitingForTrust) {
        const choose = node('button', 'Choose conversation'); choose.onclick = () => { this.detailsPanel.open(); this.conversationSelect.focus(); }; this.history.append(choose);
      }
      if (!data.history_unchanged) { if (data.history_notice) this.history.prepend(node('p', data.history_notice)); this.history.prepend(this.older); }
      if(data.outbox_entries)this.outbox.ingest(data.outbox_entries);
      this.renderOutbox();
      if (before != null) this.history.scrollTop = top + this.history.scrollHeight - height;
      else if (reset || nearBottom) {
        this.history.scrollTop = this.history.scrollHeight;
        requestAnimationFrame(() => { if (request === this.detailRequest && key === this.selected && historyAtBottom(this.history)) { this.history.scrollTop = this.history.scrollHeight; void this.acknowledge(); } });
      }
      else this.history.scrollTop = top;
      if(!reset&&!nearBottom&&anchor){const current=[...this.history.querySelectorAll<HTMLElement>('.agent-message[data-message-id]')].find(n=>n.dataset.messageId===anchor.id);if(current)this.history.scrollTop+=current.getBoundingClientRect().top-this.history.getBoundingClientRect().top-anchor.offset;}
      this.updateSend(); this.markRead.hidden = !unread(data.read_state);
      if (before == null) void this.acknowledge();
    } catch (error) {
      if (request !== this.detailRequest || key !== this.selected) return;
      this.detailUnavailable = true;
      this.detailFeedback.textContent = String(error);
      this.chatNotice.hidden = false; this.chatNotice.textContent = `Conversation unavailable: ${String(error)}`;
      if (this.detailData) { this.detailData.message_token = undefined; if (this.detailData.approval) this.detailData.approval.token = undefined; }
      this.updateSend();
    } finally {
      if (request === this.detailRequest) this.loadingDetail = false;
    }
  }
  private async acknowledge(explicit = false) {
    if (!explicit && document.querySelector('dialog[open]')) return;
    if(this.chosen()?.item.acp)return;
    const observed = this.detailData?.read_state || (explicit ? this.chosen()?.item.attention : undefined);
    if (this.reading || !observed || !unread(observed) || !this.visible || document.hidden || !this.detail.getClientRects().length) return;
    if (!explicit && (this.openedForRead !== this.selected || !this.readAvailable || this.history.scrollHeight - this.history.scrollTop - this.history.clientHeight > 60)) return;
    const { key, instance, revision, conversation, reply_cursor } = observed;
    const body = { key, instance, revision, conversation: conversation || null, reply_cursor: reply_cursor || null };
    const signature = JSON.stringify(body);
    if (!explicit && signature === this.lastReadAttempt) return;
    this.lastReadAttempt = signature; this.reading = true;
    const selected = this.selected;
    try {
      const response = await fetch('/api/v1/attention/read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: signature, signal: AbortSignal.timeout(14000) });
      const result: ReadState & {error?: string} = await response.json();
      if (!response.ok) throw new Error(result.error || 'Read marker could not be saved');
      if (this.selected === selected && this.detailData?.read_state === observed) {
        // Keep the exact cursor that was rendered. A newer server cursor must
        // not become acknowledged until its messages have been displayed.
        this.detailData.read_state = { ...observed, finished: observed.finished && result.finished, new_approval: observed.new_approval && result.new_approval, unread_reply: observed.unread_reply && result.unread_reply };
        this.markRead.hidden = !unread(this.detailData.read_state);
      }
      await this.refresh();
    } catch (error) { this.feedback.dataset.error = 'true'; this.feedback.textContent = `Read state not saved: ${String(error)}`; this.chatNotice.hidden = false; this.chatNotice.textContent = 'Read status could not be saved. Try Mark read in Details.'; }
    finally { this.reading = false; }
  }
  private revealOutbox?:{id:string;key:string};
  private reconcileOutboxDraft(entry:OutboxEntry) {
    if(entry.local){const key=this.draftKey();this.outboxDrafts.set(entry.id,{key,text:entry.text});this.revealOutbox={id:entry.id,key};return;}
    const draft=this.outboxDrafts.get(entry.id);if(!draft||draft.text!==entry.text)return;
    if(this.drafts.get(draft.key)===draft.text)this.drafts.delete(draft.key);
    if(this.draftKey()===draft.key&&this.composer.value===draft.text){this.composer.value='';this.fitComposer();}
    this.uncertain.delete(draft.key);this.outboxDrafts.delete(entry.id);this.updateSend();
  }
  private renderOutbox() {
    const chosen=this.chosen(); if(!chosen||chosen.item.acp||!this.detailData)return;
    const target={host:chosen.h.id,session:chosen.item.session,window:chosen.item.window,pane:chosen.item.pane,instance:this.detailData.instance||'',conversation:this.detailData.selected};
    const nearBottom=historyAtBottom(this.history,document.activeElement===this.composer?2:59);
    const top=this.history.scrollTop;
    const messages=new Map(this.detailData.messages.map(message=>[message.id,message]));
    for(const article of this.history.querySelectorAll<HTMLElement>('.agent-message.user[data-message-id],.automated-turn[data-message-id]')){
      const message=messages.get(article.dataset.messageId||''),body=article.querySelector<HTMLElement>('.agent-user-text');
      const origin=message&&this.outbox.origin(target,message.id);
      if(message&&origin){automatedRow(article,origin,this.outbox.visibleUserText(target,message.id,message.text,this.detailData.provider),message.timestamp?new Date(message.timestamp).toLocaleString():undefined);continue;}
      if(message&&body){const text=this.outbox.visibleUserText(target,message.id,message.text,this.detailData.provider);if(body.textContent!==text)body.textContent=text;}
      if(this.outbox.seen(target,article.dataset.messageId||'')&&!article.querySelector('.outbox-confirmation')){
        const note=node('small','Seen in conversation · sent through CC');note.className='outbox-confirmation';article.append(note);
      }
    }
    const renderedUserIds=new Set([...this.history.querySelectorAll<HTMLElement>('.agent-message.user[data-message-id],.automated-turn[data-message-id]')].map(article=>article.dataset.messageId!));
    const pending=this.outbox.inline(target,renderedUserIds);
    this.outboxMessages.replaceChildren(...pending);
    const empty=this.history.querySelector<HTMLElement>('.agent-history-empty');if(empty)empty.hidden=pending.length>0;
    this.history.append(this.outboxMessages);
    const reveal=this.revealOutbox;this.revealOutbox=undefined;
    if(nearBottom||reveal?.key===this.draftKey()&&pending.some(row=>row.dataset.outboxId===reveal.id))this.history.scrollTop=this.history.scrollHeight;else this.history.scrollTop=top;
  }
  private async send() {
    const chosen = this.chosen(), token = this.detailData?.message_token;
    if (this.sendButton.disabled || !chosen || !token) return;
    const key = this.draftKey(), selected = this.selected, text = this.composer.value;
    if(this.detailData?.provider==='pi'&&text.trimStart().startsWith('!')){this.sendFeedback.textContent='Pi treats leading ! as shell input. Start with FYI: to send it as chat. Your draft was kept.';return;}
    const baselineReply = this.latestReply(), baselineActivity = this.activitySignature();
    this.submitting = true; this.detailRequest++; this.loadingDetail = false; this.updateSend(); this.sendFeedback.textContent = 'Sending…';
    let uncertain = true;
    try {
      const entry=await this.outbox.send({host:chosen.h.id,session:chosen.item.session,window:chosen.item.window,pane:chosen.item.pane,instance:this.detailData?.instance||'',conversation:this.detailData?.selected},token,text);
      uncertain = false; this.recall=undefined; this.drafts.delete(key);
      if(!['queued','cli_submitted'].includes(entry.status))this.pendingReplies.set(key, { at: Date.now(), reply: baselineReply, activity: baselineActivity });
      if (this.selected === selected) { this.composer.value = ''; this.fitComposer(); this.sendFeedback.textContent = ''; }
    } catch (error) {
      if(error instanceof OutboxSendError){
        uncertain=error.uncertain;
        if(error.rejectedId)this.outboxDrafts.delete(error.rejectedId);
      }
      if (uncertain) this.uncertain.add(key);
      if (this.selected === selected) this.sendFeedback.textContent = `${error instanceof Error?error.message:String(error)}${uncertain ? ' Delivery is uncertain. Check history or the terminal before sending again.' : ' Your draft was kept.'}`;
    } finally {
      this.submitting = false; if (this.detailData) { this.detailData.message_token = undefined; if (this.detailData.approval) this.detailData.approval.token = undefined; }
      this.updateSend(); if (!uncertain) void this.loadDetail();
    }
  }
  private async openNotification(host: Host, item: Item) {
    await this.refresh();
    const fresh = this.snapshot?.hosts.find(h => h.id === host.id && h.connection_revision === host.connection_revision);
    const target = fresh?.items.find(i => i.id === item.id && i.attention?.instance === item.attention?.instance);
    if (!target || stateOf(target) === 'disconnected') { this.feedback.textContent = 'The notified agent is no longer available. Refresh the queue.'; return; }
    this.host = ''; this.project = ''; this.statusSelect.value = '';
    if(this.command)document.getElementById('show-queue')!.click();
    if (item.attention?.history_id) this.conversations.set(target.id, item.attention.history_id);
    this.workflows.close();
    this.selected = target.id; this.openedForRead = target.id; this.body.dataset.detail = 'true';
    document.getElementById('show-queue')!.click(); this.render(); void this.loadDetail(true);
    requestAnimationFrame(() => {if(target.acp)this.acpChat.focusHistory();else this.history.focus();});
  }
  private refresh(): Promise<void> {
    if (this.refreshing) return this.refreshing;
    this.refreshing = this.refreshSnapshot().finally(() => { this.refreshing = undefined; });
    return this.refreshing;
  }
  private async refreshSnapshot() {
    if(!this.command&&this.visible)void this.streams.refresh();
    try {
      const response = await fetch('/api/v1/queue', { signal: AbortSignal.timeout(60000) });
      if (!response.ok) throw new Error(`Queue unavailable (${response.status})`);
      this.snapshot = await response.json();
      this.workflows.observe(this.snapshot?.workflow_runs??[]);
      receiveAgentLayout(this.snapshot?.layout);
      for(const h of this.snapshot!.hosts)for(const item of h.items)if(item.card&&item.attention?.instance)this.mergeCard(item,item.attention.instance,item.card);
      document.getElementById('queue-count')!.textContent = String(this.snapshot!.hosts.reduce((n, h) => n + h.items.filter(needsAttention).length, 0));
      await this.notifications.observe(this.snapshot!.hosts.flatMap(h => h.items.filter(item => item.attention && stateOf(item) !== 'disconnected' && !h.error).map(item => {
        const state = item.attention!, scope = JSON.stringify([state.key, state.instance]);
        const tokens: string[] = [];
        if (state.new_approval) tokens.push(JSON.stringify([scope, 'approval', state.revision]));
        if (state.finished) tokens.push(JSON.stringify([scope, 'finished', state.revision]));
        if (state.unread_reply && state.reply_cursor) tokens.push(JSON.stringify([scope, 'reply', state.conversation, state.reply_cursor]));
        return { scope, tokens, title: `${h.name} · ${item.card?.name||item.window_name}`, body: state.new_approval ? (inputSource(item.activity?.source) ? 'Agent needs input' : 'Agent needs approval') : state.finished ? 'Agent finished working' : 'New agent reply', reading: !document.querySelector('dialog[open]') && this.visible && document.hasFocus() && this.openedForRead === item.id && this.selected === item.id && (item.acp?this.acpChat.isReading():this.history.scrollHeight - this.history.scrollTop - this.history.clientHeight < 60),
          open: () => { void this.openNotification(h, item); } };
      })));
      this.render();
    } catch (error) {
      if (this.snapshot) {
        const observed_at = Math.floor(Date.now() / 1000);
        this.snapshot.hosts = this.snapshot.hosts.map(h => ({ ...h, items: h.items.map(item => ({ ...item, status: 'disconnected', activity: { state: 'disconnected', source: 'backend', reason: 'Queue connection unavailable; showing last observed agent', evidence_at: item.last_seen || this.snapshot!.checked_at, observed_at } })) }));
        this.render();
      }
      this.feedback.dataset.error = 'true'; this.feedback.textContent = String(error); document.getElementById('queue-count')!.textContent = '?';
    }
  }
}
