export type Workspace='terminal'|'files'|'queue'|'slack'|'email'|'board'|'jira'|'schedules'|'command'|'memory'|'whiteboard'|'settings';
const workspaces:Workspace[]=['command','terminal','files','queue','slack','email','board','jira','schedules','memory','whiteboard','settings'];
export function readWorkspace():Workspace|undefined {
 const match=/^#\/([a-z]+)\/?$/.exec(location.hash);
 return match&&workspaces.includes(match[1] as Workspace)?match[1] as Workspace:undefined;
}
export function writeWorkspace(workspace:Workspace,replace=false){
 const hash=`#/${workspace}`;
 if(location.hash!==hash){const url=location.pathname+location.search+hash;history[replace?'replaceState':'pushState'](null,'',url);}
}
