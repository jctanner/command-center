"""Bounded local/SSH agent observation and explicit human-directed tmux input.
No installation, daemon, contents in logs, or arbitrary log path from clients.
"""
import hashlib
import contextlib
import shutil
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
import uuid
import time
from datetime import datetime

class Failure(Exception):
    def __init__(self, status, message):
        self.status, self.message = status, message

def fail(status, message):
    raise Failure(status, message)

def tmux(request, *args, input=None, allow_empty=False):
    command = ['tmux', '-u']
    if request.get('socket'):
        command += ['-S', request['socket']]
    env = dict(os.environ)
    env.pop('TMUX', None)
    env.pop('TMUX_PANE', None)
    result = subprocess.run(command + list(args), input=input, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, env=env, timeout=8)
    if result.returncode:
        error=result.stderr.decode('utf-8',errors='replace')
        if allow_empty and result.returncode==1 and ('no server running' in error or 'no sessions' in error or ('No such file or directory' in error and ('connecting to' in error or 'connect to' in error))):return ''
        fail(409, 'Tmux target is unavailable; refresh the agent')
    return result.stdout.decode('utf-8', errors='replace')

def proc(pid):
    base = Path('/proc') / str(pid)
    raw = (base / 'stat').read_text()
    fields = raw[raw.rindex(')') + 2:].split()
    return base, fields[19], int(fields[5])  # starttime and terminal foreground group

def process_info(pid):
    base=Path('/proc')/str(pid)
    fields=(base/'stat').read_text().rsplit(')',1)[1].split()
    return dict(pid=int(pid),base=base,start=fields[19],parent=int(fields[1]),group=int(fields[2]),tty=int(fields[4]),foreground=int(fields[5]))


def process_kind(base):
    command=(base/'comm').read_text().strip().lower()
    with (base/'cmdline').open('rb') as source: argv=source.read(8192).decode(errors='replace').split('\0')
    names=(command,os.path.basename(argv[0]).lower())
    for kind in ('codex','claude','pi','goose'):
        if kind in names or kind=='pi' and 'pi-coding-agent' in names:
            if kind=='goose' and len(argv)>1 and argv[1] in ('acp','mcp','serve','web','configure','info','--help','--version'):return None
            if kind=='goose' and len(argv)>2 and argv[1]=='session'and argv[2]in ('list','remove','export','import','rename'):return None
            if kind=='goose' and len(argv)>1 and argv[1]=='run' and not any(a in argv for a in ('--interactive','-s')):return None
            return kind
    return None


def foreground_agent(pid):
    pane=process_info(pid)
    if pane['foreground']<=0 or not pane['tty']: return None
    leader=process_info(pane['foreground'])
    if leader['tty']!=pane['tty'] or leader['group']!=leader['pid']: return None
    ancestor=leader
    for _ in range(32):
        if ancestor['pid']==pane['pid']: break
        if ancestor['parent']<=1: return None
        ancestor=process_info(ancestor['parent'])
    else: fail(413,'Foreground ancestry exceeds the discovery bound')
    kind=process_kind(leader['base'])
    if kind: candidate=leader
    else:
        import stat
        terminal=os.stat(pane['base']/'fd/0')
        if not stat.S_ISCHR(terminal.st_mode): return None
        pending=[leader];visited=set();candidates=[]
        while pending:
            current=pending.pop(0)
            if current['pid'] in visited: continue
            visited.add(current['pid'])
            if len(visited)>32: fail(413,'Foreground process tree exceeds the discovery bound')
            if current['group']!=leader['pid'] or current['tty']!=pane['tty']: continue
            current_kind=process_kind(current['base'])
            if current_kind:
                stdin=os.stat(current['base']/'fd/0')
                if stat.S_ISCHR(stdin.st_mode) and stdin.st_rdev==terminal.st_rdev: candidates.append((current,current_kind))
                continue  # A CLI's delegated children are not separate pane agents.
            for child in (current['base']/'task'/str(current['pid'])/'children').read_text().split()[:33]:
                try: child_info=process_info(int(child))
                except (OSError,ValueError): continue
                if child_info['parent']==current['pid']: pending.append(child_info)
        if len(candidates)!=1: return None
        candidate,kind=candidates[0]
    fresh_pane=process_info(pid);fresh_leader=process_info(leader['pid']);fresh_agent=process_info(candidate['pid'])
    if (fresh_pane['start']!=pane['start'] or fresh_pane['foreground']!=leader['pid']
        or fresh_leader['start']!=leader['start'] or fresh_agent['start']!=candidate['start']
        or fresh_agent['group']!=leader['pid'] or fresh_agent['tty']!=pane['tty']
        or process_kind(fresh_agent['base'])!=kind): return None
    return pane,leader,candidate,kind


def discover_agents(request):
    rows=tmux(request,'list-panes','-a','-F','#{pane_id}\t#{pane_pid}\t#{pane_dead}').splitlines()
    seen=set();agents=[];limited=False
    for row in rows:
        fields=row.split('\t')
        if len(fields)!=3 or fields[0] in seen or fields[2]!='0': continue
        seen.add(fields[0])
        if len(seen)>256: limited=True;break
        try:
            resolved=foreground_agent(int(fields[1]))
            if resolved: agents.append(dict(pane=fields[0],provider=resolved[3]))
        except Failure: limited=True
        except (OSError,ValueError,IndexError): pass
    return dict(agents=agents,limited=limited)


def observe(request):
    for name, prefix in [('session', '$'), ('window', '@'), ('pane', '%')]:
        if not re.fullmatch(re.escape(prefix) + r'\d+', request.get(name, '')):
            fail(400, 'Invalid agent target')
    session, window, pane = (request[k] for k in ['session', 'window', 'pane'])
    members = tmux(request, 'list-panes', '-s', '-t', session, '-F', '#{window_id}\t#{pane_id}').splitlines()
    if window + '\t' + pane not in members:
        fail(409, 'Agent pane is no longer in this session/window')
    target = f'{session}:{window}.{pane}'
    info = tmux(request, 'display-message', '-p', '-t', target,
                '#{pane_pid}\t#{pane_current_command}\t#{pane_dead}\t#{pane_in_mode}').strip().split('\t')
    if len(info) != 4 or info[2] != '0':
        fail(409, 'Agent pane has exited')
    command = info[1].lower()
    kind = 'codex' if 'codex' in command else 'claude' if 'claude' in command else 'pi' if command in ('pi', 'pi-coding-agent') else None
    captured = tmux(request, 'capture-pane', '-p', '-t', target, '-S', '-40')
    text = captured[-48000:]
    identity, agent_base, args, env = None, None, [], {}
    runtime_seconds=None
    try:
        resolved=foreground_agent(int(info[0]))
        if not resolved: fail(409,'No unique supported agent owns this foreground terminal')
        pane_process,leader,agent_process,kind=resolved
        start=pane_process['start'];foreground=leader['pid'];agent_start=agent_process['start'];agent_base=agent_process['base']
        argv=(agent_base/'cmdline').read_bytes().decode(errors='replace').split('\0')
        args = argv
        # Read only allowlisted provider/environment identity metadata. Never return environments.
        for value in (agent_base / 'environ').read_bytes().decode(errors='replace').split('\0'):
            key, _, val = value.partition('=')
            if key in ('GOOSE_PATH_ROOT','XDG_DATA_HOME','VIRTUAL_ENV','CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'CC_LAUNCH_ID', 'CC_CARD_TARGET', 'PI_CODING_AGENT_DIR', 'PI_CODING_AGENT_SESSION_DIR', 'CC_RESTART_ID','CC_MODE_SWITCH_ID'):
                env[key] = val
        boot = Path('/proc/sys/kernel/random/boot_id').read_text().strip()
        basis=f'{boot}:{info[0]}:{start}:{foreground}:{agent_start}:{kind}'
        if agent_process['pid']!=foreground: basis+=f":wrapped:{agent_process['pid']}:{leader['start']}"
        identity = hashlib.sha256(basis.encode()).hexdigest()
        cwd = os.path.realpath(agent_base / 'cwd')
        runtime_seconds=process_runtime_seconds(agent_start)
    except (OSError, ValueError, IndexError):
        if not kind: fail(409,'No process-backed agent association is available')
        cwd = tmux(request, 'display-message', '-p', '-t', target, '#{pane_current_path}').rstrip('\n')
    cursor=None
    # Extra tmux reads only when a Codex placeholder could disambiguate a menu.
    check_hint=kind=='codex' and '› Ask Codex to do anything' in text and pi_dialog(dict(visible=text))
    if identity and (kind in ('goose','claude') or check_hint):
        try:cursor=[int(v)for v in tmux(request,'display-message','-p','-t',target,'#{cursor_x}\t#{cursor_y}').strip().split('\t')]
        except (ValueError,Failure):pass
    styled=None
    if check_hint or (kind=='claude' and '❯' in text and ('Try "' in text or 'How is Claude doing this session?' in text)):
        styled=tmux(request,'capture-pane','-ep','-t',target,'-S','0')
    return dict(runtime_seconds=runtime_seconds,cursor=cursor,styled=styled,target=target, socket=request.get("socket"), kind=kind, identity=identity, base=agent_base, args=args,
                env=env, cwd=cwd, context=text, visible=tmux(request, 'capture-pane', '-p', '-t', target, '-S', '0'), in_mode=info[3] != '0',
                screen=hashlib.sha256(captured.encode()).hexdigest())

def process_runtime_seconds(start):
    """Elapsed monotonic process time; caller verifies process/boot identity."""
    try:
        ticks=os.sysconf('SC_CLK_TCK')
        with open('/proc/uptime') as f: uptime=float(f.read().split()[0])
        elapsed=uptime-int(start)/ticks
        return int(elapsed) if ticks>0 and 0<=elapsed<=uptime else None
    except (OSError,ValueError,IndexError,OverflowError,ZeroDivisionError): return None

def codex_folder_screen(observation):
    """A startup hint can block chat, never grant permission to answer."""
    if (observation.get('kind')!='codex' or not observation.get('identity')
            or not observation.get('env',{}).get('CC_LAUNCH_ID')):return False
    visible=observation.get('visible','').strip()
    return (visible.startswith('Folder access\n') and 'Trust this folder?' in visible
            and 'Trust and continue' in visible)


def folder_trust(observation):
    """Only recognized live native folder disclosures, tied to a CC launch."""
    if observation.get('kind') not in ('claude','codex','pi') or not observation.get('identity') or observation.get('in_mode'):
        return None
    visible=observation.get('visible','').rstrip()
    if not visible or len(visible)>24000: return None
    lines=visible.splitlines();plain=' '.join(visible.split());kind=observation['kind']
    if kind=='pi':
        # Require the entire native picker, including the wider parent scope.
        # Never infer a permission from the heading or the absence of a log.
        cwd=observation.get('cwd')
        if not isinstance(cwd,str):return None
        menu=[line.strip() for line in lines if line.strip() and not re.fullmatch('─+',line.strip())]
        if len(menu)<9 or menu[:2]!=['Trust project folder?',cwd]:return None
        if ' '.join(menu[2:-6])!='This allows pi to load .pi settings and resources, install missing project packages, and execute project extensions.':return None
        if ' '.join(menu[-1].split())!='↑↓ navigate enter select escape/ctrl+c cancel':return None
        labels=['Trust','Trust parent folder ('+os.path.dirname(cwd)+')','Trust (this session only)','Do not trust','Do not trust (this session only)']
        options=menu[-6:-1]
        if [v.removeprefix('→ ') for v in options]!=labels or sum(v.startswith('→ ') for v in options)!=1:return None
        rows=[(i,v.startswith('→ '),i+1,label) for i,(v,label) in enumerate(zip(options,labels))]
        profile='pi-folder-v1';trust_choice=3;yes=labels[2]
    else:
        if kind=='claude':
            heading=any(line.strip()=='Accessing workspace:' or line.strip()=='Do you trust the files in this folder?' for line in lines)
            question='Quick safety check:' in plain or 'Do you trust the files in this folder?' in plain
            yes='Yes, I trust this folder';negative=('No, exit','No, exit Claude Code','No, continue without these permissions')
            footer=re.compile(r'(?i)^(?:enter to confirm(?:.*(?:esc|escape) to cancel)?|(?:esc|escape) to cancel.*enter to confirm)[. ]*$')
        else:
            heading=any(line.strip()=='Folder access' or line.strip().startswith('You are in ') for line in lines)
            question='Trust this folder?' in plain or 'Do you trust the contents of this directory?' in plain
            yes='Trust and continue' if 'Trust this folder?' in plain else 'Yes, continue'
            negative=('Quit','Back to Agent Command Center') if yes=='Trust and continue' else ('No, quit',)
            footer=re.compile(r'(?i)^(?:press enter to continue|enter continue [·•] esc (?:quit|back)|enter to confirm.*esc to cancel)[. ]*$')
        if not heading or not question: return None
        rows=[]
        for index,line in enumerate(lines):
            match=re.fullmatch(r'\s*([›❯>])?\s*([12])[.)]\s+(.+?)\s*',line)
            if match: rows.append((index,match.group(1),match.group(2),match.group(3)))
        trust_choice=1
        profile='claude-folder-v1' if kind=='claude' else 'codex-folder-v2' if yes=='Trust and continue' else 'codex-folder-v1'
        if kind=='claude' and not rows:
            # Claude 2.1.325: unnumbered picker with refusal first.
            for index,line in enumerate(lines):
                match=re.fullmatch(r'\s*([›❯>])?\s*(No, exit|Yes, I trust this folder)\s*',line)
                if match:rows.append((index,match.group(1),str(len(rows)+1),match.group(2)))
            trust_choice=2;profile='claude-folder-v2'
        if kind=='codex' and len(rows)==2 and rows[1][3]=='Back to Agent Command Center':profile='codex-folder-v3'
        ordered=[r[3] for r in rows]
        valid_order=ordered==['No, exit',yes] if trust_choice==2 else len(rows)==2 and rows[0][3]==yes and rows[1][3] in negative
        if len(rows)!=2 or [r[2] for r in rows]!=['1','2'] or not valid_order or sum(bool(r[1]) for r in rows)!=1:
            return None
        after=[line.strip() for line in lines[rows[-1][0]+1:] if line.strip()]
        if len(after)!=1 or not footer.fullmatch(after[0]): return None
    cwd=observation.get('cwd','');launch=observation.get('env',{}).get('CC_LAUNCH_ID','')
    if not isinstance(cwd,str) or not os.path.isabs(cwd) or any(ord(c)<32 for c in cwd): return None
    # Wrapped paths are deliberately unsupported: do not accept truncated scope.
    if kind!='pi' and not any(line.strip() in (cwd,'You are in '+cwd) for line in lines[:rows[0][0]]): return None
    if not re.fullmatch(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}',launch): return None
    try:
        raw=tmux(observation,'show-options','-w','-v','-t',observation['target'],'@cc_launch').strip()
        marker=json.loads(raw)
        if not isinstance(marker,dict):return None
        session,rest=observation['target'].split(':',1);window,pane=rest.split('.',1)
        if any(marker.get(k)!=v for k,v in dict(launch_id=launch,project=cwd,provider=kind,session=session,window=window,pane=pane).items()): return None
        path,directory=project_directory(cwd)
        if path!=cwd:return None
    except (Failure,OSError,ValueError,KeyError):return None
    # A wider trust target must be shown and validated, never hidden in a click.
    root=cwd
    for index,line in enumerate([] if kind=='pi' else lines[:rows[0][0]]):
        text=line.strip()
        if 'repository root:' in text or 'part of the repository at ' in text:
            value=text.split('part of the repository at ',1)[1].strip() if 'part of the repository at ' in text else next((v.strip() for v in lines[index+1:rows[0][0]] if v.strip()),'')
            if not os.path.isabs(value) or os.path.realpath(value)!=value or os.path.commonpath([cwd,value])!=value:return None
            root=value
    if any(c.get('linked') for c in conversations(observation)):return None
    normalized='\n'.join(re.sub(r'^\s*[›❯>→]\s*','',line).strip() for line in lines)
    _,root_identity=project_directory(root)
    basis=dict(trust_root_identity=root_identity,profile=profile,trust_choice=trust_choice,disclosure=hashlib.sha256(normalized.encode()).hexdigest(),launch_id=launch,folder=cwd,trust_root=root,directory_identity=directory,provider=kind,labels=[yes,labels[4]] if kind=="pi" else [yes,rows[0 if trust_choice==2 else 1][3]])
    identifier=hashlib.sha256(json.dumps(basis,sort_keys=True).encode()).hexdigest()
    return dict(id=identifier,**basis,selected=next(int(r[2]) for r in rows if r[1]),context=visible,
                title='Needs folder trust: '+cwd+(' (repository scope: '+root+')' if root!=cwd else ''),screen=hashlib.sha256(visible.encode()).hexdigest())


def answer_folder_trust(request, observation):
    def valid(obs):
        prompt=folder_trust(obs)
        return prompt if prompt and obs.get('identity')==request.get('identity') and prompt['id']==request.get('trust_id') and prompt['launch_id']==request.get('launch_id') else None
    prompt=valid(observation)
    if not prompt or prompt['screen']!=request.get('screen'):
        return dict(submitted=False,not_sent=True)
    fresh=observe(request);current=valid(fresh)
    if not current or current['screen']!=prompt['screen']:return dict(submitted=False,not_sent=True)
    if request.get('choice')=='decline':return dict(submitted=False,not_sent=True,declined=True)
    if request.get('choice')!='trust':fail(400,'Choose trust or decline')
    # Recheck each individual move. Never confirm pi's permanent or parent choice.
    desired=current['trust_choice']
    for _step in range(abs(current['selected']-desired)):
        previous=current['selected']
        expected=previous+(1 if previous<desired else -1)
        tmux(request,'send-keys','-t',fresh['target'],'Down' if expected>previous else 'Up')
        for _ in range(10):
            fresh=observe(request);current=valid(fresh)
            if not current or current['selected']!=previous:break
            time.sleep(.025)
        if not current or current['selected']!=expected:fail(502,'Trust selection changed; check terminal, no automatic retry')
    if current['selected']!=desired:fail(502,'Trust selection is uncertain; check terminal')
    tmux(request,'send-keys','-t',fresh['target'],'Enter')
    return dict(submitted=True)


def claude_survey(observation):
    """Optional survey directly above Claude's live, empty input. Never rate."""
    if observation.get('kind') != 'claude' or not observation.get('identity') or observation.get('in_mode'):
        return None
    visible = observation.get('visible', '').rstrip()
    if len(visible) > 48000 or 'How is Claude doing this session?' not in visible:
        return None
    lines = visible.splitlines()
    rules = [i for i, line in enumerate(lines) if re.fullmatch(r'─{10,}', line.strip())]
    if len(rules) < 2:
        return None
    top, bottom = rules[-2:]
    if bottom != top + 2 or observation.get('cursor') != [2, top + 1]:
        return None
    footer = [line.strip() for line in lines[bottom+1:] if line.strip()]
    if len(footer) != 1 or not footer[0].startswith(('⏵⏵ ', '? for shortcuts', 'shift+tab to cycle')):
        return None
    before = [line.strip() for line in lines[:top] if line.strip()]
    if before and re.fullmatch(r'✔ Update installed · /restart to apply', before[-1]):
        before.pop()
    if (len(before) < 2 or before[-2] != '● How is Claude doing this session? (optional)'
            or ' '.join(before[-1].split()) != '1: Bad 2: Fine 3: Good 0: Dismiss'):
        return None
    editor = lines[top+1].strip()
    if editor != '❯':
        # A predicted next prompt looks identical to a draft in plain captures.
        styled = (observation.get('styled') or '').splitlines()
        if len(styled) <= top+1 or not re.fullmatch(r'❯[ \xa0].+', editor):
            return None
        if not re.fullmatch(r'(?:\x1b\[[0-9;]*m)*❯[ \xa0]\x1b\[2m' + re.escape(editor[2:]) +
                            r'\x1b\[0m\s*', styled[top+1]):
            return None
    return dict(id='survey:'+hashlib.sha256(visible.encode()).hexdigest(),
                title='Claude session feedback', choices=[dict(id='dismiss', label='Dismiss', key='0')])

def approval_menu(observation):
    """Recognize live provider approval menus, never scrollback or arbitrary questions.
    Only single advertised shortcuts (Codex) or numbered Claude choices are sent.
    There is deliberately no trailing Enter or navigation sequence.
    """
    if not observation.get('identity') or observation.get('in_mode'):
        return None
    visible = observation.get('visible', '').rstrip()
    if len(visible) > 48000:
        return None
    lines = visible.splitlines()
    footer = next((i for i in range(len(lines)-1, -1, -1)
                   if re.search(r'(?i)esc(?:ape)? to (?:cancel|decline|interrupt)|enter to confirm', lines[i])), None)
    if footer is None or any(line.strip() for line in lines[footer+1:]):
        return None
    rows = []
    for i, line in enumerate(lines[:footer]):
        match = re.fullmatch(r'\s*([›❯>])?\s*([1-9])[.)]\s+(.+?)\s*', line)
        if match:
            rows.append([i, match.group(1), match.group(2), match.group(3)])
    if not 2 <= len(rows) <= 6 or [r[2] for r in rows] != [str(i+1) for i in range(len(rows))]:
        return None
    if sum(bool(r[1]) for r in rows) != 1:
        return None
    # Require an approval-specific question, not an ask-user selection menu.
    prefix = '\n'.join(lines[:rows[0][0]])
    questions = re.findall(r'(?im)^.*(?:would you like|do you want|allow|approve|permission)[^\n]*\?.*$', prefix)
    if not questions or not re.search(r'(?i)run|command|change|edit|write|read|access|permission|proceed|allow|apply|execute', questions[-1]):
        return None
    choices = []
    for index, (line_index, _, number, label) in enumerate(rows):
        end = rows[index+1][0] if index+1 < len(rows) else footer
        continuation = [line.strip() for line in lines[line_index+1:end] if line.strip()]
        label = ' '.join([label, *continuation])
        if not re.match(r'(?i)^(yes|no|allow|deny|approve|reject|cancel)\b', label):
            return None
        shortcut = re.search(r'\(([a-z]|esc)\)$', label)
        if observation['kind'] == 'codex':
            if not shortcut:
                return None  # customized/unsupported bindings must not be guessed
            key = shortcut.group(1)
        elif observation['kind'] == 'claude':
            key = number
        else:
            return None
        choices.append(dict(id=number, label=label, key=key))
    if not any(re.match(r'(?i)^(no|deny|reject|cancel)\b', c['label']) for c in choices):
        return None
    return dict(id=hashlib.sha256(visible.encode()).hexdigest(), title=questions[-1].strip(),
                context=visible, choices=choices)

def input_question(observation):
    """Claude AskUserQuestion observation; capabilities are issued separately.

    Require its live footer, checked-question heading and actual numbered menu.
    This must not broaden approval_menu's allow/deny grammar or key mapping.
    """
    if observation.get('kind') != 'claude' or not observation.get('identity') or observation.get('in_mode'):
        return None
    visible = observation.get('visible', '').rstrip()
    if not visible or len(visible) > 48000:
        return None
    lines = visible.splitlines()
    if not re.fullmatch(r'\s*Enter to select\s*·\s*↑/↓ to navigate(?:\s*·\s*ctrl\+g to edit in [^\n]{1,100})?\s*·\s*Esc to cancel\s*', lines[-1]):
        return None
    headings = [i for i,line in enumerate(lines) if re.match(r'^\s*[☐☑]\s+\S', line)]
    if not headings:
        return None
    start = headings[-1]
    rows = []
    for i,line in enumerate(lines[start+1:-1], start+1):
        match = re.fullmatch(r'\s*([›❯>])?\s*([1-9])[.)]\s+(.+?)\s*', line)
        if match:
            rows.append((i, match.group(1), match.group(2), match.group(3)))
    if (not 2 <= len(rows) <= 9 or sum(bool(r[1]) for r in rows) != 1
            or [r[2] for r in rows] != [str(i+1) for i in range(len(rows))]
            or not any(re.fullmatch(r'Type something\.?', r[3]) for r in rows)):
        return None
    question = ' '.join(line.strip().lstrip('│┃').strip() for line in lines[start+1:rows[0][0]] if line.strip())
    if not question or '?' not in question or len(question) > 4000:
        return None
    context = '\n'.join(lines[start:])
    if len(context) > 12000:
        return None
    options=[]
    for index,(line,marker,number,label) in enumerate(rows):
        end=rows[index+1][0] if index+1<len(rows) else len(lines)-1
        description=[]
        for continuation in lines[line+1:end]:
            if re.fullmatch(r'\s*[─━═]{10,}\s*',continuation): break
            if continuation.strip():description.append(continuation.strip())
        options.append(dict(id=number,label=label,description=' '.join(description)))
    other=[r for r in options if re.fullmatch(r'Type something\.?',r['label'])]
    selected=next(r[2] for r in rows if r[1])
    choices=[r for r in options if r['label'] not in ('Type something.','Type something','Chat about this')]
    supported=(len(headings)==1 and len(other)==1 and other[0]['label']=='Type something.'
               and len(re.findall(r'[☐☑]',lines[start]))==1 and 'Submit' not in lines[start]
               and 1<=len(choices)<=6 and selected in [c['id'] for c in choices]+[other[0]['id']])
    # Cursor navigation must not produce a fresh claim after uncertain input.
    semantic=json.dumps(dict(title=question,header=lines[start].strip(),options=options),sort_keys=True,ensure_ascii=False)
    return dict(id=hashlib.sha256(semantic.encode()).hexdigest(),title=question,context=context,
                choices=choices,text_available=supported, supported=supported,
                selected=selected,other=other[0]['id'] if len(other)==1 else None)

def question_waiting_id(observation, chosen):
    """Owned native waiting transition; independent of deferred transcript IO."""
    try:
        home=provider_home(observation);base=observation['base']
        roots=process_sessions(observation,home,follow_continuations=False)
        current=process_sessions(observation,home)
        if len(current)!=1 or chosen.get('session') not in current:return None
        with (home/'sessions'/f'{base.name}.json').open('rb') as source:
            raw=source.read(65537)
        if len(raw)>65536:return None
        record=json.loads(raw)
        if (record.get('status')!='waiting' or record.get('sessionId') not in roots
                or record.get('pid')!=int(base.name) or str(record.get('procStart'))!=proc(int(base.name))[1]):return None
        stamp=event_time(record.get('statusUpdatedAt'));updated=event_time(record.get('updatedAt'));started=event_time(record.get('startedAt'));now=int(time.time())
        if (stamp is None or stamp<0 or stamp>now+30 or (started is not None and stamp<started)
                or updated is None or updated<stamp or updated>now+30):return None
        return hashlib.sha256(json.dumps(['native-waiting',record['sessionId'],record['statusUpdatedAt']],separators=(',',':')).encode()).hexdigest()
    except (OSError,ValueError,KeyError,TypeError,IndexError):return None

def question_request_id(observation, menu, candidates=None):
    """Require a verified native waiting transition or pending question call.

    Native request identity distinguishes repeated identical questions. Plain
    terminal-looking output alone never becomes an answer capability.
    """
    if not menu or not menu.get('supported') or observation.get('base') is None:
        return None
    candidates=conversations(observation) if candidates is None else candidates
    linked=[c for c in candidates if c.get('linked')]
    if len(linked)!=1:
        return None
    chosen=linked[0]
    waiting=question_waiting_id(observation,chosen)
    if waiting:return waiting
    try:
        page=history(chosen['path'],'claude')
        entries=[e for e in page.get('activities',[]) if e.get('kind')=='tool' and e.get('title')=='AskUserQuestion' and e.get('status')=='pending']
        if len(entries)!=1:return None
        entry=entries[0]
        with open(chosen['path'],'rb') as source:
            source.seek(entry['position']);raw=source.readline(65537)
        if len(raw)>65536 or not raw.endswith(b'\n'):return None
        record=json.loads(raw)
        if record.get('isMeta') or record.get('isSidechain') or record.get('sessionId')!=chosen.get('session') or record.get('type')!='assistant':return None
        message=record.get('message',{})
        if message.get('role')!='assistant':return None
        block=message['content'][entry['order']]
        questions=block.get('input',{}).get('questions',[])
        if block.get('type')!='tool_use' or block.get('name')!='AskUserQuestion' or not isinstance(block.get('id'),str) or not 1<=len(block['id'])<=256 or len(questions)!=1:return None
        asked=questions[0]
        if ' '.join(str(asked.get('question','')).split())!=' '.join(menu['title'].split()):return None
        if asked.get('multiSelect') or [option.get('label') for option in asked.get('options',[])]!=[option['label'] for option in menu['choices']]:return None
        return hashlib.sha256((chosen['id']+'/'+block['id']).encode()).hexdigest()
    except (OSError,ValueError,KeyError,TypeError,IndexError):return None

def active_message_state(observation):
    state=provider_activity(observation)
    return state if state.get('state') in ('ready','working') and state.get('source') in ('pi_bridge','claude_registry','claude_events','codex_events') else None

def message_input_guard(observation, state=None):
    state=active_message_state(observation) if state is None else state
    if not state: return None
    if observation['kind']!='pi' or state['state']!='working': return observation['screen']
    # Pi's empty native editor has a changing Working spinner in its top border.
    # Bind the empty editor, width and cwd footer, not tool output/spinner/usage.
    # A nonempty editor or unfamiliar layout is not safe for automatic busy input.
    lines=observation.get('visible','').splitlines()
    borders=[i for i in range(max(0,len(lines)-12),len(lines)) if sum(c in '─━═' for c in lines[i])>=10]
    if len(borders)<2: return None
    top,bottom=borders[-2:]
    footer=[line.strip() for line in lines[bottom+1:] if line.strip()]
    if (not re.fullmatch(r'\s*[─━═]{10,}\s*',lines[bottom]) or top+1>=bottom
            or any(line.strip() for line in lines[top+1:bottom])
            or not 1<=len(footer)<=3 or not footer[0].startswith(('~/','/'))): return None
    return 'pi-editor:'+hashlib.sha256(json.dumps([observation['cwd'],lines[bottom],footer[0]]).encode()).hexdigest()

def wake_editor_empty(observation):
    # Never append an unattended wake to a human draft.
    kind=observation['kind']
    lines=observation.get('visible','').rstrip().splitlines()[-14:]
    if any(re.search(r"(?i)(?:you.ve hit your .*limit|rate limit reached|usage limit reached|out of usage)",line) for line in lines):
        return False
    if kind=='pi':
        return bool(message_input_guard(observation,dict(state='working')))
    if kind=='claude':
        rules=[i for i,line in enumerate(lines) if re.fullmatch(r'[─━]{10,}',line.strip())]
        return len(rules)>=2 and [line.strip() for line in lines[rules[-2]+1:rules[-1]] if line.strip()]==['❯']
    if kind=='codex':
        tail=[line.strip() for line in lines if line.strip()]
        return len(tail)>=2 and tail[-2]=='›' and 'context' in tail[-1].lower()
    return False

def verify_active_message(request, observation):
    state=active_message_state(observation)
    if request.get('wake') and (not state or state['state']!='ready' or not wake_editor_empty(observation)):
        fail(409,'Coordinator is not verified Ready with an empty editor')
    if observation['kind']=='goose' and goose_input_available(observation):
        linked=[c for c in conversations(observation)if c.get('linked')]
        if len(linked)!=1 or request.get('conversation')!=linked[0]['id']:fail(409,'Goose conversation changed; no input was sent')
        return dict(state='input',source='goose_input')
    pending=request.get('pending_native_session') or request.get('pending_codex_session')
    if pending and not request.get('conversation'):
        if native_pending_session(observation)!=pending or not native_first_input_available(observation):
            fail(409,'Original empty session changed before paste')
        return dict(state='starting',source=observation['kind']+'_pending')
    if not state: fail(409,'Agent is no longer verified Ready or Working; no message was pasted')
    linked=[c for c in conversations(observation) if c.get('linked')]
    expected=request.get('conversation')
    if expected is not None:
        if len(linked)!=1 or linked[0]['id']!=expected: fail(409,'Conversation changed; no message was pasted')
    elif not request.get('pending_pi_session') or pi_pending_session(observation)!=request['pending_pi_session']:
        fail(409,'No original conversation identity; no message was pasted')
    return state

def head_records(path):
    try:
        with open(path, 'rb') as f:
            data = f.read(256 * 1024)
        for line in data.splitlines():
            try:
                value = json.loads(line)
                if isinstance(value, dict):
                    yield value
            except (ValueError, UnicodeError):
                continue
    except OSError:
        return

def metadata(path, kind):
    for record in head_records(path):
        if kind == 'pi' and record.get('type') == 'session':
            version = record.get('version', 1)
            if isinstance(version, int) and not isinstance(version, bool) and 1 <= version <= 3:
                return record.get('cwd'), record.get('id'), record.get('timestamp', '')
            return None, None, ''
        if kind == 'codex' and record.get('type') == 'session_meta':
            payload = record.get('payload', {})
            if not isinstance(payload, dict): return None, None, ''
            source = payload.get('source')
            # Owned writer locks also include Codex's guardian/subagent threads.
            # Explicit provider provenance excludes these sidechains; never pick
            # one by recency, cwd, or a child's inherited session_id.
            if (isinstance(source, dict) and 'subagent' in source
                    or source == 'subagent'
                    or payload.get('thread_source') in ('guardian_review', 'subagent')):
                return None, None, ''
            return payload.get('cwd'), payload.get('id'), payload.get('timestamp', record.get('timestamp', ''))
        if kind == 'claude' and record.get('cwd') and record.get('sessionId') and not record.get('isSidechain'):
            return record['cwd'], record['sessionId'], record.get('timestamp', '')
    if kind=='claude':
        # Continued sessions can begin with a huge api-request record. Their
        # first message metadata may be outside the bounded header read.
        try:
            for record in bounded_events(path) or []:
                if (record.get('cwd') and record.get('sessionId')==Path(path).stem
                        and not record.get('isSidechain')):
                    return record['cwd'],record['sessionId'],record.get('timestamp','')
        except OSError: pass
    return None, None, ''

def codex_registered_session(observation, home):
    """Explicit registration by a tool of this live CLI; never infer from cwd."""
    import stat
    base = observation.get('base')
    if base is None: return None
    try:
        pid = int(base.name)
        _, start, _ = proc(pid)
        path = home / 'command-center-sessions' / f'{pid}.json'
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, 'rb') as source:
            info = os.fstat(source.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid() or info.st_mode & 0o077 or info.st_size > 4096: return None
            record = json.loads(source.read(4097))
        if not isinstance(record, dict): return None
        session = record.get('session_id')
        if (record.get('schema') != 1 or record.get('pid') != pid or record.get('proc_start') != start
                or record.get('boot_id') != Path('/proc/sys/kernel/random/boot_id').read_text().strip()
                or record.get('tmux_pane') != observation.get('target', '').rsplit('.', 1)[-1]
                or not isinstance(record.get('cwd'), str)
                or os.path.realpath(record['cwd']) != os.path.realpath(observation.get('cwd', ''))
                or not isinstance(session, str) or not re.fullmatch(r'[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}', session)
                or proc(pid)[1] != start): return None
        return session
    except (OSError, ValueError, TypeError, IndexError): return None

def claude_project(home, cwd):
    return home / 'projects' / re.sub(r'[^a-zA-Z0-9]', '-', cwd)


def bounded_events(path, limit=512*1024):
    with open(path,'rb') as source:
        size=os.fstat(source.fileno()).st_size;source.seek(max(0,size-limit))
        if size>limit: source.readline(limit)
        data=source.read(limit)
    if data and not data.endswith(b'\n'): return None
    records=[]
    for line in data.splitlines():
        try:
            record=json.loads(line)
            if isinstance(record,dict): records.append(record)
        except (ValueError,UnicodeError): pass
    return records


def claude_session_path(home, cwd, session):
    # UUID is supplied only by process evidence, never by a project-history guess.
    if not isinstance(session,str) or not re.fullmatch(r'[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}',session): return None
    root=(home/'projects').resolve()
    if not root.is_relative_to(home.resolve()): return None
    def verified(path):
        try:
            if path.is_symlink(): return None
            resolved=path.resolve(strict=True)
            if resolved.parent.parent!=root or not resolved.is_file(): return None
            log_cwd,log_session,_=metadata(resolved,'claude')
            return resolved if log_session==session and isinstance(log_cwd,str) and os.path.isabs(log_cwd) else None
        except OSError: return None
    direct=claude_project(home,cwd)/(session+'.jsonl')
    if direct.exists() or direct.is_symlink(): return verified(direct)
    matches=set()
    try:
        for index,directory in enumerate(root.iterdir()):
            if index>=2000: return None
            path=directory/(session+'.jsonl')
            if path.is_file():
                candidate=verified(path)
                if candidate: matches.add(candidate)
                if len(matches)>1: return None
    except OSError: return None
    return next(iter(matches),None)


def claude_current_session(home, cwd, session):
    """Follow only explicit provider continuation edges from a verified PID registry."""
    initial=claude_session_path(home,cwd,session)
    if initial is None:
        direct=claude_project(home,cwd)/(session+'.jsonl')
        return None if direct.exists() or direct.is_symlink() else session
    directory=initial.parent;visited=set()
    for hop in range(9):
        if session in visited: return None
        visited.add(session);path=directory/(session+'.jsonl')
        if not path.exists(): return session if hop==0 else None
        if path.resolve().parent!=directory: return None
        try: records=bounded_events(path)
        except OSError: return None
        if records is None: return None
        edges=[]
        for record in records:
            if record.get('type')!='continued-in' or record.get('isSidechain') or record.get('sessionId')!=session: continue
            target=record.get('continuedInSessionId');stamp=event_time(record.get('timestamp'))
            if (not isinstance(target,str) or not re.fullmatch(r'[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}',target)
                    or stamp is None or stamp<0 or stamp>int(time.time())+30): return None
            edges.append(target)
        if not edges: return session
        if len(set(edges))!=1: return None
        child=directory/(edges[0]+'.jsonl')
        if not child.exists() or child.resolve().parent!=directory: return None
        child_cwd,child_session,_=metadata(child,'claude')
        if child_session!=edges[0] or not isinstance(child_cwd,str) or not os.path.isabs(child_cwd): return None
        session=edges[0]
    return None


def claude_tmux_matches(recorded, target, socket=None):
    if not isinstance(recorded,str) or not isinstance(target,str):return False
    if recorded in (target, target.lstrip('$')):return True
    # CC viewers link the original window: the physical window/pane IDs remain
    # unchanged even after a temporary viewer session is removed/recreated.
    # This is used only alongside the verified foreground PID/start/domain/cwd.
    original=re.fullmatch(r'\$[0-9]+:(@[0-9]+\.%[0-9]+)',target)
    viewer=re.fullmatch(r'cc-view-[0-9a-f]{32}:(@[0-9]+\.%[0-9]+)',recorded)
    if original and viewer and original[1]==viewer[1]: return True
    # Native Claude can persist its session's literal name instead of $ID.
    # Resolve exact current membership on this socket; a matching suffix alone
    # must never link a different session, a renamed alias or another server.
    named=re.fullmatch(r'([^:\x00-\x1f\x7f]{1,240}):(@[0-9]+\.%[0-9]+)',recorded)
    if not original or not named or named[2]!=original[1]: return False
    try:
        members=tmux({'socket':socket},'list-panes','-s','-t','='+named[1]+':','-F','#{session_id}:#{window_id}.#{pane_id}')
        return len(members)<=262144 and target in members.splitlines()[:2048]
    except (Failure,OSError,subprocess.SubprocessError): return False

def codex_writers(base,home):
    pid=int(base.name)
    sessions=set()
    try:
        for fd in list((base / 'fd').iterdir())[:256]:
            try:
                path = Path(os.readlink(fd))
                if path.parent.resolve() != (home / 'thread-writer-locks').resolve():
                    continue
                session = path.stem
                if not re.fullmatch(r'[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}', session):
                    continue
                # Opening a lock file isn't enough: require a write lock
                # owned by this process in the kernel's fdinfo record.
                locks = (base / 'fdinfo' / fd.name).read_text().splitlines()
                if any(re.search(r'\bWRITE\s+' + str(pid) + r'\s', line) for line in locks if line.startswith('lock:')):
                    sessions.add(session)
            except OSError:
                pass
    except OSError:
        pass
    return sessions

def managed_codex_writers(base, home):
    """A managed daemon can serve other TUIs. Require the sole connected peer."""
    try:
        with (home/'app-server-daemon/daemon.pid').open('rb') as source:
            pid=json.loads(source.read(4097))['pid']
        if type(pid)!=int or pid<=0:return set()
        server,start,_=proc(pid)
        if (server.stat().st_uid!=os.geteuid() or
                (server/'stat').read_text().rsplit(')',1)[1].split()[1]!=base.name or
                (server/'comm').read_text().strip()!='codex'):return set()
        args=(server/'cmdline').read_bytes().split(b'\0')
        if args[1:2]!=[b'app-server'] or b'--managed-daemon' not in args:return set()
        path=str((home/'app-server-control/app-server-control.sock').resolve(strict=True))
        if not re.fullmatch(r'/tmp/codex-daemon-'+str(os.geteuid())+r'/[a-f0-9]{64}',path):return set()
        rows=subprocess.check_output(['ss','-xHn','state','established','src','unix:'+path],
                                     stderr=subprocess.DEVNULL,timeout=.5,text=True).splitlines()
        if len(rows)!=1:return set()
        fields=rows[0].split()
        if len(fields)!=7 or fields[0]!='u_str' or fields[3]!=path:return set()
        def owns(process,inode):
            for fd in list((process/'fd').iterdir())[:256]:
                try:
                    if os.readlink(fd)==f'socket:[{inode}]':return True
                except OSError:pass
            return False
        if not owns(base,fields[6]) or not owns(server,fields[4]):return set()
        writers=codex_writers(server,home)
        if len(writers)==1 and proc(pid)[1]==start:return writers
    except (OSError,ValueError,KeyError,IndexError,TypeError,subprocess.SubprocessError):
        pass
    return set()

def process_sessions(observation, home, follow_continuations=True):
    """Provider state must match live PID/start identity, never cwd alone."""
    base = observation.get('base')
    if base is None:
        return set()
    try:
        pid = int(base.name)
        _, start, _ = proc(pid)
    except (OSError, ValueError, IndexError):
        return set()
    sessions = set()
    if observation['kind'] == 'codex':
        registered = codex_registered_session(observation, home)
        # The runtime-provided session supersedes incidental startup/other-thread writers.
        if registered: return {registered}
    if observation['kind'] == 'claude':
        try:
            path = home / 'sessions' / f'{pid}.json'
            with path.open('rb') as source:
                record = json.loads(source.read(65537))
            if not isinstance(record, dict):
                return set()
            # PID reuse, namespace collisions, stale session files and another
            # tmux target must not make an old transcript appear current.
            domain = record.get('pidDomain', '')
            if domain:
                machine_id = Path('/etc/machine-id').read_text().strip()
                expected = f'linux:{machine_id}:{os.readlink(base / "ns/pid")}'
                if domain != expected:
                    return set()
            session = record.get('sessionId', '')
            if (record.get('pid') == pid and str(record.get('procStart')) == start
                    and claude_tmux_matches(record.get('tmux'), observation['target'], observation.get('socket'))
                    and os.path.realpath(record.get('cwd', '')) == os.path.realpath(observation['cwd'])
                    and re.fullmatch(r'[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}', session)):
                if follow_continuations:
                    session=claude_current_session(home,observation['cwd'],session)
                if session: sessions.add(session)
        except (OSError, ValueError, TypeError):
            pass
    else:
        sessions.update(codex_writers(base,home))
        if not sessions and observation.get('kind')=='codex' and not observation.get('env',{}).get('CC_LAUNCH_ID'):
            sessions.update(managed_codex_writers(base,home))
        if observation.get('env', {}).get('CC_LAUNCH_ID'):
            pending=[(base,start,0)]; visited=0
            while pending and visited<32:
                parent,parent_start,depth=pending.pop()
                if depth>=3: continue
                try:
                    if proc(int(parent.name))[1]!=parent_start: continue
                    children=(parent/'task'/parent.name/'children').read_text().split()[:32]
                except OSError: continue
                for child in children:
                    if visited>=32: break
                    visited+=1
                    try:
                        child_base,child_start,_=proc(int(child))
                        fields=(child_base/'stat').read_text().rsplit(')',1)[1].split()
                        if fields[1]!=parent.name: continue
                        for fd in list((child_base/'fd').iterdir())[:256]:
                            try:
                                path=Path(os.readlink(fd))
                                if path.parent.resolve()!=(home/'thread-writer-locks').resolve(): continue
                                session=path.stem
                                if not re.fullmatch(r'[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}',session): continue
                                locks=(child_base/'fdinfo'/fd.name).read_text().splitlines()
                                if any(re.search(r'\bWRITE\s+'+child+r'\s',line) for line in locks if line.startswith('lock:')):
                                    if proc(int(child))[1]==child_start and proc(int(parent.name))[1]==parent_start:
                                        sessions.add(session)
                            except OSError: continue
                        pending.append((child_base,child_start,depth+1))
                    except (OSError,ValueError,IndexError): continue
    try:
        if proc(pid)[1] != start:
            return set()
    except (OSError, ValueError, IndexError):
        return set()
    return sessions

def pi_home(observation):
    path = Path(observation.get('env', {}).get('PI_CODING_AGENT_DIR', Path.home()/'.pi/agent')).expanduser()
    return path if path.is_absolute() else Path(observation['cwd'])/path

def pi_bridge(observation):
    if '_pi_bridge' in observation: return observation['_pi_bridge']
    observation['_pi_bridge'] = None
    base = observation.get('base')
    if not observation.get('identity') or base is None: return None
    try:
        import stat
        pid=int(base.name); _,start,_=proc(pid)
        path=pi_home(observation)/'command-center-status'/f'{pid}.json'
        fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
        with os.fdopen(fd,'rb') as source:
            info=os.fstat(source.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_uid!=os.geteuid() or info.st_mode&0o077 or info.st_size>16384: return None
            record=json.loads(source.read(16385))
        now=time.time();stamp=record.get('updated_at')
        if (record.get('schema')!=1 or record.get('pid')!=pid or record.get('proc_start')!=start
            or record.get('boot_id')!=Path('/proc/sys/kernel/random/boot_id').read_text().strip()
            or not isinstance(stamp,(float,int)) or isinstance(stamp,bool) or not now-30<=stamp<=now+5
            or os.path.realpath(record.get('cwd',''))!=os.path.realpath(observation['cwd'])
            or record.get('tmux_pane')!=observation['target'].rsplit('.',1)[-1]
            or record.get('state') not in ('unknown','working','ready','waiting')
            or not isinstance(record.get('transition'),str) or not re.fullmatch(r'[0-9a-f-]{36}',record['transition'])
            or not isinstance(record.get('session_id'),str) or not re.fullmatch(r'[0-9a-fA-F-]{36}',record['session_id'])
            or (record.get('session_file') is not None and (not isinstance(record['session_file'],str) or not os.path.isabs(record['session_file']) or len(record['session_file'])>4096))
            or (record.get('leaf_id') is not None and (not isinstance(record['leaf_id'],str) or len(record['leaf_id'])>200))
            or proc(pid)[1]!=start): return None
        observation['_pi_bridge']=record
        return record
    except (OSError,ValueError,TypeError,AttributeError,IndexError): return None

def codex_pending_session(observation,candidates=None):
    """Owned thread UUID before rollout persistence, never a project-history guess."""
    if '_codex_pending' in observation:return observation['_codex_pending']
    observation['_codex_pending']=None
    if observation.get('kind')!='codex' or not observation.get('identity') or observation.get('base') is None:return None
    home=provider_home(observation)
    if not home.is_absolute():return None
    sessions=process_sessions(observation,home)
    if len(sessions)!=1:return None
    session=next(iter(sessions));candidates=conversations(observation)if candidates is None else candidates
    if any(c.get('session')==session for c in candidates):return None
    # An existing but unreadable/invalid transcript is not a pristine session.
    for db in sorted(home.glob('state*.sqlite'),reverse=True)[:2]:
        try:
            with sqlite3.connect(db.as_uri()+'?mode=ro',uri=True,timeout=.2)as conn:
                rows=conn.execute('SELECT rollout_path FROM threads WHERE id=?',(session,)).fetchall()
            for row in rows:
                if not isinstance(row[0],str):return None
                try:os.lstat(row[0])
                except FileNotFoundError:pass
                except OSError:return None
                else:return None
        except sqlite3.Error:return None
    import itertools
    for index,path in enumerate(itertools.islice((home/'sessions').glob('*/*/*/*.jsonl'),4001)):
        if index>=4000 or session in path.name:return None
    observation['_codex_pending']=session
    return session


def codex_first_input_available(observation,candidates=None):
    if observation.get('in_mode') or not codex_pending_session(observation,candidates):return False
    lines=observation.get('visible','').splitlines();tail=[line.strip() for line in lines if line.strip()][-4:]
    # Versioned conservative empty-editor boundary, never terminal silence.
    return (any(re.fullmatch(r'›\s+Ask Codex to do anything',line)for line in tail)
            and tail and tail[-1]=='? for shortcuts' and not approval_menu(observation) and not folder_trust(observation))


def native_pending_session(observation,candidates=None):
    if observation['kind']!='claude':return codex_pending_session(observation,candidates)
    if not observation.get('identity'):return None
    home=provider_home(observation)
    sessions=process_sessions(observation,home,follow_continuations=False)
    if len(sessions)!=1:return None
    session=next(iter(sessions))
    if any(c.get('linked') or c.get('session')==session for c in (candidates if candidates is not None else conversations(observation))):
        return None
    # A malformed, unreadable or continued transcript isn't a new session.
    try:os.lstat(claude_project(home,observation['cwd'])/(session+'.jsonl'))
    except FileNotFoundError:
        if claude_session_path(home,observation['cwd'],session) is None:return session
    except OSError:pass
    return None


def native_first_input_available(observation,candidates=None):
    if observation['kind']!='claude':return codex_first_input_available(observation,candidates)
    if (observation.get('in_mode') or not native_pending_session(observation,candidates)
            or provider_activity(observation,candidates)['state']!='ready'
            or native_input_dialog(observation) or approval_menu(observation) or folder_trust(observation)):return False
    lines=observation.get('visible','').rstrip().splitlines()
    rules=[i for i,line in enumerate(lines) if re.fullmatch(r'[─━]{10,}',line.strip())]
    if len(rules)<2 or rules[-1]!=rules[-2]+2 or len(lines)-rules[-1]>8:return False
    row=rules[-2]+1
    prompt=lines[row].strip()
    if prompt=='❯':return True
    # A suggestion is dimmed by Claude. Literal typed text is never a hint.
    styled=(observation.get('styled') or '').splitlines()
    return bool(observation.get('cursor')==[2,row] and row<len(styled)
                and re.fullmatch(r'❯\s+Try "[^"]+"',prompt)
                and re.search(r'❯\s+\x1b\[2m'+re.escape(prompt[2:])+r'\x1b\[0m\s*$',styled[row]))


def pi_pending_session(observation):
    if observation.get('kind') != 'pi': return None
    bridge = pi_bridge(observation)
    if not bridge or bridge.get('leaf_id') is not None: return None
    path = bridge.get('session_file')
    if path:
        try: os.lstat(path)
        except FileNotFoundError: pass
        except OSError: return None
        else: return None  # Existing/unreadable/invalid logs are not empty sessions.
    return bridge['session_id']


def pi_conversations(observation):
    import itertools
    home = pi_home(observation)
    cwd = observation['cwd']
    custom = observation.get('env', {}).get('PI_CODING_AGENT_SESSION_DIR')
    explicit_files = set()
    explicit_ids = set()
    bridge = pi_bridge(observation)
    if bridge and bridge.get('session_file'): explicit_files.add(str(Path(bridge['session_file']).resolve()))
    args = observation.get('args', [])
    session_dir = None
    for index, arg in enumerate(args):
        flag, separator, inline = arg.partition('=')
        value = inline if separator else args[index+1] if index+1 < len(args) else ''
        if flag == '--session-dir' and value: session_dir = value
        if not bridge and flag in ('--session', '--session-id') and value:
            if flag == '--session' and (value.endswith('.jsonl') or '/' in value):
                path = Path(value).expanduser()
                explicit_files.add(str((path if path.is_absolute() else Path(cwd)/path).resolve()))
            else: explicit_ids.add(value)
    custom = session_dir or custom
    roots = []
    if custom:
        directory = Path(custom).expanduser()
        if not directory.is_absolute(): directory = Path(cwd)/directory
        roots.append(directory)
    else:
        encoded = '--' + re.sub(r'[/\\:]', '-', cwd.lstrip('/\\')) + '--'
        roots.append(home/'sessions'/encoded)
    paths = [Path(path) for path in explicit_files]
    for directory in roots:
        if directory.is_dir():
            paths += sorted(itertools.islice(directory.glob('*.jsonl'),2000),key=lambda p:p.stat().st_mtime,reverse=True)[:100]
    candidates=[];seen=set()
    for path in paths:
        try:
            path = path.resolve(strict=True)
            if str(path) in seen or not path.is_file(): continue
            if str(path) not in explicit_files and not any(path.is_relative_to(root.resolve()) for root in roots): continue
            seen.add(str(path))
            log_cwd,session,timestamp=metadata(path,'pi')
            if not isinstance(session,str) or not session or len(session)>200 or not log_cwd or os.path.realpath(log_cwd)!=os.path.realpath(cwd): continue
            linked=(str(path) in explicit_files and (not bridge or session==bridge['session_id'])) or session in explicit_ids
            candidate=dict(id=hashlib.sha256(str(path).encode()).hexdigest(),path=str(path),session=session,timestamp=timestamp,linked=linked)
            if bridge and linked: candidate['leaf_id']=bridge.get('leaf_id')
            candidates.append(candidate)
        except OSError: continue
    return candidates[:20]

def pi_dialog(observation):
    return bool(re.search(r'(?i)enter\s+to\s+(?:confirm|select|accept)|(?:↑|↓|arrow keys).*?(?:select|navigate)',observation.get('visible','')[-12000:]))

def codex_file_preview(observation):
    if observation.get('kind')!='codex':return False
    footer=' '.join(observation.get('visible','').rstrip().splitlines()[-3:]).lower()
    return 'esc close' in footer and 'c copy path' in footer and 'p show path' in footer


def codex_empty_prompt(observation,lines,index):
    if lines[index].strip()=='›':return True
    if (lines[index]!='› Ask Codex to do anything' or observation.get('cursor')!=[2,index]
            or not lines[-1].rstrip().endswith('? for shortcuts')):return False
    # A literal draft can have identical text, but lacks the native dim styling.
    styled=(observation.get('styled') or '').splitlines()
    return index<len(styled) and bool(re.search(
        r'›(?:\x1b\[0m)? \x1b\[2mAsk Codex to do anything\x1b\[0m$',styled[index]))


def native_input_dialog(observation):
    # A focused file viewer consumes keys even with an empty composer beside it.
    if codex_file_preview(observation):return True
    dialog=pi_dialog(observation)
    if not dialog or observation.get('kind')!='codex':return dialog
    lines=observation.get('visible','').rstrip().splitlines()
    # Only disregard navigation prose above a complete empty native editor.
    # Keep explicit selection prompts, picker shortcuts and unfamiliar layouts.
    for index in range(max(1,len(lines)-5),len(lines)-2):
        if (codex_empty_prompt(observation,lines,index) and
                all(re.fullmatch(r'─{10,}',lines[i].strip()) for i in (index-1,index+1))):
            output='\n'.join(lines[:index-1])
            output=re.sub(r'(?i)\buse the arrow keys to navigate\b', '', output)
            return pi_dialog(dict(visible='\n'.join([output,*lines[index-1:]])))
    return True

def input_hash(text):
    return hashlib.sha256(text.replace('\r\n','\n').strip().encode()).hexdigest()


def native_input_hash(text, kind):
    # Claude's long-paste transport wraps the entire input. Normalize only a
    # complete single wrapper with matching IDs, never arbitrary embedded tags.
    # Keep displayed text/cursors literal; receipt matching still requires the
    # original verified process, same log inode, post-submit offset and one use.
    if kind == 'claude':
        normalized = text.replace('\r\n', '\n').strip()
        wrapped = re.fullmatch(r'<pasted_content id="([0-9a-f]{4,64})">\n([\s\S]*)\n</pasted_content id="\1">', normalized)
        if wrapped and '<pasted_content' not in wrapped[2] and '</pasted_content' not in wrapped[2]:
            return input_hash(wrapped[2])
    return input_hash(text)


def codex_internal_user(payload):
    # Native Codex records explicitly distinguish injected content from user.text.
    # Never classify XML-looking text alone, or discard ambiguous/mixed records.
    if not isinstance(payload, dict) or payload.get('type') != 'message' or payload.get('role') != 'user': return False
    metadata = payload.get('internal_chat_message_metadata_passthrough')
    if not isinstance(metadata, dict): return False
    kinds = metadata.get('content_item_kinds')
    origins = metadata.get('content_item_metadata')
    content = payload.get('content')
    if (not isinstance(kinds, list) or not kinds or len(kinds) > 64
        or not isinstance(content, list) or len(content) != len(kinds)): return False
    internal = ('generic.turn_aborted', 'environments.environment_context')
    if not all(isinstance(kind, str) and kind in internal for kind in kinds): return False
    if 'content_item_metadata' not in metadata:
        # New native environment envelopes omit this optional provenance array.
        # Accept only the observed single environment kind and generated native
        # message/turn envelope, never XML text alone or contradictory metadata.
        identifier=r'[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}'
        created=metadata.get('create_time')
        return (kinds==['environments.environment_context']
                and isinstance(content[0],dict) and content[0].get('type')=='input_text'
                and isinstance(content[0].get('text'),str)
                and isinstance(payload.get('id'),str) and re.fullmatch('msg_'+identifier,payload['id']) is not None
                and isinstance(metadata.get('turn_id'),str) and re.fullmatch(identifier,metadata['turn_id']) is not None
                and isinstance(created,(int,float)) and not isinstance(created,bool) and 0<created<1e12)
    return (isinstance(origins,list) and len(origins)==len(kinds)
            and all(isinstance(origin, dict) and isinstance(origin.get('provenance'), dict)
                    and origin['provenance'].get('type') == 'harness' for origin in origins))


def claude_internal_user(record):
    # Newer Claude logs store provider notifications/summaries as user records,
    # without isMeta. Trust explicit origin metadata, never XML-looking text.
    if record.get('type') != 'user': return False
    origin = record.get('origin')
    return (record.get('isCompactSummary') is True
            or record.get('promptSource') == 'system'
            or record.get('turnOrigin') == 'task_notification'
            or (isinstance(origin, dict) and origin.get('kind') == 'task-notification'))


def background_task_id(value):
    if not isinstance(value,dict): return None
    identifier=value.get('backgroundTaskId') or (value.get('agentId') if value.get('isAsync') is True else None)
    return identifier if isinstance(identifier,str) and re.fullmatch(r'[A-Za-z0-9_-]{1,100}',identifier) else None


def native_task_notice(record):
    origin=record.get('origin')
    if (record.get('type')!='user' or record.get('isSidechain')
        or not (record.get('turnOrigin')=='task_notification' or record.get('promptSource')=='system'
                or isinstance(origin,dict) and origin.get('kind')=='task-notification')): return None
    message=record.get('message')
    if not isinstance(message,dict): return None
    text=message_text(message.get('content')).strip()
    if len(text)>64000 or not text.startswith('<task-notification>') or '<!' in text: return None
    end=text.find('</task-notification>')
    if end<0: return None
    import xml.etree.ElementTree as ET
    try: root=ET.fromstring(text[:end+len('</task-notification>')])
    except ET.ParseError: return None
    def field(name):
        values=root.findall(name)
        return values[0].text or '' if len(values)==1 and not list(values[0]) else ''
    identifier=field('task-id');state=field('status');summary=field('summary')
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,100}',identifier): return None
    states={'completed':'completed','failed':'failed','killed':'cancelled','cancelled':'cancelled','running':'running','in_progress':'running'}
    if not state or len(state)>40: return None
    state=states.get(state,'unverified')
    # Claude explicitly reports a subagent yielding while its child work runs.
    if state=='completed' and 'is waiting on its own background work' in summary: state='waiting'
    return dict(id=identifier,state=state,summary=summary[:500],call_id=field('tool-use-id'))


def fold_background_tasks(records, session, now):
    calls={};tasks={}
    for record in records:
        if record.get('isSidechain') or record.get('sessionId') not in (None,session): continue
        stamp=event_time(record.get('timestamp'))
        if stamp is None or stamp<0 or stamp>now+30: continue
        notice=native_task_notice(record)
        if notice:
            old=tasks.get(notice['id'])
            if old and old['updated_at']>stamp: continue
            call=calls.get(notice['call_id'],{})
            task=old or dict(id=notice['id'],title=call.get('title') or notice['summary'][:160] or 'Background task',started_at=call.get('started_at'))
            task.update(state=notice['state'],summary=notice['summary'],updated_at=stamp)
            if notice['state'] in ('completed','failed','cancelled'): task['finished_at']=stamp
            else: task.pop('finished_at',None)
            tasks[notice['id']]=task
            continue
        if record.get('isMeta') or claude_internal_user(record): continue
        message=record.get('message',{});content=message.get('content',[]) if isinstance(message,dict) else []
        if not isinstance(content,list): continue
        for block in content[:64]:
            if not isinstance(block,dict): continue
            if message.get('role')=='assistant' and block.get('type')=='tool_use' and block.get('name') in ('Bash','Agent','Task'):
                arguments=block.get('input',{});identifier=block.get('id')
                if not isinstance(arguments,dict) or not isinstance(identifier,str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,200}',identifier): continue
                title=arguments.get('description')
                calls[identifier]=dict(title=title[:160] if isinstance(title,str) and title.strip() else 'Background '+block['name'],started_at=stamp,requested=arguments.get('run_in_background') is True)
            elif message.get('role')=='user' and block.get('type')=='tool_result':
                call=calls.get(block.get('tool_use_id'),{})
                results=[b for b in content if isinstance(b,dict) and b.get('type')=='tool_result']
                identifier=background_task_id(record.get('toolUseResult')) if len(results)==1 else None
                if not identifier and call.get('requested'):
                    text=activity_text(block.get('content'),2000)
                    match=re.search(r'^Command running in background with ID: ([A-Za-z0-9_-]{1,100})(?:[.\s]|$)',text,re.M)
                    if match: identifier=match[1]
                if not identifier or block.get('is_error'): continue
                old=tasks.get(identifier)
                if old and (old['updated_at']>=stamp or old['state'] in ('completed','failed','cancelled')): continue
                tasks[identifier]=dict(id=identifier,title=call.get('title','Background task'),started_at=call.get('started_at'),updated_at=stamp,state='running',summary='Started in background; completion has not been reported.')
    for task in tasks.values():
        if task['state'] in ('running','waiting') and now-task['updated_at']>900:
            task['state']='unverified';task['summary']='No recent task completion/status evidence. '+task['summary']
    values=sorted(tasks.values(),key=lambda t:(t['state'] in ('completed','failed','cancelled'),-t['updated_at']))
    return values[:8],len(values)>8


def observed_background_tasks(observation, chosen):
    if observation['kind']!='claude' or not chosen or not chosen.get('linked'): return None
    now=int(time.time());result=dict(source='claude_tasks',observed_at=now,conversation=chosen['id'],tasks=[],limited=False,unavailable=False)
    try:
        info=os.stat(chosen['path']);records=bounded_events(chosen['path'])
        if records is None: result.update(unavailable=True,limited=True);return result
        tasks,limited=fold_background_tasks(records,chosen['session'],now)
        result.update(tasks=tasks,limited=limited or info.st_size>512*1024)
    except OSError: result.update(unavailable=True,limited=True)
    return result


def message_order(content):
    if not isinstance(content,list): return -1
    return next((index for index,block in enumerate(content) if isinstance(block,dict) and block.get('type') in ('text','input_text','output_text') and isinstance(block.get('text'),str) and block['text'].strip()),-1)


def activity_text(value, limit=12000):
    if isinstance(value, str): return value[:limit]
    if isinstance(value, list):
        return '\n'.join(block.get('text', '')[:limit] for block in value[:32]
                         if isinstance(block, dict) and block.get('type') in ('text', 'output_text', 'summary_text') and isinstance(block.get('text'), str))[:limit]
    return ''


def history_activities(records, kind, floor=0):
    """Read only provider-visible blocks; never signatures, encrypted reasoning or hidden context."""
    entries, calls = [], {}
    def add(offset, order, timestamp, category, title, text='', call_id=None):
        entry = dict(id=f'activity:{offset}:{order}', position=offset, order=order, timestamp=timestamp,
                     kind=category, title=title[:160], text=text[:12000], truncated=len(text)>12000, status='recorded' if category=='thinking' else 'pending')
        entries.append(entry)
        if isinstance(call_id, str) and call_id and len(call_id)<=256: calls[call_id]=entry
        return entry
    def finish(call_id, output, error=False, metadata=None):
        if not isinstance(call_id, str) or call_id not in calls: return
        entry=calls[call_id]; entry['status']='error' if error else 'completed'; entry['output']=activity_text(output,12001); entry['truncated']=entry.get('truncated',False) or len(entry['output'])>12000; entry['output']=entry['output'][:12000]
        identifier=background_task_id(metadata)
        if not identifier and entry.get('background_requested'):
            match=re.search(r'^Command running in background with ID: ([A-Za-z0-9_-]{1,100})(?:[.\s]|$)',entry['output'],re.M)
            if match: identifier=match[1]
        if identifier and not error: entry['status']='background';entry['background_task_id']=identifier
    for offset, record in records:
        if record.get('isMeta') or record.get('isSidechain'): continue
        timestamp=record.get('timestamp','')
        if kind=='codex':
            payload=record.get('payload',{})
            if not isinstance(payload,dict) or record.get('type')!='response_item': continue
            category=payload.get('type')
            if category=='reasoning':
                # Only the exported summary, never content/encrypted_content.
                summary=activity_text(payload.get('summary'))
                add(offset,0,timestamp,'thinking','Thinking',summary or 'No readable summary was recorded.')
            elif category in ('function_call','custom_tool_call'):
                arguments=payload.get('arguments') if category=='function_call' else payload.get('input')
                entry=add(offset,0,timestamp,'tool',str(payload.get('name') or 'Tool call'),call_id=payload.get('call_id'))
                entry['arguments']=(arguments[:4000] if isinstance(arguments,str) else '')
                entry['truncated']=isinstance(arguments,str) and len(arguments)>4000
            elif category in ('function_call_output','custom_tool_call_output'):
                finish(payload.get('call_id'),payload.get('output'))
            continue
        if kind=='pi':
            if record.get('type')!='message': continue
            message=record.get('message',{})
        else:
            if record.get('type') not in ('assistant','user'): continue
            message=record.get('message',{})
        if not isinstance(message,dict): continue
        role=message.get('role')
        if kind=='pi' and role=='toolResult':
            finish(message.get('toolCallId'),message.get('content'),message.get('isError') is True)
            continue
        content=message.get('content')
        if not isinstance(content,list): continue
        for order,block in enumerate(content[:64]):
            if not isinstance(block,dict): continue
            category=block.get('type')
            if role=='assistant' and category=='thinking':
                text=block.get('thinking')
                if isinstance(text,str) and text.strip(): add(offset,order,timestamp,'thinking','Thinking',text)
            elif role=='assistant' and category in ('tool_use','toolCall'):
                entry=add(offset,order,timestamp,'tool',str(block.get('name') or 'Tool call'),call_id=block.get('id'))
                arguments=block.get('input') if category=='tool_use' else block.get('arguments')
                if kind=='claude' and isinstance(arguments,dict): entry['background_requested']=arguments.get('run_in_background') is True
                if isinstance(arguments,(dict,list,str)):
                    rendered=json.dumps(arguments,ensure_ascii=True,indent=2) if not isinstance(arguments,str) else arguments
                    entry['arguments']=rendered[:4000]; entry['truncated']=len(rendered)>4000
            elif role=='user' and category=='tool_result':
                finish(block.get('tool_use_id'),block.get('content'),block.get('is_error') is True,record.get('toolUseResult') if kind=='claude' and sum(isinstance(b,dict) and b.get('type')=='tool_result' for b in content)==1 else None)
    # Keep existing message pagination and reply/read cursors unchanged. Activity
    # is supplementary, bounded, and explicitly reports omissions on busy pages.
    entries=[entry for entry in entries if entry['position']>=floor]
    limited=len(entries)>100
    entries=entries[-100:]
    budget=256000
    for index,entry in enumerate(entries):
        allowance=budget//max(1,len(entries)-index)
        shortened=entry.get('truncated',False)
        for key in ('text','arguments','output'):
            text=entry.get(key,''); take=min(len(text),allowance)
            entry[key]=text[:take]; allowance-=take; budget-=take; shortened=shortened or take<len(text)
        entry['truncated']=shortened
    return entries, limited


def pi_history(path, before=None, known_branch=None, active_leaf=False, include_activity=True):
    # Reconstruct only the latest persisted branch. Never concatenate abandoned
    # branches, custom/hidden records or system prompts. Activity uses this same branch.
    limit=8*1024*1024
    header=next((r for r in head_records(path) if r.get('type')=='session'),{})
    version=header.get('version',1)
    if not isinstance(version,int) or isinstance(version,bool) or version not in (1,2,3): fail(415,'Unsupported pi session version')
    with open(path,'rb') as source:
        end=os.fstat(source.fileno()).st_size;start=max(0,end-limit);source.seek(start)
        if start: source.readline(limit)
        entries=[]
        while source.tell()<end and len(entries)<50000:
            offset=source.tell();line=source.readline(min(limit,end-offset))
            if not line.endswith(b'\n'): continue
            try: record=json.loads(line)
            except (ValueError,UnicodeError): continue
            if not isinstance(record,dict) or record.get('type')=='session': continue
            if version==1:
                record=dict(record,id=str(offset),parentId=entries[-1][1]['id'] if entries else None)
            if not isinstance(record.get('id'),str) or len(record['id'])>200: continue
            if record.get('parentId') is not None and not isinstance(record.get('parentId'),str): continue
            entries.append((offset,record))
    by_id={record['id']:(offset,record) for offset,record in entries}
    if len(by_id)!=len(entries): fail(409,'Pi history has duplicate entry identities')
    branch=(entries[-1][1]['id'] if entries else None) if active_leaf is False else active_leaf
    selected=[];visited=set();cursor=branch
    while cursor is not None and cursor in by_id:
        if cursor in visited: fail(409,'Pi history has a cyclic branch')
        visited.add(cursor);entry=by_id[cursor];selected.append(entry);cursor=entry[1].get('parentId')
    selected.reverse()
    reset=bool(known_branch and known_branch not in visited)
    if before is not None and reset: fail(409,'Pi branch changed; reload latest history before loading older messages')
    messages=[]; commands=[]
    for offset,record in selected:
        if before is not None and offset>=int(before): continue
        if record.get('type')!='message': continue
        message=record.get('message',{})
        if (isinstance(message,dict) and message.get('role')=='bashExecution'
                and isinstance(message.get('command'),str)
                and isinstance(message.get('excludeFromContext'),bool)):
            prefix='!!' if message['excludeFromContext'] else '!'
            commands.append(dict(position=offset,digest=input_hash(prefix+message['command'])))
        if not isinstance(message,dict) or message.get('role') not in ('user','assistant'): continue
        text=message_text(message.get('content'))
        if not text.strip(): continue
        messages.append(dict(id=str(offset),cursor=hashlib.sha256(f'{offset}:{text}'.encode()).hexdigest(),role=message['role'],input_hash=input_hash(text) if message['role']=='user' else None,
                             text=text[:16000],truncated=len(text)>16000,order=message_order(message.get('content')),timestamp=record.get('timestamp','')))
    page=messages[-100:];budget=512000
    for index,message in enumerate(page):
        original=len(message['text']);allowance=budget//(len(page)-index);message['text']=message['text'][:allowance]
        message['truncated']=message['truncated'] or original>allowance;budget-=len(message['text'])
    notice='Showing the latest persisted pi branch; older ancestry is outside the bounded history window.' if cursor is not None or start or len(entries)>=50000 else None
    activity_records=[(offset,record) for offset,record in selected if before is None or offset<int(before)]
    activities, activity_limited = history_activities(activity_records, 'pi', int(page[0]['id']) if len(messages)>100 else 0) if include_activity else ([],False)
    last=next((r.get('message') for _,r in reversed(activity_records) if r.get('type')=='message' and isinstance(r.get('message'),dict)),{})
    # A pi error can have no visible content at all. Keep its assignment
    # separate from the last visible reply and never copy tool/error text.
    interrupted=None
    if last.get('role')=='toolResult' or (last.get('role')=='assistant' and last.get('stopReason') in ('toolUse','error','length')):
        interrupted=next((m['id'] for m in reversed(page) if m['role']=='user'),None)
    return dict(messages=page,commands=commands[-100:],activities=activities,activity_limited=activity_limited,older_cursor=int(page[0]['id']) if len(messages)>100 else (activities[0]['position'] if activity_limited and not page else None),history_branch=branch,
                _interrupted=interrupted,
                history_reset=reset,history_notice=notice,limited=bool(notice or len(messages)>100))

# Goose's shared SQLite file is storage, not process/session evidence.
def goose_session_id(value):
    return isinstance(value,str) and bool(re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]{0,127}',value))

def goose_database(observation):
    env=observation.get('env',{})
    root=env.get('GOOSE_PATH_ROOT')
    data=Path(root)/'data' if root and os.path.isabs(root) else Path(env.get('XDG_DATA_HOME',str(Path.home()/'.local/share')))/'goose'
    return data/'sessions/sessions.db'

def goose_connect(path):
    # mode=ro keeps WAL visibility; immutable=1 would silently miss active writes.
    conn=sqlite3.connect(Path(path).resolve().as_uri()+'?mode=ro',uri=True,timeout=.15)
    conn.row_factory=sqlite3.Row
    conn.execute('PRAGMA query_only=ON');conn.execute('PRAGMA trusted_schema=OFF')
    deadline=time.monotonic()+.25
    conn.set_progress_handler(lambda:int(time.monotonic()>deadline),1000)
    return conn

def goose_arguments(observation):
    args=observation.get('args',[]);found={}
    for i,arg in enumerate(args):
        for flag in ('--session-id','--name','-n'):
            if arg==flag and i+1<len(args):found[flag]=args[i+1]
            elif arg.startswith(flag+'='):found[flag]=arg[len(flag)+1:]
    if any(a in args for a in ('--fork','--no-session','--edit')):return {}
    return found

def goose_conversations(observation):
    path=goose_database(observation)
    if not path.is_file():return []
    args=goose_arguments(observation);explicit=args.get('--session-id');name=args.get('--name',args.get('-n'))
    try:
        with contextlib.closing(goose_connect(path))as db:
            cols={r[1]for r in db.execute('PRAGMA table_info(sessions)')}
            if not {'id','working_dir','updated_at'}<=cols:return []
            label='name'if'name'in cols else'description'if'description'in cols else"''"
            filters='working_dir = ?';params=[observation['cwd']]
            if 'session_type'in cols:filters+=" AND session_type IN ('user','terminal')"
            if 'archived_at'in cols:filters+=' AND archived_at IS NULL'
            if explicit and goose_session_id(explicit):
                rows=list(db.execute(f'SELECT id,working_dir,updated_at,{label} AS cc_label FROM sessions WHERE {filters} AND id=? LIMIT 2',params+[explicit]))
                rows+=list(db.execute(f'SELECT id,working_dir,updated_at,{label} AS cc_label FROM sessions WHERE {filters} AND id!=? ORDER BY updated_at DESC LIMIT 19',params+[explicit]))
            elif name and label!="''":
                rows=list(db.execute(f'SELECT id,working_dir,updated_at,{label} AS cc_label FROM sessions WHERE {filters} AND {label}=? LIMIT 2',params+[name]))
                rows+=list(db.execute(f'SELECT id,working_dir,updated_at,{label} AS cc_label FROM sessions WHERE {filters} AND {label}!=? ORDER BY updated_at DESC LIMIT 18',params+[name]))
            else:rows=list(db.execute(f'SELECT id,working_dir,updated_at,{label} AS cc_label FROM sessions WHERE {filters} ORDER BY updated_at DESC LIMIT 20',params))
            matching=[r['id']for r in rows if (explicit and r['id']==explicit)or(name and r['cc_label']==name)]
            linked=matching[0]if observation.get('base')is not None and observation.get('identity')and len(matching)==1 else None
            candidates=[];seen=set()
            for r in rows:
                sid=r['id']
                if not goose_session_id(sid)or sid in seen:continue
                seen.add(sid)
                latest=db.execute('SELECT id, created_timestamp, substr(content_json,1,65536), metadata_json FROM messages WHERE session_id=? ORDER BY id DESC LIMIT 1',(sid,)).fetchone()
                marker=hashlib.sha256(json.dumps(list(latest)if latest else[],default=str).encode()).hexdigest()
                candidates.append(dict(id=hashlib.sha256((str(path.resolve())+'\0'+sid).encode()).hexdigest(),path=str(path.resolve()),session=sid,timestamp=str(r['updated_at']),title=str(r['cc_label'])[:160],linked=sid==linked,leaf_id=dict(goose_session=sid,updated=str(r['updated_at']),latest=latest[0]if latest else 0,marker=marker)))
            return candidates
    except (OSError,sqlite3.Error,ValueError,TypeError):return []

def goose_history(path,before,anchor,include_activity=True):
    sid=anchor.get('goose_session')if isinstance(anchor,dict)else None
    if not goose_session_id(sid):fail(409,'Goose session identity is unavailable')
    messages=[];activities=[];budget=512000
    try:
        with contextlib.closing(goose_connect(path))as db:
            limit=int(before)if before is not None else 9223372036854775807
            # Bound both rows and per-row JSON before decoding; no transcript scans.
            rows=list(db.execute('SELECT id, role, substr(content_json,1,262145), created_timestamp, substr(metadata_json,1,8193) FROM messages WHERE session_id=? AND id<? ORDER BY id DESC LIMIT 101',(sid,max(0,limit))))
            more=len(rows)>100;page=rows[:100]
            for row in reversed(page):
                pos,role,raw,stamp,meta=row
                if role not in ('user','assistant')or len(raw)>262144:continue
                try:content=json.loads(raw);metadata=json.loads(meta)if meta else{}
                except (ValueError,TypeError):continue
                if not isinstance(metadata,dict)or metadata.get('userVisible',True)is not True:continue
                if not isinstance(content,list):continue
                text='\n'.join(p['text']for p in content if isinstance(p,dict)and p.get('type')=='text'and isinstance(p.get('text'),str))
                # Tool output, reasoning, system/extension context never become chat.
                if text.strip()and budget>0:
                    trimmed=text[:min(16000,budget)];budget-=len(trimmed)
                    messages.append(dict(id=str(pos),cursor=hashlib.sha256(f'{pos}:{text}'.encode()).hexdigest(),role=role,text=trimmed,truncated=len(trimmed)<len(text),timestamp=str(stamp),input_hash=input_hash(text)if role=='user'else None))
            return dict(messages=messages,activities=activities,activity_limited=False,older_cursor=page[-1][0]if more and page else None,limited=more)
    except (OSError,sqlite3.Error,ValueError):fail(409,'Goose history is unavailable; no database writes were made')

def goose_input_available(observation,candidates=None):
    # This is a guarded input boundary, not verified provider Ready/Working.
    if not observation.get('identity')or observation.get('base')is None or observation.get('in_mode'):return False
    candidates=conversations(observation)if candidates is None else candidates
    if len([c for c in candidates if c.get('linked')])!=1:return False
    lines=observation.get('visible','').splitlines();cursor=observation.get('cursor')
    if not isinstance(cursor,list)or len(cursor)!=2 or cursor[0]!=2 or not 0<=cursor[1]<len(lines):return False
    if lines[cursor[1]].rstrip()not in ('>','> Enter to send · Ctrl+J newline')or any(v.strip()for v in lines[cursor[1]+1:]):return False
    try:
        # A supported empty Rustyline prompt plus a blocked read of this process's
        # stdin; output text or shared database ownership alone is insufficient.
        paths=[observation['base']/'syscall']
        tasks=observation['base']/'task'
        if tasks.is_dir():paths += [v/'syscall'for v in list(tasks.iterdir())[:64]]
        for path in paths:
            try:call=path.read_text().split()
            except OSError:continue
            if len(call)>2 and call[0]==('63'if os.uname().machine in ('aarch64','arm64')else'0')and int(call[1],16)==0:return True
        return False
    except (OSError,ValueError):return False

def goose_log(chosen):
    info=os.stat(chosen['path'])
    # Outbox positions are row IDs, not offsets into the shared SQLite file.
    return dict(conversation=chosen['id'],device=info.st_dev,inode=info.st_ino,size=chosen['leaf_id']['latest']+1)


def conversations(observation):
    if observation['kind'] == 'goose': return goose_conversations(observation)
    if observation['kind'] == 'pi': return pi_conversations(observation)
    kind, cwd, env = observation['kind'], observation['cwd'], observation['env']
    home = Path(env.get('CODEX_HOME', Path.home() / '.codex') if kind == 'codex' else env.get('CLAUDE_CONFIG_DIR', Path.home() / '.claude'))
    paths, linked = [], set()
    # An open rollout or explicit resume/session argument is a strong association.
    base = observation['base']
    if base is not None:
        try:
            for fd in list((base / 'fd').iterdir())[:256]:
                try:
                    p = Path(os.readlink(fd))
                    if p.suffix == '.jsonl' and p.is_relative_to(home):
                        paths.append(p); linked.add(str(p))
                except OSError:
                    pass
        except OSError:
            pass
    registered = codex_registered_session(observation, home) if kind == 'codex' else None
    explicit = {registered} if registered else process_sessions(observation, home)
    args = observation['args']
    if not registered and (kind!='claude' or not explicit):
        for i, arg in enumerate(args[:-1]):
            if arg in ('resume', '--resume', '--session-id', '-r') and re.fullmatch(r'[0-9a-fA-F-]{36}', args[i+1]):
                session=claude_current_session(home,cwd,args[i+1]) if kind=='claude' else args[i+1]
                if session: explicit.add(session)
    if kind == 'codex':
        for db in sorted(home.glob('state*.sqlite'), reverse=True)[:2]:
            try:
                with sqlite3.connect(db.as_uri() + '?mode=ro', uri=True, timeout=.2) as conn:
                    for session in explicit:
                        paths += [Path(r[0]) for r in conn.execute('SELECT rollout_path FROM threads WHERE id = ? AND cwd = ?', (session, cwd))]
                    paths += [Path(r[0]) for r in conn.execute('SELECT rollout_path FROM threads WHERE cwd = ? AND archived = 0 ORDER BY updated_at DESC LIMIT 20', (cwd,))]
                break
            except sqlite3.Error:
                pass
        if not paths:
            # Bounded fallback for older CLI versions without a thread database.
            import itertools
            paths = sorted(itertools.islice((home / 'sessions').glob('*/*/*/*.jsonl'), 4000), key=lambda p: p.stat().st_mtime, reverse=True)[:100]
    else:
        project = re.sub(r'[^a-zA-Z0-9]', '-', cwd)
        directory = home / 'projects' / project
        for session in explicit:
            resolved=claude_session_path(home,cwd,session)
            if resolved: paths.append(resolved)
        if directory.is_dir():
            paths += [directory / f'{session}.jsonl' for session in explicit if (directory / f'{session}.jsonl').is_file()]
            import itertools
            paths += sorted(itertools.islice(directory.glob('*.jsonl'), 2000), key=lambda p: p.stat().st_mtime, reverse=True)[:100]
    candidates, seen = [], set()
    for path in paths:
        try:
            path = path.resolve(strict=True)
            if not path.is_relative_to(home.resolve()) or str(path) in seen or not path.is_file():
                continue
            seen.add(str(path))
            log_cwd, session, timestamp = metadata(path, kind)
            if not log_cwd or (os.path.realpath(log_cwd) != os.path.realpath(cwd) and not (kind=='claude' and session in explicit)):
                continue
            candidates.append(dict(id=hashlib.sha256(str(path).encode()).hexdigest(), path=str(path),
                                   session=session, timestamp=timestamp, linked=session == registered if registered else str(path) in linked or session in explicit))
        except OSError:
            continue
    return candidates[:20]

def provider_home(observation):
    if observation['kind'] == 'goose':return goose_database(observation).parent.parent
    if observation['kind'] == 'pi': return pi_home(observation)
    env = observation['env']
    return Path(env.get('CODEX_HOME', Path.home() / '.codex') if observation['kind'] == 'codex'
                else env.get('CLAUDE_CONFIG_DIR', Path.home() / '.claude'))

def state_result(state, source, reason, evidence_at=None, transition=None):
    return dict(state=state, source=source, reason=reason, evidence_at=evidence_at,
                observed_at=int(time.time()), transition=transition)

def event_time(value):
    try:
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            return int(value / 1000 if value > 100000000000 else value)
        if isinstance(value, str):
            stamp = datetime.fromisoformat(value.replace('Z', '+00:00'))
            if stamp.tzinfo is not None:
                return int(stamp.timestamp())
    except (ValueError, OverflowError):
        pass
    return None

def codex_tail_activity(data, now):
    """Replay a complete bounded window; None means a root anchor is missing."""
    turn, current, stamp, event = None, None, None, None
    for line in data.splitlines():
        try:
            record = json.loads(line)
        except (ValueError, UnicodeError):
            continue
        if not isinstance(record, dict) or record.get('type') != 'event_msg': continue
        payload = record.get('payload')
        if not isinstance(payload, dict): continue
        kind, ident = payload.get('type'), payload.get('turn_id')
        # Long-running turns can produce tools for hours. Only progress
        # explicitly scoped to the already verified root turn refreshes it;
        # child items, token counts and arbitrary log writes cannot.
        if kind == 'item_completed' and current == 'working' and ident == turn:
            progress = event_time(record.get('timestamp'))
            if progress is not None and stamp is not None and stamp <= progress <= now + 30:
                stamp, event = progress, 'item_completed'
            continue
        if kind not in ('task_started', 'task_complete', 'turn_aborted') or not isinstance(ident, str) or not ident: continue
        if payload.get('root_turn_id') and payload['root_turn_id'] != ident: continue
        if kind != 'task_started' and turn is not None and turn != ident: continue
        turn = ident
        stamp = event_time(record.get('timestamp'))
        current = 'working' if kind == 'task_started' else 'ready'
        event = kind
    if not current:
        return None
    if stamp is None or stamp > now + 30 or stamp < 0:
        return state_result('unknown', 'codex_events', 'Provider event has an invalid timestamp')
    if current == 'working' and now - stamp > 900:
        return state_result('unknown', 'codex_events', 'Working evidence is older than 15 minutes', stamp)
    return state_result(current, 'codex_events', f'Codex reported {event}', stamp, hashlib.sha256(f'{turn}:{event}:{stamp}'.encode()).hexdigest())

def codex_activity(path, now):
    """Adaptive bounded root lookup; recent root progress refreshes long turns."""
    try:
        with open(path, 'rb') as source:
            end=os.fstat(source.fileno()).st_size
            for limit in (512*1024, 2*1024*1024, 8*1024*1024):
                start=max(0,end-limit);source.seek(start);data=source.read(end-start)
                if data and not data.endswith(b'\n'):
                    return state_result('unknown','codex_events','Provider update is incomplete')
                if start:
                    # Discard only the initial partial record inside this budget.
                    _,separator,data=data.partition(b'\n')
                    if not separator: data=b''
                result=codex_tail_activity(data,now)
                if result is not None: return result
                if start==0: break
        return state_result('unknown','codex_events','No root turn transition within the bounded 8 MiB status window')
    except (OSError, ValueError):
        return state_result('unknown', 'codex_events', 'Process-linked event log is unavailable')


def claude_log_activity(path, session, now):
    try: records=bounded_events(path)
    except OSError: return state_result('unknown','claude_events','Process-linked Claude event log is unavailable')
    if records is None: return state_result('unknown','claude_events','Claude event update is incomplete')
    state,stamp,event=None,None,None
    local,_=claude_local_commands(list(enumerate(records)),session)
    background={r.get('id') for r in records if r.get('type')=='api-request' and r.get('querySource') not in (None,'repl_main_thread') and isinstance(r.get('id'),str)}
    for index,record in enumerate(records):
        if index in local:continue
        if record.get('sessionId')!=session or record.get('isSidechain') or record.get('isMeta'): continue
        if record.get('serverClassifierRequest') is True or (isinstance(record.get('requestRef'),str) and record['requestRef'] in background): continue
        kind=record.get('type');message=record.get('message',{})
        transition=None
        if kind=='api-request' and record.get('querySource')=='repl_main_thread': transition='working'
        elif kind=='user' and isinstance(message,dict) and message.get('role')=='user': transition='working'
        elif kind=='assistant' and isinstance(message,dict) and message.get('role')=='assistant':
            stop=message.get('stop_reason')
            if stop in ('end_turn','stop_sequence'): transition='ready'
            elif stop=='tool_use': transition='working'
        if transition is None: continue
        timestamp=event_time(record.get('timestamp'))
        if timestamp is None or timestamp<0 or timestamp>now+30: return state_result('unknown','claude_events','Claude event timestamp is invalid')
        if stamp is not None and timestamp<stamp: continue
        state,stamp,event=transition,timestamp,str(record.get('uuid') or record.get('id') or kind)
    if state is None: return state_result('unknown','claude_events','No foreground Claude turn evidence in the bounded log tail')
    if state=='working' and now-stamp>900: return state_result('unknown','claude_events','Claude turn evidence is older than 15 minutes',stamp)
    return state_result(state,'claude_events','Claude reported '+('turn completion' if state=='ready' else 'foreground turn activity'),stamp,hashlib.sha256(f'{session}:{event}:{stamp}:{state}'.encode()).hexdigest())


def provider_activity(observation, candidates=None):
    trust=folder_trust(observation)
    if trust:return state_result('awaiting_trust','folder_trust',trust['title'],int(time.time()),trust['id'])
    if codex_folder_screen(observation):
        return state_result('awaiting_trust','terminal_prompt','Review folder trust in the terminal',int(time.time()))
    menu = approval_menu(observation)
    if menu:
        return state_result('approval', 'terminal_prompt', 'Recognized live approval menu; explicit human decision required', int(time.time()), menu['id'])
    question = input_question(observation)
    if question:
        anchor=question_request_id(observation,question,candidates)
        transition=hashlib.sha256((question['id']+'/'+anchor).encode()).hexdigest() if anchor else question['id']
        return state_result('approval', 'terminal_question', question['title'], int(time.time()), transition)
    if not observation.get('identity') or observation.get('base') is None:
        return state_result('unknown', 'none', 'Live agent process could not be verified')
    if observation['kind'] == 'goose':
        return state_result('unknown','goose_session','Native Goose does not publish verified turn lifecycle state; input is guarded separately')
    if observation['kind'] == 'pi':
        bridge=pi_bridge(observation)
        if bridge:
            state={'working':'working','ready':'ready','waiting':'approval','unknown':'unknown'}[bridge['state']]
            reason='Pi is waiting for input in an extension dialog. Respond in the terminal.' if bridge['state']=='waiting' else 'Native pi bridge reports '+bridge['state']
            return state_result(state,'pi_bridge',reason,int(bridge['updated_at']),bridge['transition'])
        return state_result('unknown', 'pi_session', 'Pi status bridge is absent or stale; live activity is unverified. Install the bridge and run /reload when idle.')
    home = provider_home(observation)
    if observation['kind'] == 'claude':
        linked = process_sessions(observation, home, follow_continuations=False)
        try:
            base = observation['base']
            with (home / 'sessions' / f'{base.name}.json').open('rb') as source:
                record = json.loads(source.read(65537))
            if (not isinstance(record, dict) or record.get('sessionId') not in linked
                    or record.get('pid') != int(base.name) or str(record.get('procStart')) != proc(int(base.name))[1]):
                return state_result('unknown', 'none', 'No valid process-linked status record')
            stamp = event_time(record.get('statusUpdatedAt'))
            started = event_time(record.get('startedAt'))
            updated = event_time(record.get('updatedAt'))
            now = int(time.time())
            if (stamp is None or stamp < 0 or stamp > now + 30 or
                    (started is not None and stamp < started) or
                    (updated is not None and (updated < stamp or updated > now + 30))):
                return state_result('unknown', 'claude_registry', 'Provider status timestamp is invalid')
            current=process_sessions(observation,home)
            if len(current)!=1:
                return state_result('unknown','claude_events','Claude session continuation cannot be verified')
            active=next(iter(current))
            path=claude_session_path(home,observation['cwd'],active)
            events=claude_log_activity(path,active,now) if path else state_result('unknown','claude_events','No verified native session log is available')
            if events['reason'] in ('Claude event timestamp is invalid','Claude event update is incomplete'): return events
            # Root turn events supersede an older registry transition. Registry
            # updatedAt is only freshness, never a new phase transition.
            if events['state']!='unknown' and (active!=record['sessionId'] or events['evidence_at']>=stamp): return events
            if active!=record['sessionId']:
                return events
            value = record.get('status')
            # Claude derives shell from idle foreground plus background shell work.
            # Background liveness/completion stays in the separate task snapshot.
            state = {'idle':'ready', 'shell':'ready', 'working':'working', 'busy':'working', 'running':'working',
                     'waiting_for_approval':'approval', 'waiting_for_permission':'approval', 'waiting':'approval'}.get(value)
            if state is None:
                return state_result('unknown', 'claude_registry', 'Provider status is not recognized', stamp)
            if state == 'working' and now - max(stamp, updated or stamp) > 900:
                return state_result('unknown', 'claude_registry', 'Working evidence is older than 15 minutes', stamp)
            evidence=max(stamp,updated or stamp) if state=='working' else stamp
            if value == 'waiting':
                return state_result('approval', 'claude_input', 'Claude reports waiting for user input; respond in the terminal', stamp, hashlib.sha256(f"{record['sessionId']}:{record['statusUpdatedAt']}:waiting".encode()).hexdigest())
            reason = 'Claude foreground is idle; background shell work reported' if value=='shell' else f'Claude reports {value}'
            return state_result(state, 'claude_registry', reason, evidence, hashlib.sha256(f"{record['sessionId']}:{record['statusUpdatedAt']}:{value}".encode()).hexdigest())
        except (OSError, ValueError, TypeError, IndexError):
            return state_result('unknown', 'none', 'No valid process-linked status record')
    candidates = conversations(observation) if candidates is None else candidates
    linked = [c for c in candidates if c['linked']]
    if len(linked) != 1:
        if codex_pending_session(observation,candidates):return state_result('unknown','codex_pending','New Codex session identified; history will appear after its first message')
        return state_result('unknown', 'none', 'No unique process-linked conversation for turn status')
    return codex_activity(linked[0]['path'], int(time.time()))

def message_text(content):
    if isinstance(content, str):
        return content
    if not isinstance(content, list):
        return ''
    return '\n'.join(c.get('text', '') for c in content if isinstance(c, dict) and c.get('type') in ('text', 'input_text', 'output_text') and isinstance(c.get('text'), str))

def claude_consumed_prompts(records, session):
    """Only exact native human queue deliveries; never rendered system text or request blobs."""
    identifier=re.compile(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}')
    valid=lambda value:isinstance(value,str) and identifier.fullmatch(value) is not None
    if not valid(session):return {}
    removals={}
    for offset,record in records:
        if (record.get('type')!='queue-operation' or record.get('operation')!='remove'
            or record.get('reason')!='absorbed_mid_turn' or record.get('sessionId')!=session
            or record.get('isSidechain') or record.get('isMeta')
            or not valid(record.get('commandUuid')) or not valid(record.get('deliveryId'))
            or not isinstance(record.get('content'),str)):continue
        key=(record['commandUuid'],record['deliveryId'])
        value=(offset,record['content'])
        if key in removals and (removals[key] is None or removals[key][1]!=value[1]):removals[key]=None
        elif key not in removals:removals[key]=value
    prompts={};used=set();seen_uuids=set()
    for offset,record in records:
        att=record.get('attachment');origin=att.get('origin') if isinstance(att,dict) else None
        if (record.get('type')!='attachment' or record.get('isSidechain') is not False or record.get('isMeta')
            or record.get('sessionId')!=session or record.get('session_id')!=session
            or record.get('userType')!='external' or record.get('entrypoint')!='cli' or record.get('renderedRole')!='system'
            or not valid(record.get('uuid')) or not valid(record.get('parentUuid'))
            or not isinstance(att,dict) or att.get('type')!='queued_command' or att.get('commandMode')!='prompt'
            or att.get('humanTurn') is not True or not isinstance(origin,dict) or origin.get('kind')!='human'
            or not valid(att.get('source_uuid')) or not valid(att.get('delivery_id'))
            or not isinstance(att.get('prompt'),str) or not att['prompt'].strip() or len(att['prompt'].encode('utf-8'))>24000):continue
        key=(att['source_uuid'],att['delivery_id']);removed=removals.get(key)
        if not removed or removed[0]>=offset or removed[1]!=att['prompt'] or key in used or record['uuid'] in seen_uuids:continue
        used.add(key);seen_uuids.add(record['uuid']);prompts[offset]=att['prompt']
    return prompts


def claude_local_commands(records, session):
    """Native bash envelopes need a linked pair, never XML text alone."""
    valid=lambda v:isinstance(v,str)and re.fullmatch(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}',v)is not None
    if not valid(session):return {},[]
    by_uuid={};ambiguous=set()
    for offset,record in records:
        uid=record.get('uuid')
        if not valid(uid):continue
        if uid in by_uuid:ambiguous.add(uid)
        else:by_uuid[uid]=(offset,record)
    def envelope(record):
        return (record.get('type')=='user'and record.get('sessionId')==session and record.get('isSidechain')is False and not record.get('isMeta')and not claude_internal_user(record)
            and record.get('userType')=='external'and record.get('entrypoint')=='cli'and valid(record.get('promptId'))and valid(record.get('uuid'))and valid(record.get('parentUuid'))
            and record.get('uuid')not in ambiguous and isinstance(record.get('message'),dict)and record['message'].get('role')=='user'and isinstance(record['message'].get('content'),str))
    mapped={};commands=[];used=set()
    for output_offset,output in records:
        if not envelope(output)or output.get('turnOrigin')!='human' or not isinstance(output.get('turnPosition'),dict):continue
        parent=by_uuid.get(output['parentUuid'])
        if not parent:continue
        input_offset,input_record=parent
        if not envelope(input_record)or input_record.get('turnOrigin')is not None or input_offset>=output_offset or input_offset in used or input_record['promptId']!=output['promptId']:continue
        text=input_record['message']['content'];result=output['message']['content']
        # Full native wrappers only; no mixed blocks or markup-based provenance.
        command=re.fullmatch(r'<bash-input>([\s\S]*)</bash-input>',text)
        streams=re.fullmatch(r'<bash-stdout>([\s\S]*)</bash-stdout><bash-stderr>([\s\S]*)</bash-stderr>',result)
        if not command or not streams or not command[1].strip() or '<bash-input>'in command[1]or '</bash-input>'in command[1]:continue
        if any(tag in streams[1]+streams[2]for tag in ('<bash-stdout>','</bash-stdout>','<bash-stderr>','</bash-stderr>')):continue
        used.add(input_offset)
        input_text='!'+command[1]
        out=streams[1];err=streams[2]
        output_text=out+('\n'if out and err else'')+('stderr:\n'+err if err else'')
        mapped[input_offset]=dict(role='user',text=input_text,kind='command')
        mapped[output_offset]=dict(role='assistant',text=output_text or '(command produced no output)',kind='command_output')
        commands.append(dict(position=input_offset,digest=input_hash('!'+command[1].lstrip())))
    return mapped,commands[-100:]


def history(path, kind, before=None, known_branch=None, active_leaf=False, include_activity=True):
    if kind == 'goose': return goose_history(path,before,active_leaf,include_activity)
    if kind == 'pi': return pi_history(path,before,known_branch,active_leaf,include_activity)
    # Read only a tail/page, never a growing multi-GB transcript into memory.
    with open(path, 'rb') as source:
        end = os.fstat(source.fileno()).st_size
        if before is not None:
            end = min(end, max(0, int(before)))
        start = max(0, end - 4 * 1024 * 1024)
        source.seek(start)
        if start:
            source.readline(4 * 1024 * 1024)
        records = []
        while source.tell() < end:
            offset = source.tell()
            line = source.readline(min(end - offset, 4 * 1024 * 1024))
            if not line.endswith(b'\n'):
                continue  # unfinished append; retry on next refresh
            try:
                record = json.loads(line)
                if isinstance(record, dict): records.append((offset, record))
            except (ValueError, UnicodeError):
                pass
    session=Path(path).stem if kind=='claude' else None
    if kind=='claude' and not re.fullmatch(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}',session):session=metadata(path,'claude')[1]
    consumed=claude_consumed_prompts(records,session) if kind=='claude' else {}
    local_commands,command_receipts=claude_local_commands(records,session)if kind=='claude'else({},[])
    messages, events = [], []
    for offset, record in records:
        if kind == 'codex':
            payload = record.get('payload', {})
            if not isinstance(payload, dict): continue
            if record.get('type') == 'response_item' and payload.get('type') == 'message':
                if codex_internal_user(payload): continue
                role, text = payload.get('role'), message_text(payload.get('content'))
            elif record.get('type') == 'event_msg' and payload.get('type') in ('user_message', 'agent_message'):
                role = 'user' if payload['type'] == 'user_message' else 'assistant'
                text = payload.get('message', '')
                if isinstance(text, str) and text:
                    events.append((offset, dict(id=str(offset), cursor=hashlib.sha256(f'{offset}:{text}'.encode()).hexdigest(), role=role, input_hash=input_hash(text) if role=='user' else None, text=text[:16000], truncated=len(text)>16000, timestamp=record.get('timestamp', ''))))
                continue
            else: continue
        else:
            if offset in local_commands:
                local=local_commands[offset];text=local['text'];messages.append((offset,dict(id=str(offset),cursor=hashlib.sha256(f'{offset}:{text}'.encode()).hexdigest(),role=local['role'],text=text[:16000],kind=local['kind'],truncated=len(text)>16000,timestamp=record.get('timestamp',''))));continue
            if offset in consumed:
                role,text='user',consumed[offset];payload={'content':text}
            else:
                if record.get('type') not in ('user', 'assistant') or record.get('isMeta') or record.get('isSidechain') or claude_internal_user(record): continue
                payload = record.get('message', {})
                if not isinstance(payload, dict): continue
                role, text = payload.get('role'), message_text(payload.get('content'))
        if role not in ('user', 'assistant') or not text.strip(): continue
        messages.append((offset, dict(id=str(offset), cursor=hashlib.sha256(f'{offset}:{text}'.encode()).hexdigest(), role=role, input_hash=native_input_hash(text,kind) if role=='user' else None, text=text[:16000], truncated=len(text)>16000, order=message_order(payload.get('content')), timestamp=record.get('timestamp', ''))))
    if not messages: messages = events
    page = messages[-100:]
    budget = 512000
    for index, (_, message) in enumerate(page):
        original = len(message['text'])
        allowance = budget // (len(page) - index)
        message['text'] = message['text'][:allowance]
        message['truncated'] = message['truncated'] or original > allowance
        budget -= len(message['text'])
    cursor = page[0][0] if len(messages) > 100 else records[0][0] if start and records else start
    activities, activity_limited = history_activities(records, kind, page[0][0] if len(messages)>100 else 0) if include_activity else ([],False)
    if activity_limited and not page: cursor=activities[0]['position']
    return dict(messages=[m for _, m in page],commands=command_receipts, activities=activities, activity_limited=activity_limited, older_cursor=cursor if cursor > 0 else None,
                limited=start > 0 or len(messages) > 100 or activity_limited)

def transcript_version(chosen):
    info = os.stat(chosen['path'])
    version = hashlib.sha256(f"{chosen['id']}:{info.st_dev}:{info.st_ino}:{info.st_size}:{info.st_mtime_ns}".encode()).hexdigest()
    if isinstance(chosen.get('leaf_id'),dict) and 'goose_session'in chosen['leaf_id']:
        try:
            wal=os.stat(chosen['path']+'-wal');version=hashlib.sha256(f'{version}:{wal.st_dev}:{wal.st_ino}:{wal.st_size}:{wal.st_mtime_ns}'.encode()).hexdigest()
        except FileNotFoundError:pass
    if 'leaf_id' in chosen: version=hashlib.sha256((version+':'+json.dumps(chosen['leaf_id'])).encode()).hexdigest()
    return info, version

def observed_token_metrics(request, observation, chosen, association):
    if observation['kind']=='goose':return None
    code=request.get('_token_code')
    if not isinstance(code,str) or not chosen:return None
    try:
        namespace={};exec(code,namespace)
        return namespace['collect'](chosen['path'],observation['kind'],chosen['id'],observation.get('identity'),association,request.get('_token_cursor'),chosen.get('leaf_id',False),pi_home(observation)/'models.json' if observation['kind']=='pi' and chosen.get('linked') and association=='process' else None)
    except (OSError,ValueError,TypeError,KeyError,RuntimeError):return None

def answered_inputs(chosen, info, page):
    # Pair by transcript order, never by text, mtime, or a change to Ready.
    if not chosen.get('linked'): return []
    anchors=[]
    pending=None
    for message in page.get('messages', []):
        if message['role']=='user':
            pending=message['id'] if message.get('input_hash') else None
        elif message['role']=='assistant' and pending is not None:
            anchors.append([chosen['id'],info.st_dev,info.st_ino,int(pending)])
            pending=None
    return anchors[-8:]

def progress_note(message):
    # Advisory only. Short prospective last sentences, never quoted code or questions.
    text=message.get('text','').strip()
    if not text or len(text)>800 or message.get('truncated') or text.endswith('?'): return False
    tail=re.split(r'(?:[.!]\s+|\n+)',text)[-1].strip()
    return bool(re.match(r"(?i)^(?:now (?:building|checking|running|investigating|preparing|testing|reviewing)|let me (?:see|check|verify|try|inspect|run)|i['’]ll (?:now |next )?(?:check|build|run|inspect|test|verify))\b",tail))

def reply_input(chosen, info, page):
    # Anchor the latest reply, never a trailing queued user message or a
    # previous answer when the current turn is missing its parent.
    if not chosen.get('linked'): return None
    messages=page['messages']
    i=next((i for i in reversed(range(len(messages))) if messages[i]['role']=='assistant'),None)
    if i is None: return None
    for j in reversed(range(i)):
        m=messages[j]
        if m['role']!='user': continue
        # A run of consecutive inputs can mix senders in one answer.
        if not m.get('input_hash') or (j and messages[j-1]['role']=='user'): return None
        return dict(device=info.st_dev,inode=info.st_ino,position=int(m['id']),
                    digest=m['input_hash'],unfinished=i==len(messages)-1 and progress_note(messages[i]),first=j==0 and not page.get('older_cursor') and not page.get('limited'))
    return None

def reply_observation(chosen, kind, known_version=None, page=None):
    if not chosen: return None
    info, version = transcript_version(chosen)
    result = dict(conversation=chosen['id'], version=version, cursor=None, unchanged=False, mtime_ns=info.st_mtime_ns, position=0)
    if version == known_version:
        result['unchanged'] = True
        return result
    page = history(chosen['path'], kind, active_leaf=chosen.get('leaf_id',False), include_activity=False) if page is None else page
    if chosen.get('linked') and page.get('_interrupted'): result['_interrupted']=page['_interrupted']
    result['_answered']=answered_inputs(chosen,info,page)
    result['_reply_input']=reply_input(chosen,info,page)
    latest = next((m for m in reversed(page['messages']) if m['role'] == 'assistant'), None)
    if latest:
        if chosen.get('linked') and 'cc_wake_preview' in globals():
            result['_preview']=cc_wake_preview(latest)
        result['position'] = int(latest['id'])
        result['cursor'] = hashlib.sha256(f"{info.st_dev}:{info.st_ino}:{latest['cursor']}".encode()).hexdigest()
    return result

def project_directory(value):
    if not isinstance(value, str) or not value or len(value) > 4096 or any(ord(c) < 32 for c in value):
        fail(400, 'Invalid project directory')
    path = Path(os.path.expanduser(value))
    if not path.is_absolute(): fail(400, 'Use an absolute directory or ~/path')
    try: path = path.resolve(strict=True)
    except OSError: fail(404, 'Project directory not found')
    if not path.is_dir() or not os.access(path, os.R_OK | os.X_OK): fail(400, 'Project directory is unavailable')
    info=path.stat()
    return str(path), f'{info.st_dev}:{info.st_ino}'

def python_venv(project, value):
    if value is None or value == '': return None, None
    if not isinstance(value,str) or len(value.encode())>4096 or any(ord(c)<32 or 127<=ord(c)<160 for c in value):
        fail(400,'Python venv must be a literal directory path')
    try:
        root=Path(value).expanduser()
        if not root.is_absolute(): root=Path(project)/root
        root=root.resolve(strict=True)
        cfg=root/'pyvenv.cfg'; binary=root/'bin'/'python'
        if not root.is_dir() or not cfg.is_file() or cfg.stat().st_size>65536 or not binary.is_file() or not os.access(binary,os.X_OK):
            fail(400,'Python venv needs pyvenv.cfg and an executable bin/python')
        identities=[]
        for item in (root,root/'bin',cfg,binary):
            info=item.stat();identities.append([str(item.resolve()),info.st_dev,info.st_ino,info.st_mtime_ns,info.st_size])
        return str(root), hashlib.sha256(json.dumps(identities).encode()).hexdigest()
    except (OSError,ValueError,RuntimeError): fail(400,'Python venv is unavailable; check its directory')

def launch_executable(kind):
    if kind not in ('codex', 'claude', 'pi','goose'): fail(400, 'Choose Codex, Claude, pi or Goose')
    search = os.environ.get('PATH', '') + os.pathsep + str(Path.home()/'.local/bin') + os.pathsep + str(Path.home()/'.cargo/bin') + ':/usr/local/bin'
    executable=shutil.which(kind, path=search)
    if not executable: fail(404, f'{kind} is not installed on this machine or is not executable')
    executable=os.path.abspath(executable)
    info=os.stat(executable)
    return executable, f'{info.st_dev}:{info.st_ino}:{info.st_size}:{info.st_mtime_ns}', search

def launch_candidates(path, kind):
    observation=dict(kind=kind,cwd=path,env={k:os.environ[k] for k in ('CODEX_HOME','CLAUDE_CONFIG_DIR','PI_CODING_AGENT_DIR','PI_CODING_AGENT_SESSION_DIR','GOOSE_PATH_ROOT','XDG_DATA_HOME') if k in os.environ},base=None,args=[])
    return conversations(observation)

def active_launch_sessions(request, kind):
    # Process evidence only. An unrelated project transcript is never "active".
    active=set()
    current_goose_db=str(goose_database(dict(env=os.environ)).resolve())if kind=='goose'else None
    try:
        rows=tmux(request,'list-panes','-a','-F','#{session_id}\t#{window_id}\t#{pane_id}\t#{pane_current_command}\t#{pane_dead}\t#{@cc_launch}').splitlines()
    except Failure: return active
    goose_panes=None
    if kind=='goose':
        found=discover_agents(request)
        if found.get('limited')or len(rows)>256:fail(413,'Active Goose discovery exceeded its bound; no resume was prepared')
        goose_panes={item['pane']for item in found['agents']if item['provider']=='goose'}
    seen=set()
    for row in rows[:256]:
        fields=row.split('\t')
        if len(fields)!=6 or fields[2] in seen: continue
        try:
            metadata=json.loads(fields[5])
            if fields[4]=='0' and metadata.get('provider')==kind and metadata.get('pane')==fields[2] and metadata.get('conversation')and(kind!='goose'or metadata.get('goose_database')==current_goose_db):
                active.add(metadata['conversation'])
        except (ValueError,AttributeError): pass
        if (goose_panes is not None and fields[2]not in goose_panes)or(goose_panes is None and kind not in fields[3].lower()): continue
        seen.add(fields[2])
        if len(seen)>64: break
        try:
            observed=observe(dict(request,session=fields[0],window=fields[1],pane=fields[2]))
            if observed['kind']!=kind:continue
            active.update(c['session']for c in conversations(observed)if c.get('linked')and c['path']==current_goose_db) if kind=='goose'else active.update(process_sessions(observed,provider_home(observed)))
            if kind=='goose':continue
            args=observed['args']
            for i, arg in enumerate(args[:-1]):
                if arg in ('resume','--resume','--session-id','-r') and re.fullmatch(r'[0-9a-fA-F-]{36}',args[i+1]): active.add(args[i+1])
        except (Failure,OSError): continue
    return active

def launch_title(candidate, kind):
    if kind=='goose':return candidate.get('title')or'Goose conversation'
    for record in head_records(candidate['path']):
        if record.get('isMeta') or record.get('isSidechain') or (kind=='claude' and claude_internal_user(record)): continue
        if kind=='codex':
            if record.get('type')!='response_item': continue
            message=record.get('payload',{})
            if codex_internal_user(message): continue
        elif kind=='pi':
            if record.get('type')!='message': continue
            message=record.get('message',{})
        else:
            if record.get('type')!='user': continue
            message=record.get('message',{})
        if message.get('role')!='user': continue
        content=message.get('content',[])
        if isinstance(content,str): text=content
        elif isinstance(content,list): text=' '.join(c.get('text','') for c in content if isinstance(c,dict) and c.get('type') in ('text','input_text'))
        else: continue
        if text.strip(): return ' '.join(text.split())[:160]
    return 'Conversation'

def launch_model(value):
    if value is None or value == '': return None
    if not isinstance(value,str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._:/@+\[\]-]{0,199}',value):
        fail(400,'Model must be a name or alias of at most 200 characters, without spaces or CLI flags')
    return value

def launch_approval_policy(kind, value):
    if value is None or value == '' or value == 'default': return None
    if kind != 'codex' or value != 'approve-for-me':
        fail(400, 'Approval policy must be default or approve-for-me for Codex')
    return value

def codex_launch_flags(executable, approval_policy):
    # Probe the exact prepared executable; never silently downgrade a requested policy.
    try:
        result=subprocess.run([executable,'--help'],cwd=str(Path.home()),stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=2)
        help_text=result.stdout[:256*1024] if result.returncode==0 else b''
    except (OSError,subprocess.SubprocessError): help_text=b''
    supported=lambda flag: re.search(rb'(?<![\w-])'+re.escape(flag)+rb'(?![\w-])',help_text) is not None
    if approval_policy and not supported(b'--approve-for-me'):
        fail(400, 'Installed Codex does not advertise --approve-for-me; update Codex or explicitly choose harness default')
    return (['--no-daemon'] if supported(b'--no-daemon') else []) + (['--approve-for-me'] if approval_policy else [])

def launch_pre_trust(kind,value):
    if value is None:value=False
    if not isinstance(value,bool):fail(400,'pre_trust must be a boolean')
    if value and kind not in ('codex','claude'):fail(400,'Per-launch folder trust is supported only for Claude and Codex')
    return value

def launch_destination(request):
    session=request.get('target_session')
    name=request.get('target_session_name')
    if name is not None:
        if session:fail(400,'Choose target_session or target_session_name, not both')
        if not isinstance(name,str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]{0,63}',name) or name.startswith('cc-view-'):fail(400,'Session name must be 1-64 ASCII letters, digits, underscores or hyphens, beginning with a letter or digit; cc-view- is reserved')
        rows=tmux(request,'list-sessions','-F','#{session_id}\t#{session_name}',allow_empty=True).splitlines()
        if len(rows)>1024:fail(409,'Too many tmux sessions to resolve a named destination')
        matches=[row.split('\t',1)[0] for row in rows if row.split('\t',1)[-1]==name]
        if not matches:return None,'absent:'+name
        if len(matches)!=1:fail(409,'Ambiguous named tmux destination')
        session=matches[0]
    if session is None or session=='':return None,None
    if not isinstance(session,str) or not re.fullmatch(r'\$[0-9]+',session):fail(400,'Choose an existing tmux session by its stable ID')
    fields=tmux(request,'display-message','-p','-t',session+':','#{session_id}\t#{session_created}\t#{pid}\t#{start_time}\t#{session_name}').rstrip('\n').split('\t',4)
    if len(fields)!=5 or fields[0]!=session or fields[4].startswith('cc-view-') or (name is not None and fields[4]!=name):fail(409,'The selected tmux session is unavailable; choose a session again')
    try:
        base,start,_=proc(int(fields[2]));server=Path('/proc/sys/kernel/random/boot_id').read_text().strip()+':'+start
    except (OSError,ValueError):server=fields[3]
    identity=hashlib.sha256(json.dumps([fields[:4],server]).encode()).hexdigest()
    return session,identity

def launch_label(value, limit, label):
    if value is None or value == '':return None
    if not isinstance(value,str):fail(400,'Invalid '+label)
    value=value.strip()
    if len(value.encode('utf-8'))>limit or any(ord(c)<32 or 127<=ord(c)<160 for c in value):fail(400,label+' is too long or contains control characters')
    return value or None

def launch_options(request):
    target_session,destination_identity=launch_destination(request)
    model=launch_model(request.get('model'))
    window_name=launch_label(request.get('window_name'),120,'Window name')
    card_name=launch_label(request.get('card_name'),240,'Agent card name')
    path,identity=project_directory(request.get('path'))
    kind=request.get('provider')
    defaults=request.get('project_venvs') or {}
    value=request.get('python_venv')
    if value is None: value=defaults.get(path)
    venv,venv_identity=python_venv(path,value)
    executable,executable_identity,_=launch_executable(kind)
    approval_policy=launch_approval_policy(kind,request.get('approval_policy'))
    if approval_policy: codex_launch_flags(executable,approval_policy)
    pre_trust=launch_pre_trust(kind,request.get('pre_trust'))
    active=active_launch_sessions(request,kind)
    candidates=[]
    for candidate in launch_candidates(path,kind):
        session=candidate.get('session','')
        if not isinstance(session,str) or not (goose_session_id(session)if kind=='goose'else re.fullmatch(r'[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}',session)): continue
        candidates.append(dict(id=candidate['id'],session=session,timestamp=candidate['timestamp'],title=launch_title(candidate,kind),active=session in active))
    return dict(pre_trust=pre_trust,python_venv=venv,venv_identity=venv_identity,project=path,directory_identity=identity,provider=kind,model=model,approval_policy=approval_policy,executable=executable,executable_identity=executable_identity,conversations=candidates,target_session_name=request.get('target_session_name'),target_session=target_session,destination_identity=destination_identity,window_name=window_name,card_name=card_name)

def launch_status(request):
    identifier=request.get('launch_id','')
    if not isinstance(identifier,str) or not re.fullmatch(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}',identifier): fail(400,'Invalid launch identity')
    name='cc-agent-'+identifier
    try:
        rows=tmux(request,'list-panes','-a','-F','#{session_id}\t#{window_id}\t#{pane_id}\t#{pane_dead}\t#{pane_current_command}\t#{s/[\x01-\x1f\x7f]/?/:session_name}\t#{s/[\x01-\x1f\x7f]/?/:window_name}\t#{@cc_launch}').splitlines()
    except Failure:return dict(found=False,launch_id=identifier)
    matches=[];incomplete=False;moved=False
    for raw in rows[:4096]:
        fields=raw.split('\t',7)
        if len(fields)!=8 or fields[5].startswith('cc-view-'):continue
        try:meta=json.loads(fields[7])
        except (ValueError,TypeError):meta={}
        if meta.get('launch_id')==identifier:
            if fields[0]==meta.get('session') and fields[1]==meta.get('window') and fields[2]==meta.get('pane'):matches.append((fields,meta))
            else:moved=True
        elif fields[5]==name or fields[6]==name:incomplete=True
    if not matches:
        if moved or len(rows)>4096:fail(409,'Original launch target moved or discovery exceeded its limit; inspect it before launching again')
        if incomplete:fail(409,'Launch setup is incomplete; inspect the new session/window before launching again')
        return dict(found=False,launch_id=identifier)
    if len(matches)!=1:fail(409,'Launch identity is ambiguous; inspect its session/window')
    fields,metadata=matches[0];row=fields[:5];session_id=row[0]
    kind=metadata['provider']
    association={}
    if row[3]=='0' and (kind=='pi' or metadata.get('named_card') or ((kind=='goose' or metadata.get('ticket') or metadata.get('pre_trust')) and kind in row[4].lower())):
        try:
            observed=observe(dict(request,session=row[0],window=row[1],pane=row[2]))
            if (observed.get('identity') and observed['kind']==kind and observed['env'].get('CC_LAUNCH_ID')==identifier
                    and not observed['env'].get('CC_RESTART_ID') and not observed['env'].get('CC_MODE_SWITCH_ID')):
                association['identity']=observed['identity']
                linked=[c for c in conversations(observed) if c.get('linked')]
                if len(linked)==1:
                    association['conversation']=linked[0].get('session')
                    association['verified_conversation']=dict(session=linked[0]['session'],candidate_id=linked[0]['id'])
            else:association['replacement']=True
        except (Failure,OSError): pass
    if metadata.get('conversation'):association.setdefault('conversation',metadata['conversation'])
    return dict(found=True,launch_id=identifier,session=row[0],window=row[1],pane=row[2],
                session_name=fields[5],target_session_name=metadata.get('target_session_name'),destination=metadata.get('destination','session'),project=metadata['project'],folder_trust=folder_trust(observed) if 'observed' in locals() and observed.get('identity') else None,provider=kind,model=metadata.get('model'),python_venv=metadata.get('python_venv'),pre_trust=bool(metadata.get('pre_trust')),approval_policy=metadata.get('approval_policy'),
                running=row[3]=='0' and kind in row[4].lower(),exited=row[3]=='1',
                context=tmux(request,'capture-pane','-p','-t',row[2],'-S','0')[-12000:],**association)

def respawn_launch(request, pane, directory, environment, command):
    # tmux sets PATH from its spawning client after applying -e overrides.
    # Apply the literal venv environment after tmux, without a shell/script.
    values=dict(environment[i+1].split('=',1) for i in range(0,len(environment),2) if '=' in environment[i+1])
    if values.get('VIRTUAL_ENV'):
        command=['/usr/bin/env','PATH='+values['PATH'],'VIRTUAL_ENV='+values['VIRTUAL_ENV'],'PYTHONHOME=',*command]
    # tmux's protocol rejects large argv messages. A private one-shot argv file
    # keeps long prompts literal without typing terminal input or shell quoting.
    if sum(len(arg.encode())+1 for arg in environment+command) <= 6000:
        return tmux(request,'respawn-pane','-k','-t',pane,'-c',directory,*environment,*command)
    import tempfile
    fd, filename = tempfile.mkstemp(prefix='cc-launch-argv-',suffix='.json')
    try:
        with os.fdopen(fd,'w') as source: json.dump(command,source,ensure_ascii=False)
        loader = ("import os,sys,json,stat\n"
                  "fd=os.open(sys.argv[1],os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)\n"
                  "info=os.fstat(fd)\n"
                  "if not (stat.S_ISREG(info.st_mode) and info.st_uid==os.geteuid() and not info.st_mode&0o077 and info.st_size<=163840): raise RuntimeError('Invalid private launch handoff')\n"
                  "with os.fdopen(fd,'rb') as source: argv=json.load(source)\n"
                  "if not (isinstance(argv,list) and argv and all(isinstance(a,str) for a in argv)): raise RuntimeError('Invalid launch arguments')\n"
                  "os.unlink(sys.argv[1])\n"
                  "os.execv(argv[0],argv)\n")
        return tmux(request,'respawn-pane','-k','-t',pane,'-c',directory,*environment,sys.executable,'-c',loader,filename)
    except BaseException:
        try: os.unlink(filename)
        except FileNotFoundError: pass
        raise


def launch_agent(request):
    # Validate everything before creating a new, uniquely named session.
    identifier=request.get('launch_id','')
    existing=launch_status(request)
    if existing['found']: fail(409,'This launch already exists; check its status instead of retrying')
    target_session,destination_identity=launch_destination(dict(request,target_session=None) if request.get('target_session_name') is not None else request)
    if destination_identity!=request.get('destination_identity'):fail(409,'The selected tmux session changed; prepare the launch again')
    path,identity=project_directory(request.get('project'))
    kind=request.get('provider')
    executable,executable_identity,search=launch_executable(kind)
    if identity!=request.get('directory_identity') or path!=request.get('project'): fail(409,'Project directory changed; prepare it again')
    if executable!=request.get('executable') or executable_identity!=request.get('executable_identity'): fail(409,'Agent installation changed; prepare again')
    venv,venv_identity=python_venv(path,request.get('python_venv'))
    if venv_identity!=request.get('venv_identity'): fail(409,'Python venv changed; prepare the launch again')
    if venv: search=str(Path(venv)/'bin')+os.pathsep+search
    model=launch_model(request.get('model'))
    command=[executable]
    if kind=='goose':command+=['run','--interactive']if request.get('initial_prompt')is not None else['session']
    approval_policy=launch_approval_policy(kind,request.get('approval_policy'))
    if kind=='codex': command += codex_launch_flags(executable,approval_policy)
    pre_trust=launch_pre_trust(kind,request.get('pre_trust'))
    selected=request.get('conversation')
    if selected:
        allowed=next((c for c in request.get('conversations',[]) if c['id']==selected and not c['active']),None)
        chosen=next((c for c in launch_candidates(path,kind) if c['id']==selected),None)
        if not allowed or not chosen or chosen['session']!=allowed['session']: fail(409,'Conversation changed or is unavailable for this project')
        if chosen['session'] in active_launch_sessions(request,kind): fail(409,'This conversation already has a running agent; open it in AI Queue')
        command += ['--resume','--session-id',chosen['session']] if kind=='goose' else ['resume',chosen['session']] if kind=='codex' else ['--session',chosen['path']] if kind=='pi' else ['--resume',chosen['session']]
    elif kind=='claude': command += ['--session-id',identifier]
    elif kind=='goose':command+=['--name','cc-'+identifier]
    if model is not None: command += ['--model',model]
    initial=request.get('initial_prompt')
    if initial is not None:
        if selected or not isinstance(initial,str) or not initial.strip() or len(initial.encode('utf-8'))>24000 or '\0' in initial: fail(400,'Invalid initial ticket prompt')
        # Positional literal input; never shell code or simulated terminal typing.
        command += ['--text='+initial] if kind=='goose' else ['--',initial]
    name='cc-agent-'+identifier
    window_name=launch_label(request.get('window_name'),120,'Window name')
    card_name=launch_label(request.get('card_name'),240,'Agent card name')
    # A harmless placeholder lets us enable remain-on-exit before executing the
    # CLI. Never respawn or resize an existing user pane.
    if target_session:
        row=tmux(request,'new-window','-d','-P','-F','#{session_id}\t#{window_id}\t#{pane_id}','-t',target_session+':','-n',name,'-c',path,'/bin/sleep','86400').strip().split('\t')
    else:
        row=tmux(request,'new-session','-d','-P','-F','#{session_id}\t#{window_id}\t#{pane_id}','-s',request.get('target_session_name') or name,'-n',name if request.get('target_session_name') else kind,'-c',path,'-x','120','-y','36','/bin/sleep','86400').strip().split('\t')
    if len(row)!=3: fail(502,'Launch state uncertain; check the launch before trying again')
    try:
        metadata=json.dumps(dict(named_card=bool(card_name),goose_database=str(goose_database(dict(env=os.environ)).resolve())if kind=='goose'else None,launch_id=identifier,project=path,python_venv=venv,provider=kind,model=model,pre_trust=pre_trust,approval_policy=approval_policy,session=row[0],window=row[1],pane=row[2],conversation=chosen['session'] if selected else identifier if kind=='claude' else None,ticket=initial is not None,target_session_name=request.get('target_session_name'),destination='window' if target_session else 'session'))
        tmux(request,'set-option','-w','-t',row[1],'@cc_launch',metadata)
        if not target_session:tmux(request,'set-option','-t',row[0],'@cc_launch',metadata)
        else:tmux(request,'rename-window','-t',row[1],kind+'-'+identifier[:8])
        if window_name:
            tmux(request,'rename-window','-t',row[1],window_name)
            tmux(request,'set-option','-w','-t',row[1],'automatic-rename','off')
        tmux(request,'set-option','-w','-t',row[1],'remain-on-exit','on')
        environment=['-e','PATH='+search,'-e','CC_LAUNCH_ID='+identifier,'-e','VIRTUAL_ENV='+ (venv or '')]
        if card_name: environment += ['-e','CC_CARD_TARGET='+row[0]+':'+row[1]+'.'+row[2]]
        if venv: environment += ['-e','PYTHONHOME=']
        for key,default in (('CODEX_HOME','.codex'),('CLAUDE_CONFIG_DIR','.claude')):
            environment += ['-e',key+'='+os.environ.get(key,str(Path.home()/default))]
        for key in ('PI_CODING_AGENT_DIR','PI_CODING_AGENT_SESSION_DIR','GOOSE_PATH_ROOT','XDG_DATA_HOME'):
            if key in os.environ: environment += ['-e',key+'='+os.environ[key]]
        respawn_launch(request,row[2],path,environment,command)
    except (Failure,subprocess.SubprocessError): fail(502,'Launch setup or delivery uncertain; check the new session before trying again')
    if pre_trust:
        # Pin the original pane process while its CLI wrapper finishes exec/startup.
        native_pid=int(tmux(request,'display-message','-p','-t',row[2],'#{pane_pid}').strip())
        _,native_start,_=proc(native_pid)
        for _ in range(20):
            current_pid=int(tmux(request,'display-message','-p','-t',row[2],'#{pane_pid}').strip())
            if current_pid!=native_pid or proc(native_pid)[1]!=native_start:fail(409,'Original launch process changed; pre-trust stopped')
            status=launch_status(request)
            if status.get('identity'):return status
            time.sleep(.1)
    return launch_status(request)

def restart_plan(request, observation):
    if not observation.get('identity') or observation['identity'] != request.get('identity'):
        fail(409, 'Agent process changed; no restart was attempted')
    linked = [c for c in conversations(observation) if c.get('linked')]
    if len(linked) != 1: fail(409, 'Restart requires one verified process-linked conversation')
    chosen = linked[0]
    session = chosen.get('session')
    kind = observation['kind']
    if kind=='goose' and not goose_session_id(session):fail(409,'Invalid Goose resume identity')
    if kind!='goose' and (not isinstance(session,str) or not re.fullmatch(r'[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}',session)):
        fail(409, 'The active conversation has no supported resume identity')
    kind = observation['kind']
    executable, executable_identity, search = launch_executable(kind)
    project, directory_identity = project_directory(observation['cwd'])
    command = [executable]
    if kind == 'codex':
        try:
            result=subprocess.run([executable,'--help'],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=2)
            if result.returncode==0 and b'--no-daemon' in result.stdout[:256*1024]: command += ['--no-daemon']
        except (OSError,subprocess.SubprocessError): pass
    command += ['session','--resume','--session-id',session] if kind=='goose' else ['resume',session] if kind=='codex' else ['--session',chosen['path']] if kind=='pi' else ['--resume',session]
    model=launch_model(request.get('model'))
    if model is not None:command += ['--model',model]
    info=os.stat(chosen['path'])
    environment={key:value for key,value in observation['env'].items() if key in ('GOOSE_PATH_ROOT','XDG_DATA_HOME','VIRTUAL_ENV','CODEX_HOME','CLAUDE_CONFIG_DIR','PI_CODING_AGENT_DIR','PI_CODING_AGENT_SESSION_DIR')}
    venv,venv_identity=python_venv(project,observation['env'].get('VIRTUAL_ENV'))
    if venv: search=str(Path(venv)/'bin')+os.pathsep+search
    environment['VIRTUAL_ENV']=venv or ''
    if venv: environment['PYTHONHOME']=''
    environment['PATH']=search
    return dict(python_venv=venv,venv_identity=venv_identity,identity=observation['identity'],provider=kind,session=session,conversation=chosen['id'],
                path=chosen['path'],project=project,directory_identity=directory_identity,
                executable_identity=executable_identity,command=command,environment=environment,
                log_device=info.st_dev,log_inode=info.st_ino)


def restart_agent(request, observation):
    plan=request.get('plan')
    if not isinstance(plan,dict) or restart_plan(request,observation)!=plan:
        fail(409,'Agent, conversation, directory or installation changed. Review a fresh restart.')
    identifier=request.get('restart_id','')
    if not isinstance(identifier,str) or not re.fullmatch(r'[0-9a-f-]{36}',identifier): fail(400,'Invalid restart identity')
    # The backend persisted this attempt before IO. The pane marker is additional
    # evidence for recovery; it never authorizes a second respawn.
    marker=json.dumps(dict(id=identifier,old=plan['identity']),sort_keys=True)
    tmux(request,'set-option','-p','-t',observation['target'],'@cc_restart',marker)
    tmux(request,'set-option','-p','-t',observation['target'],'remain-on-exit','on')
    fresh=observe(request)
    if fresh.get('identity')!=plan['identity'] or restart_plan(request,fresh)!=plan:
        fail(409,'The agent changed immediately before restart; inspect the pane')
    environment=[]
    for key,value in {**plan['environment'],'CC_RESTART_ID':identifier}.items(): environment += ['-e',key+'='+value]
    respawn_launch(request,observation['target'],plan['project'],environment,plan['command'])
    return dict(state='checking')


def restart_status(request):
    plan=request.get('plan',{});identifier=request.get('restart_id')
    try: observation=observe(request)
    except Failure: return dict(state='checking',note='The resumed CLI is not yet observable; inspect the pane if it exited.')
    if observation['identity']==plan.get('identity'): return dict(state='checking',note='Original process is still present; this restart will not be retried.')
    if (observation.get('env',{}).get('CC_RESTART_ID')!=identifier
        or observation['kind']!=plan.get('provider') or observation['cwd']!=plan.get('project')):
        fail(409,'A different process occupies this pane; restart settings were not transferred')
    marker=tmux(request,'show-options','-p','-v','-t',observation['target'],'@cc_restart').strip()
    try: marker=json.loads(marker)
    except ValueError: fail(409,'Restart evidence is unavailable; inspect the pane')
    if marker!=dict(id=identifier,old=plan.get('identity')): fail(409,'Restart marker changed; inspect the pane')
    linked=[c for c in conversations(observation) if c.get('linked')]
    if len(linked)!=1 or linked[0]['session']!=plan.get('session') or linked[0]['id']!=plan.get('conversation'):
        return dict(state='checking',note='Waiting for the exact resumed conversation to become process-linked.')
    return dict(state='complete',instance=observation['identity'])


def check_schedule_close(request, observation):
    guard=request['scheduled']
    def held():
        fail(409,'Scheduled agent is no longer safe to close')
    def idle(obs, candidates):
        env=obs['env']
        if (obs['identity']!=request['identity'] or not guard.get('launch')
                or env.get('CC_LAUNCH_ID')!=guard['launch'] or env.get('CC_RESTART_ID')
                or env.get('CC_MODE_SWITCH_ID') or obs['in_mode'] or native_input_dialog(obs)
                or provider_activity(obs,candidates)['state']!='ready' or (request['action']!='schedule_report' and not wake_editor_empty(obs))):
            held()
    candidates=conversations(observation)
    idle(observation,candidates)
    linked=[c for c in candidates if c.get('linked')]
    if len(linked)!=1 or linked[0]['id']!=guard['conversation']:held()
    chosen=linked[0]
    version=transcript_version(chosen)[1]
    page=history(chosen['path'],observation['kind'],active_leaf=chosen.get('leaf_id',False),include_activity=False)
    if not page['messages'] or page['messages'][-1]['role']!='assistant':held()
    reply=reply_observation(chosen,observation['kind'],page=page)
    if not reply.get('cursor') or reply['cursor']!=guard['cursor']:held()
    if request['action']=='schedule_report':
        last=page['messages'][-1]
        text=last.get('text')
        if not isinstance(text,str) or not text.strip() or transcript_version(chosen)[1]!=version:held()
        return dict(text=text[:16000],truncated=bool(last.get('truncated')) or len(text)>16000,
                    native_session=chosen.get('session'),cursor=reply['cursor'],conversation=chosen['id'])
    tasks=observed_background_tasks(observation,chosen)
    if tasks and (tasks['unavailable'] or tasks['limited'] or any(t['state'] not in ('completed','failed','cancelled') for t in tasks['tasks'])):held()
    # Fail closed even for an attached viewer, additional pane or a link to another session.
    rows=tmux(request,'list-panes','-a','-F','#{session_id}\t#{window_id}\t#{pane_id}\t#{session_attached}\t#{session_name}\t#{@cc_launch}').splitlines()
    match=[r.split('\t',5) for r in rows if r.split('\t')[1:2]==[request['window']]]
    if len(match)!=1 or match[0][:5]!=[request['session'],request['window'],request['pane'],'0','cc-agent-'+guard['launch']]:held()
    meta=json.loads(match[0][5])
    if (meta.get('launch_id')!=guard['launch'] or meta.get('destination')!='session'
            or any(meta.get(k)!=request[k] for k in ('session','window','pane'))):held()
    fresh=observe(request)
    current=conversations(fresh)
    still=[c for c in current if c.get('linked')]
    if len(still)!=1 or still[0]['id']!=guard['conversation'] or transcript_version(still[0])[1]!=version:held()
    idle(fresh,current)


def card_launch(observation):
    env=observation.get('env',{})
    if (observation.get('identity') and env.get('CC_CARD_TARGET')==observation.get('target')
            and not env.get('CC_RESTART_ID') and not env.get('CC_MODE_SWITCH_ID')):
        return env.get('CC_LAUNCH_ID')

def execute(request):
    if request.get('action') == 'discover_agents': return discover_agents(request)
    if request.get('action') == 'launch_options': return launch_options(request)
    if request.get('action') == 'launch_status': return launch_status(request)
    if request.get('action') == 'launch': return launch_agent(request)
    if request.get('action') == 'restart_status': return restart_status(request)
    observation = observe(request)
    if request.get('action') == 'folder_trust_answer':return answer_folder_trust(request,observation)
    if request.get('action') == 'restart_prepare': return restart_plan(request, observation)
    if request.get('action') == 'restart_agent': return restart_agent(request, observation)
    if request.get('action')=='schedule_report':return check_schedule_close(request,observation)
    if request.get('action') in ('close_agent','check_schedule_close'):
        if not observation.get('identity') or observation['identity'] != request.get('identity'):
            fail(409,'Agent process changed; no window was closed')
        if request.get('action')=='check_schedule_close' or 'scheduled' in request:
            check_schedule_close(request,observation)
            if request.get('action')=='check_schedule_close':return dict(verified=True)
        try:
            tmux(request,'kill-window','-t',request['session']+':'+request['window'])
        except (Failure,subprocess.SubprocessError):
            fail(502,'Close outcome is uncertain. Check agents before taking another action; this close will not be retried')
        return dict(closed=True)
    if request.get('action') == 'question_answer':
        namespace=dict(globals())
        exec(request['_question_code'],namespace)
        return namespace['answer_question'](request,observation)
    if request.get('action') == 'approval':
        detect = claude_survey if request.get('approval_id','').startswith('survey:') else approval_menu
        menu = detect(observation)
        if (not menu or observation['identity'] != request.get('identity')
                or observation['screen'] != request.get('screen') or menu['id'] != request.get('approval_id')):
            fail(409, 'Approval or agent changed; no decision was sent. Refresh and review.')
        choice = next((c for c in menu['choices'] if c['id'] == request.get('choice')), None)
        if not choice:
            fail(400, 'Unsupported approval choice')
        fresh = observe(request)
        if (fresh['identity'] != observation['identity'] or fresh['screen'] != observation['screen']
                or detect(fresh) != menu):
            fail(409, 'Approval or agent changed; no decision was sent. Refresh and review.')
        try:
            if choice['key'] == 'esc':
                tmux(request, 'send-keys', '-t', fresh['target'], 'Escape')
            else:
                tmux(request, 'send-keys', '-t', fresh['target'], '-l', choice['key'])
        except (Failure, subprocess.SubprocessError):
            fail(502, 'Decision delivery uncertain. Check the agent before responding again.')
        return dict(submitted=True)
    if request.get('action') == 'status':
        candidates = conversations(observation)
        linked = [c for c in candidates if c['linked']]
        chosen = linked[0] if len(linked) == 1 else next((c for c in candidates if c['id'] == request.get('conversation')), None)
        if not chosen and len(candidates) == 1 and not observation['env'].get('CC_LAUNCH_ID'): chosen = candidates[0]
        env=observation.get('env',{})
        original=env.get('CC_LAUNCH_ID') if not env.get('CC_RESTART_ID') and not env.get('CC_MODE_SWITCH_ID') else None
        return dict(_card_launch=card_launch(observation),provider=observation["kind"],original_launch=original if original and re.fullmatch('[a-f0-9-]{36}',original) else None,runtime_seconds=observation.get('runtime_seconds'),instance=observation['identity'], context=observation['context'],
                    card_link=dict(provider=observation['kind'],session=chosen.get('session'),candidate_id=chosen.get('id')) if len(linked)==1 and observation.get('identity') else None,
                    _token_metrics=observed_token_metrics(request,observation,chosen if chosen and chosen.get('linked') else None,'process'),
                    reply=reply_observation(chosen, observation['kind'], request.get('known_reply_version')),
                    folder_trust=folder_trust(observation),activity=provider_activity(observation, candidates),background_tasks=observed_background_tasks(observation,chosen if len(linked)==1 and chosen is linked[0] else None))
    if request.get('action') == 'outbox_status':
        if request.get('identity') and observation['identity'] != request['identity']:
            fail(409, 'Agent process changed; queued messages were not sent')
        candidates=conversations(observation)
        linked=[candidate for candidate in candidates if candidate.get('linked')]
        chosen=linked[0] if len(linked)==1 else None
        result=dict(provider=observation['kind'],instance=observation['identity'], screen=observation['screen'], context=observation['context'],
                    activity=provider_activity(observation,candidates), log=None, users=[], pending_pi_session=None,pending_native_session=native_pending_session(observation,candidates),
                    pending_native_input_available=native_first_input_available(observation,candidates),
                    send_available=bool(observation['identity']) and not observation['in_mode'] and not folder_trust(observation) and not approval_menu(observation)
                        and not native_input_dialog(observation))
        state=active_message_state(observation)
        result['file_preview']=codex_file_preview(observation)
        if request.get("wake"):result["wake_editor_empty"]=wake_editor_empty(observation)
        result['goose_input_available']=observation['kind']=='goose' and goose_input_available(observation,candidates)
        result['input_guard']=observation['screen'] if result['pending_native_input_available'] or result['goose_input_available'] else message_input_guard(observation,state) if state else None
        if chosen:
            info=os.stat(chosen['path'])
            result['log']=goose_log(chosen) if observation['kind']=='goose' else dict(conversation=chosen['id'],device=info.st_dev,inode=info.st_ino,size=info.st_size)
            page=history(chosen['path'],observation['kind'],active_leaf=chosen.get('leaf_id',False),include_activity=False)
            result['users']=[dict(position=int(message['id']),digest=message.get('input_hash')) for message in page['messages'] if message['role']=='user' and message.get('input_hash')]
            result['_answered']=answered_inputs(chosen,info,page)
            result['commands']=page.get('commands',[])
            if observation['kind']=='pi': result['pi_session']=chosen['session']
            if observation['kind'] in ('codex','claude'): result['native_session']=chosen['session']
        else:
            result['pending_pi_session']=pi_pending_session(observation)
        return result
    if request.get('action') == 'send':
        if request.get('pending_native_session') and not request.get('require_active') and (native_pending_session(observation)!=request['pending_native_session'] or not native_first_input_available(observation)):
            fail(409,'Original empty session changed; no message was pasted')
        if codex_file_preview(observation):fail(409,'Close the Codex file preview before sending a message.')
        if native_input_dialog(observation): fail(409,'The native CLI is waiting for input in a dialog. Answer it in the terminal before sending a message.')
        if not observation['identity'] or observation['identity'] != request.get('identity'):
            fail(409, 'Agent process changed; refresh before sending')
        active=request.get('require_active') is True
        state=verify_active_message(request,observation) if active else None
        guard=message_input_guard(observation,state) if active else observation['screen']
        expected_guard=request.get('input_guard') if active else request.get('screen')
        if observation['in_mode']: fail(409,'Terminal is in copy mode; no message was pasted')
        # Busy Codex/Claude output can advance during the SSH round trip. The
        # verified process/conversation authorizes refreshing this observation;
        # a second exact fingerprint is still required immediately before paste.
        refresh_busy=bool(active and state['state']=='working' and observation['kind'] in ('codex','claude'))
        if not guard or not expected_guard or (guard!=expected_guard and not refresh_busy):
            if active: return dict(sent=False,deferred=True,not_sent=True)
            fail(409, 'Terminal changed; review the latest context before sending')
        text = request.get('text', '')
        if not isinstance(text, str) or not text.strip() or len(text.encode()) > 12000 or any(ord(c) < 32 and c not in '\n\t' or ord(c) == 127 for c in text):
            fail(400, 'Message must be 1–12000 UTF-8 bytes without control characters')
        if request.get('require_ready') and provider_activity(observation)['state'] != 'ready':
            fail(409, 'Agent is no longer Ready; no message was pasted')
        if provider_activity(observation)['state'] in ('approval','awaiting_trust'):
            fail(409, 'Pi is waiting for input. Respond in the terminal.' if observation['kind']=='pi' else 'Agent is awaiting approval. Respond in the terminal.')
        if observation['kind']=='pi' and re.match(r'^[\s\ufeff]*!',text):
            fail(400,"Pi treats leading ! as shell input. Start with FYI: to send it as chat.")
        buffer = 'cc-message-' + uuid.uuid4().hex
        try:
            tmux(request, 'load-buffer', '-b', buffer, '-', input=text.encode())
            fresh = observe(request)
            if fresh['identity'] != observation['identity'] or fresh['in_mode'] or provider_activity(fresh)['state'] in ('approval','awaiting_trust') or native_input_dialog(fresh):
                fail(409, 'Agent or terminal changed; message was not pasted')
            if not active and request.get('pending_native_session') and (
                    native_pending_session(fresh)!=request['pending_native_session'] or not native_first_input_available(fresh)):
                fail(409,'Original empty session changed before paste')
            fresh_state=verify_active_message(request,fresh) if active else None
            fresh_guard=message_input_guard(fresh,fresh_state) if active else fresh['screen']
            if not fresh_guard or fresh_guard!=guard:
                if active: return dict(sent=False,deferred=True,not_sent=True)
                fail(409,'Terminal changed; message was not pasted')
            if request.get('require_ready') and provider_activity(fresh)['state'] != 'ready':
                fail(409, 'Agent is no longer Ready; no message was pasted')
            # -p honors bracketed paste; contents never become shell syntax.
            try:
                tmux(request, 'paste-buffer', '-p', '-d', '-b', buffer, '-t', observation['target'])
                tmux(request, 'send-keys', '-t', observation['target'], 'Enter')
            except (Failure, subprocess.SubprocessError):
                fail(502, 'Delivery uncertain; check the terminal before sending again')
            return dict(sent=True,submitted_while_working=bool(fresh_state and fresh_state['state']=='working'))
        finally:
            try: tmux(request, 'delete-buffer', '-b', buffer)
            except Failure: pass
    candidates = conversations(observation)
    pending_native=native_pending_session(observation,candidates)
    trust=folder_trust(observation)
    # Trust can precede the native thread itself. Never display a remembered
    # project transcript as the conversation awaiting this launch decision.
    waiting_for_trust=bool(trust or codex_folder_screen(observation))
    selected = None if waiting_for_trust else request.get('conversation')
    if not selected and not waiting_for_trust:
        linked = [c for c in candidates if c['linked']]
        if len(linked) == 1: selected = linked[0]['id']
        elif not pending_native and len(candidates) == 1 and not observation['env'].get('CC_LAUNCH_ID'): selected = candidates[0]['id']
    chosen = next((c for c in candidates if c['id'] == selected), None)
    if selected and not chosen:
        fail(409, 'Conversation is no longer available for this project')
    result = dict(_card_launch=card_launch(observation),instance=observation['identity'], screen=observation['screen'], context=observation['context'],
                  project=observation['cwd'], provider=observation['kind'], selected=selected,
                  approval=approval_menu(observation), survey=claude_survey(observation), input_request=input_question(observation),
                  association='process' if chosen and chosen['linked'] else 'project' if chosen else 'process_pending' if pending_native else 'none',
                  pending_native_session=pending_native,pending_native_input_available=bool(pending_native and not chosen and native_first_input_available(observation,candidates)),
                  conversations=[{k:v for k,v in c.items() if k != 'path'} for c in candidates],
                  activity=provider_activity(observation, candidates),
                  messages=[], older_cursor=None,
                  send_available=bool(observation['identity']) and not observation['in_mode'])
    if observation['kind']=='codex':
        result['pending_codex_session']=pending_native
        result['pending_codex_input_available']=result['pending_native_input_available']
    if pending_native:
        result['send_available']=bool(result['pending_native_input_available'])
        if chosen:result['send_reason']='You are viewing older project history. Return to the current new session to send its first message.'
        elif not result['send_available']:result['send_reason']='New session identified; check its terminal startup prompt or unfinished input before sending.'
    if result['input_request'] and result['input_request']['supported']:
        question=result['input_request'];anchor=question_request_id(observation,question,candidates)
        if anchor:
            question['request_id']=anchor
            question['menu_id']=question['id']
            question['id']=hashlib.sha256((question['id']+'/'+anchor).encode()).hexdigest()
        else:
            question['supported']=False
            question['reason']='The pending native question call could not be verified; answer in the terminal.'
        try: result['input_request']['text_max_bytes']=min(512,max(0,int(tmux(request,'display-message','-p','-t',observation['target'],'#{pane_width}').strip())-12))
        except (Failure,ValueError):result['input_request']['text_max_bytes']=0
    if result['input_request'] or result['activity']['source']=='claude_input':
        result['send_available']=False
        result['send_reason']='Claude is waiting for an answer in a native dialog. Respond in the terminal.'
    if observation['kind']=='pi' and (pi_dialog(observation) or result['activity']['state']=='approval'):
        result['send_available']=False
        result['send_reason']='Pi is waiting for input in a dialog. Answer it in the terminal before sending a message.'
    result['_token_metrics']=observed_token_metrics(request,observation,chosen,result['association'])
    result['folder_trust']=trust
    if waiting_for_trust:
        result['send_available']=False;result['send_reason']='Folder trust requires an explicit human choice.'
    result['background_tasks']=observed_background_tasks(observation,chosen)
    if chosen:
        info, version = transcript_version(chosen)
        prefix = {'claude':'claude-visible-v5:', 'codex':'codex-visible-v2:'}.get(observation['kind'], '')
        history_version = prefix + version
        result['history_version'] = history_version
        if request.get('before') is None and request.get('known_version') == history_version:
            result['history_unchanged'] = True
        else:
            result.update(history(chosen['path'], observation['kind'], request.get('before'), request.get('known_branch'), chosen.get('leaf_id',False)))
        if (observation['kind'] in ('codex','claude') and isinstance(request.get('known_version'), str)
            and not request['known_version'].startswith(prefix)):
            # A filter change must also discard older cached pages in open clients.
            result['history_reset'] = True
            result['history_notice'] = 'Conversation display updated to include verified native human steering.' if observation['kind']=='claude' else 'Conversation display updated to exclude harness-generated context.'
        if request.get('before') is None and chosen.get('linked') and not result.get('history_unchanged'):
            result['_outbox_observation']=dict(log=goose_log(chosen) if observation['kind']=='goose' else dict(conversation=chosen['id'],device=info.st_dev,inode=info.st_ino,size=info.st_size),users=[dict(position=int(message['id']),digest=message.get('input_hash')) for message in result.get('messages',[]) if message['role']=='user' and message.get('input_hash')])
            result['_outbox_observation']['_answered']=answered_inputs(chosen,info,result)
            if observation['kind']=='pi': result['_outbox_observation']['pi_session']=chosen['session']
            if observation['kind'] in ('codex','claude'): result['_outbox_observation']['native_session']=chosen['session']
        if request.get('before') is None:
            result['reply'] = reply_observation(chosen, observation['kind'], request.get('known_reply_version'), None if result.get('history_unchanged') else result)
    result.pop('_interrupted',None)
    return result

if __name__ == '__main__':
    try:
        body = sys.stdin.buffer.read(160 * 1024 + 1)
        if len(body) > 160 * 1024: fail(413, 'Agent request exceeded its bounded JSON limit')
        request = json.loads(body)
        response = {'ok': execute(request)}
    except Failure as e:
        response = {'status': e.status, 'error': e.message}
    except (OSError, ValueError, KeyError, subprocess.SubprocessError, sqlite3.Error):
        response = {'status': 502, 'error': 'Agent observation failed; refresh or open the terminal'}
    json.dump(response, sys.stdout, ensure_ascii=True)
