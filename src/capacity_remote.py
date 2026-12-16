"""Only return fixed quota names, percentages and timestamps from the host CLI."""
import datetime, json, os, shutil, subprocess, tempfile, time

def extract(lines):
    windows = []
    for line in lines:
        try:
            result = json.loads(line)
            response = result['response']
            if (result['type'] != 'control_response' or response['request_id'] != 'cc_probe'
                    or response['subtype'] != 'success'):
                continue
            data = response['response']
            if data.get('rate_limits_available') is False:
                return []
            for key, minutes in [('five_hour',300),('seven_day',10080),
                                  ('seven_day_opus',10080),('seven_day_sonnet',10080),
                                  ('seven_day_oauth_apps',10080),('seven_day_cowork',10080),
                                  ('seven_day_omelette',10080)]:
                slot = data['rate_limits'].get(key)
                if not isinstance(slot, dict):
                    continue
                used = slot.get('utilization')
                if type(used) not in (float,int) or not 0 <= used <= 100:
                    continue
                reset = None
                if slot.get('resets_at'):
                    try:
                        dt = datetime.datetime.fromisoformat(slot['resets_at'].replace('Z','+00:00'))
                        if dt.tzinfo:
                            reset = int(dt.timestamp())
                    except (ValueError,AttributeError,OverflowError,OSError):
                        continue
                windows.append(dict(pool=key,minutes=minutes,used_percent=used,
                                    resets_at=reset,at=int(time.time())))
            return windows
        except (ValueError,KeyError,TypeError,AttributeError):
            continue
    return []

def probe():
    cli = shutil.which('claude') or os.path.expanduser('~/.local/bin/claude')
    if not os.path.isabs(cli):
        return []
    request = dict(type='control_request',request_id='cc_probe',request={'subtype':'get_usage'})
    with tempfile.TemporaryDirectory() as folder:
        result = subprocess.run([cli,'-p','--input-format','stream-json','--output-format',
            'stream-json','--verbose','--no-session-persistence','--strict-mcp-config',
            '--disable-slash-commands','--setting-sources','','--tools','','--settings',
            '{"disableAllHooks":true}'], cwd=folder, input=json.dumps(request)+'\n',
            capture_output=True,text=True,timeout=15)
        return extract(result.stdout.splitlines()) if result.returncode == 0 else []

if __name__ == '__main__':
    try:
        print(json.dumps(probe()))
    except Exception:
        print('[]')
