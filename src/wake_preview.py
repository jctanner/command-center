# Bundled into native and ACP observation helpers. Only visible assistant prose.
def cc_wake_preview(message):
    import re
    if not message or message.get('role') != 'assistant' or message.get('kind'):
        return None
    text = message.get('text')
    if not isinstance(text, str) or not text.strip():
        return None
    # Inspect the whole available reply before clipping. Withhold secrets and
    # opaque or incomplete output rather than shipping a partially masked value.
    if message.get('truncated') or len(text) > 16000:
        return dict(signal='incomplete')
    if re.search(r'(?i)private key|authori[sz]ation|bearer|cookie|passw(?:or)?d|secret|credential|access.key|api.key|token|\.env\b|\.ssh|://[^\s/]*@|(?:gh[pousr]_|github_pat_|glpat-|sk-|xox[baprs]-)|[a-z0-9_+/=-]{32,}|\b(?:key|auth|pwd)\s*[:=]', text):
        return dict(signal='sensitive')
    if re.search(r'[\x00-\x08\x0b-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069]|\x60\x60\x60',text):
        return dict(signal='incomplete')
    line=' '.join(text.split())
    if re.search(r'(?i)\b(?:pipeline|deploy\w*|push\w*|merg\w*|delet\w*|destructive|risk\w*|security|production|permissions?|migration|overwrit\w*|expos\w*|shared|conflict\w*|other agent|worker|coordinator|cc-\d+)\b', line):
        signal='risk_or_dependency'
    elif '?' in text or re.search(r"(?i)\b(?:error\w*|fail\w*|blocked|stuck|abort\w*|timeout|timed out|limit\w*|denied|cannot|can't|unable|need\w*|approval|decision|please|warn\w*|waiting|unexpected|broken|help)\b",line):
        signal='escalation'
    elif re.search(r'(?i)\b(?:done|complete\w*|finished|passed|resolved|delivered|ready|fixed|result\w*)\b',line):
        signal='completion'
    elif len(line)<240 and re.match(r"(?i)^(?:now (?:building|checking|running|investigating|testing)|let me (?:see|check|verify|inspect)|i['’]ll (?:now )?(?:check|build|test|run))\b",line):
        signal='progress'
    else:
        signal='other'
    return dict(signal=signal,untrusted_excerpt=line[:280],clipped=len(line)>280)
