"""Numeric-only native usage extraction. Source paths come from verified history discovery."""
import hashlib,json,os,stat
from datetime import datetime,timezone
MAX_NUMBER=9007199254740991
SCAN=512*1024
LINE=1024*1024

def number(value,positive=False):
    return value if isinstance(value,int) and not isinstance(value,bool) and (1 if positive else 0)<=value<=MAX_NUMBER else None

def stamp(value):
    try:
        date=datetime.fromtimestamp(value/1000,timezone.utc) if isinstance(value,(int,float)) else datetime.fromisoformat(value.replace('Z','+00:00'))
        if date.tzinfo is None or date.timestamp()<0 or date.timestamp()>datetime.now(timezone.utc).timestamp()+30:return None
        return date.isoformat()
    except (ValueError,TypeError,AttributeError,OverflowError,OSError):return None

def counts(usage,kind):
    if not isinstance(usage,dict):return None
    fields={'input':'input_tokens','output':'output_tokens','cached_input':'cached_input_tokens','cache_write':'cache_creation_input_tokens','reasoning_output':'reasoning_output_tokens','total':'total_tokens'} if kind=='codex' else {'input':'input_tokens','output':'output_tokens','cached_input':'cache_read_input_tokens','cache_write':'cache_creation_input_tokens','reasoning_output':'reasoning_output_tokens','total':'total_tokens'} if kind=='claude' else {'input':'input','output':'output','cached_input':'cacheRead','cache_write':'cacheWrite','reasoning_output':'reasoning','total':'totalTokens'}
    result={key:number(usage.get(native)) for key,native in fields.items()}
    if not any(v is not None for v in result.values()):return None
    if kind=='claude' and result['total'] is None:
        values=[result[k] for k in ('input','output','cached_input','cache_write')]
        if all(v is not None for v in values):result['total']=number(sum(values))
    return result

def normalized(record,kind,offset,last_id):
    """No content, tool data, thinking or system text ever leaves this function."""
    if not isinstance(record,dict):return None,True,last_id
    if kind=='claude':
        if record.get('isSidechain'):return None,False,last_id
        message=record.get('message',{})
        if record.get('type')=='system' and record.get('subtype')=='compact_boundary':return {'id':'boundary:'+str(offset),'invalidate':True},False,last_id
        if record.get('type')!='assistant' or not isinstance(message,dict):return None,False,last_id
        usage=counts(message.get('usage'),kind)
        identifier=message.get('id')
        if not isinstance(identifier,str) or not 0<len(identifier)<=200:return None,True,last_id
        return dict(id=identifier,billable=True,usage=usage,context=True,model=message.get('model') if isinstance(message.get('model'),str) and message.get('model')!='<synthetic>' else None,window=number(message['usage'].get('context_window'),True) if isinstance(message.get('usage'),dict) else None,recorded_at=stamp(record.get('timestamp'))),False,last_id
    identifier=record.get('id')
    # Native v1 is linear and lacks entry IDs. Byte positions are stable within a file generation.
    if identifier is None:identifier='v1:'+str(offset);parent=last_id
    else:parent=record.get('parentId')
    if not isinstance(identifier,str) or not 0<len(identifier)<=200 or parent is not None and not isinstance(parent,str):return None,True,last_id
    node=dict(id=identifier,parent=parent,context=False,invalidate=record.get('type') in ('compaction','context_edit','model_change','branch_summary'))
    message=record.get('message',{})
    if record.get('type')=='message' and isinstance(message,dict) and message.get('role')=='assistant':
        provider=message.get('provider')
        if isinstance(provider,str) and 0<len(provider)<=80 and all(c.isalnum() or c in '-_./' for c in provider):node['upstream']=provider
        node.update(billable=True,usage=counts(message.get('usage'),kind),context=True,model=message.get('model') if isinstance(message.get('model'),str) else None,window=number(message.get('contextWindow'),True),recorded_at=stamp(record.get('timestamp') or message.get('timestamp')))
    elif record.get('type') in ('usage','compaction','branch_summary'):
        node['billable']=True;node['usage']=counts(record.get('usage'),kind)
    return node,False,identifier

def claude_tail(f,size):
    """Inspect only complete records in the bounded tail of the linked log."""
    start=max(0,size-LINE)
    f.seek(start)
    if start:
        f.seek(start-1)
        if f.read(1)!=b'\n':f.readline(LINE)
    model=None
    evidence=None
    decided=False
    for raw in reversed(f.read(max(0,size-f.tell())).splitlines(keepends=True)):
        if not raw.endswith(b'\n'):continue
        try:r=json.loads(raw)
        except (ValueError,UnicodeError):
            decided=True
            continue
        if not isinstance(r,dict):
            decided=True
            continue
        if r.get('isSidechain'):continue
        if r.get('type')=='system' and r.get('subtype')=='compact_boundary':
            decided=True
            continue
        if r.get('type')!='assistant':continue
        m=r.get('message')
        if not isinstance(m,dict) or not isinstance(m.get('id'),str) or not 0<len(m['id'])<=200:
            decided=True
            continue
        candidate=m.get('model')
        if candidate=='<synthetic>':continue
        if model is None and isinstance(candidate,str) and candidate.strip() and len(candidate)<=200:model=candidate
        if not decided:
            decided=True
            usage=counts(m.get('usage'),'claude')
            at=stamp(r.get('timestamp'))
            if usage and usage['total'] is not None and at:
                evidence=(dict(used=usage['total'],window=number(m['usage'].get('context_window'),True)),at)
        if model is not None and decided:break
    return model,evidence

def pi_config_stamp(path):
    try:
        info=os.stat(path)
        if stat.S_ISREG(info.st_mode) and info.st_size<=LINE:
            return (info.st_dev,info.st_ino,info.st_size,info.st_mtime_ns,info.st_ctime_ns)
    except OSError:pass
    return None

def unique_object(pairs):
    result={}
    for key,value in pairs:
        if key in result:raise ValueError('duplicate config key')
        result[key]=value
    return result

def pi_config_windows(path,expected):
    if expected is None:return {}
    try:
        with os.fdopen(os.open(path,os.O_RDONLY|os.O_NONBLOCK),'rb') as f:
            info=os.fstat(f.fileno())
            if not stat.S_ISREG(info.st_mode) or (info.st_dev,info.st_ino,info.st_size,info.st_mtime_ns,info.st_ctime_ns)!=expected:return {}
            raw=f.read(LINE+1)
            if len(raw)>LINE or pi_config_stamp(path)!=expected:return {}
            config=json.loads(raw,object_pairs_hook=unique_object)
    except (OSError,ValueError,RecursionError):return {}
    providers=config.get('providers') if isinstance(config,dict) else None
    windows={}
    if not isinstance(providers,dict):return windows
    for provider,entry in providers.items():
        models=entry.get('models') if isinstance(entry,dict) else None
        if not isinstance(models,list):continue
        for model in models:
            ident=model.get('id') if isinstance(model,dict) else None
            if not isinstance(ident,str) or not 0<len(ident)<=200:continue
            key=(provider,ident)
            windows[key]=None if key in windows else number(model.get('contextWindow'),True)
    return windows

def codex_model(f,start,tail,cursor):
    # Search complete records backwards, joining split lines at block boundaries.
    # Only a contiguous, verified append can reuse the previous observation.
    extra=0
    while True:
        if start:
            boundary=tail.find(b'\n')+1
            if not boundary:boundary=len(tail)
        else:boundary=0
        for raw in reversed(tail[boundary:].splitlines(keepends=True)):
            if not raw.endswith(b'\n') or b'turn_context' not in raw:continue
            try:record=json.loads(raw)
            except (ValueError,UnicodeError,RecursionError):continue
            if not isinstance(record,dict) or record.get('type')!='turn_context':continue
            payload=record.get('payload')
            model=payload.get('model') if isinstance(payload,dict) else None
            return (model if isinstance(model,str) and 0<len(model)<=200 else None),extra
        if 'codex_model' in cursor and cursor['offset']>=start+boundary:
            return cursor['codex_model'],extra
        if not start or extra>=7*LINE:return None,extra
        length=min(start,LINE)
        start-=length;extra+=length
        f.seek(start)
        tail=f.read(length)+tail[:boundary]

def collect(path,kind,conversation,instance,association,cursor=None,leaf=False,pi_models_path=None):
    if kind not in ('codex','claude','pi'):return None
    with open(path,'rb') as f:
        stat=os.fstat(f.fileno());size=stat.st_size
        source=hashlib.sha256(json.dumps([stat.st_dev,stat.st_ino,conversation,instance,kind]).encode()).hexdigest()
        base=dict(source=source,provider=kind,conversation=conversation,instance=instance,association=association,size=size,records=[],complete=False,gap=False,leaf=leaf)
        config_stamp=pi_config_stamp(pi_models_path) if kind=='pi' and association=='process' and instance and pi_models_path is not None else None
        if config_stamp is not None:
            source=hashlib.sha256(json.dumps([source,str(pi_models_path),config_stamp]).encode()).hexdigest()
            base['source']=source
        cursor=cursor if isinstance(cursor,dict) and cursor.get('source')==source else {}
        offset=cursor.get('offset',0)
        if not isinstance(offset,int) or isinstance(offset,bool) or not 0<=offset<=size:cursor={};offset=0
        if cursor:
            length=cursor.get('anchor_length',0);length=length if isinstance(length,int) and 0<=length<=512 else 0
            f.seek(offset-length);anchor=hashlib.sha256(f.read(length)).hexdigest()
            prefix_length=cursor.get('prefix_length',0);prefix_length=prefix_length if isinstance(prefix_length,int) and 0<=prefix_length<=512 else 0
            f.seek(0);prefix=hashlib.sha256(f.read(prefix_length)).hexdigest()
            if anchor!=cursor.get('anchor') or prefix!=cursor.get('prefix') or size==cursor.get('size') and stat.st_mtime_ns!=cursor.get('mtime_ns'):
                cursor={};offset=0
        base['reset']=not bool(cursor)
        if cursor.get('idle') and size==cursor.get('size') and stat.st_mtime_ns==cursor.get('mtime_ns'):
            base.update(cursor=cursor,complete=True,bytes_read=0);return base
        if kind=='codex':
            start=max(0,size-LINE)
            if cursor and offset<start:base['reset']=True
            f.seek(start)
            tail=f.read(size-start)
            model,extra=codex_model(f,start,tail,cursor)
            base["codex_model_checked"]=True
            complete_line=tail.endswith(b"\n")
            if start:tail=tail.partition(b'\n')[2]
            snapshot=None;context=None;invalidated=False;at=None
            quotas={}
            for line in tail.splitlines(keepends=True):
                if not line.endswith(b'\n'):continue
                try:r=json.loads(line)
                except (ValueError,UnicodeError):continue
                if not isinstance(r,dict):continue
                payload=r.get('payload',{})
                if not isinstance(payload,dict):continue
                if r.get('type')=='event_msg' and payload.get('type')=='context_compacted':context=None;invalidated=True
                if r.get('type')!='event_msg' or payload.get('type')!='token_count':continue
                limits=payload.get('rate_limits')
                observed=stamp(r.get('timestamp'))
                if observed and isinstance(limits,dict) and limits.get('limit_id') in (None,'codex'):
                    for k in ('primary','secondary'):
                        w=limits.get(k)
                        if not isinstance(w,dict):continue
                        used=w.get('used_percent')
                        minutes=number(w.get('window_minutes'),True)
                        if minutes and minutes<=525600 and type(used) in (int,float) and 0<=used<=100:
                            measured=int(datetime.fromisoformat(observed).timestamp())
                            if minutes not in quotas or measured>=quotas[minutes]['at']:
                                quotas[minutes]=dict(pool='codex',minutes=minutes,used_percent=used,
                                    resets_at=number(w.get('resets_at'),True),at=measured)
                if not isinstance(payload.get('info'),dict):continue
                info=payload['info'];total=counts(info.get('total_token_usage'),kind)
                if total is not None:snapshot=total
                used=counts(info.get('last_token_usage'),kind)
                context=dict(used=used.get('total') if used else None,window=number(info.get('model_context_window'),True));at=stamp(r.get('timestamp'));invalidated=False
            # A partial event must not erase a different duration or refresh its timestamp.
            if quotas:base['windows']=sorted(quotas.values(),key=lambda w:w['at'],reverse=True)[:2]
            base.update(snapshot=snapshot,context=context,context_invalidated=invalidated,model=model,recorded_at=at,complete=True,bytes_read=min(size,LINE)+extra);offset=size
        else:
            if kind=='claude' and (size!=cursor.get('size') or stat.st_mtime_ns!=cursor.get('mtime_ns')):
                model,evidence=claude_tail(f,size)
                base.update(model=model,claude_tail_checked=True)
                if evidence:base.update(context=evidence[0],recorded_at=evidence[1])
            f.seek(offset);start=offset;last_id=cursor.get('last_id');idle=False;skipping=bool(cursor.get('skipping'))
            windows=None
            while f.tell()<size and f.tell()-start<SCAN and len(base['records'])<256:
                position=f.tell();raw=f.readline(LINE+1)
                if skipping:
                    base['gap']=True;skipping=not raw.endswith(b'\n');continue
                if len(raw)>LINE:
                    base['gap']=True;skipping=not raw.endswith(b'\n');continue
                if not raw.endswith(b'\n'):f.seek(position);idle=True;break
                try:r=json.loads(raw)
                except (ValueError,UnicodeError):base['gap']=True;continue
                node,gap,last_id=normalized(r,kind,position,last_id)
                base['gap']=base['gap'] or gap
                if node:
                    if config_stamp is not None and node.get('usage') and node.get('model') and node.get('window') is None and node.get('context'):
                        provider=r['message'].get('provider')
                        if isinstance(provider,str) and 0<len(provider)<=200:
                            if windows is None:windows=pi_config_windows(pi_models_path,config_stamp)
                            capacity=windows.get((provider,node['model']))
                            if capacity is not None:node['configured_window']=capacity
                    base['records'].append(node)
            offset=f.tell();base.update(complete=offset>=size or idle,bytes_read=offset-start)
            base['last_id']=last_id;base['skipping']=skipping
        f.seek(max(0,offset-512));anchor_data=f.read(min(offset,512));prefix_length=min(offset,512);f.seek(0);prefix_data=f.read(prefix_length)
        base['cursor']=dict(source=source,offset=offset,anchor=hashlib.sha256(anchor_data).hexdigest(),anchor_length=len(anchor_data),prefix=hashlib.sha256(prefix_data).hexdigest(),prefix_length=prefix_length,size=size,mtime_ns=stat.st_mtime_ns,idle=base['complete'],last_id=base.get('last_id'),skipping=base.get('skipping',False))
        if kind=='codex' and complete_line:base['cursor']['codex_model']=model
        return base
