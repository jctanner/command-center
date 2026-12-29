"""Native Claude fixture with a registry entry before the first message."""
import ctypes
import json
import os
from pathlib import Path
import re
import sys
import time

ctypes.CDLL(None).prctl(15, b'claude', 0, 0, 0)
home = Path(os.environ['CLAUDE_CONFIG_DIR'])
session = os.environ['CC_FIXTURE_THREAD']
cwd = os.getcwd()
pid = os.getpid()
start = Path('/proc/self/stat').read_text().split()[21]
now = int(time.time() * 1000)
record = dict(pid=pid, procStart=start, sessionId=session, cwd=cwd,
              tmux='$0:@0.' + os.environ['TMUX_PANE'], status='idle',
              startedAt=now, statusUpdatedAt=now, updatedAt=now)
(home/'sessions'/f'{pid}.json').write_text(json.dumps(record))
path = home/'projects'/re.sub('[^a-zA-Z0-9]', '-', cwd)/(session+'.jsonl')
print('─'*40 + '\n❯ \033[2mTry "explain this project"\033[0m\n' + '─'*40 +
      '\n? for shortcuts\033[2A\r\033[2C', flush=True, end='')
for line in sys.stdin:
    with path.open('a') as log:
        for role, text in [('user', line.rstrip()), ('assistant', 'First reply from the correct fresh thread')]:
            log.write(json.dumps(dict(type=role, sessionId=session, cwd=cwd, timestamp=time.time(),
                                      message=dict(role=role, content=text)))+'\n')
