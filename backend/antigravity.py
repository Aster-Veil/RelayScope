"""Read the public transcript and direct delegation evidence. Never execute recorded commands."""
import json
import re
import time
from datetime import datetime
from functools import lru_cache
from urllib.parse import unquote, urlsplit

UUID = r'[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}'
REQUEST = re.compile(r'<USER_REQUEST>\n?(.*?)\n?</USER_REQUEST>', re.S)
MESSAGE = re.compile(r'\[Message\] timestamp=\S+ sender=(' + UUID + r') .*?content=(.*?)\n?</SYSTEM_MESSAGE>', re.S)
FILE_TOOLS = {'write_file', 'read_file', 'edit_file'}
SESSION = re.compile(r'(?mi)^session id:\s*(' + UUID + r')\s*$')


def stamp(value):
    try:
        return datetime.fromisoformat(value.replace('Z', '+00:00')).timestamp()
    except (ValueError, AttributeError):
        return 0


def transcript(folder):
    logs = folder / '.system_generated/logs'
    full = logs / 'transcript_full.jsonl'
    return full if full.is_file() else logs / 'transcript.jsonl'


def summary(args):
    for key in ('Path', 'CommandLine', 'toolSummary', 'Query', 'focus', 'Role', 'TaskId', 'Recipient'):
        if args.get(key):
            return str(args[key])[:240]
    return ''


def annotation(folder):
    """Read current client labels, separately from the cached transcript."""
    path = folder.parent.parent / 'annotations' / (folder.name + '.pbtxt')
    try:
        text = path.read_text(encoding='utf-8')
    except FileNotFoundError:
        return '', False, []
    # Ignore quoted values when looking for a flag (e.g. a title containing "archived:true").
    quoted = r'"(?:[^"\\]|\\.)*"'
    archived = bool(re.search(r'\barchived\s*:\s*true\b', re.sub(quoted, '""', text)))
    title = re.search(r'\btitle\s*:\s*(' + quoted + ')', text)
    children = re.findall(r'\bside_question_cascade_ids\s*:\s*"(' + UUID + ')"', text)
    return json.loads(title[1]) if title else '', archived, children


def creation(content, calls):
    # A conversation:// link or a UUID in a pasted message is not a creation receipt.
    if any(t['name'] == 'invoke_subagent' for t in calls):
        m = re.search(r'Created the following subagent:\s*\{\s*"conversationId":\s*"(' + UUID + ')"', content)
        if m:
            return m[1], '', 'invoke_subagent'
    if any(t['name'] == 'run_command' and re.search(r'/CreateConversation\b|agentapi\s+new-conversation\b',
                                                    str(t.get('args', {}).get('CommandLine'))) for t in calls):
        output = content.partition('Command output:')[2].strip()
        try:
            conv = json.JSONDecoder().raw_decode(output)[0]['conversation']
            if re.fullmatch(UUID, conv['id']):
                return conv['id'], conv.get('annotations', {}).get('title', ''), 'CreateConversation'
        except (ValueError, KeyError, TypeError):
            pass


@lru_cache(maxsize=64)
def parse(path, revision):
    events, links, tasks = [], [], {}
    cancelled = {}
    inputs = []
    model = ''
    calls, pending = [], []
    last_reply = None
    last = {}
    skipped = 0
    start = end = 0
    with path.open('rb') as stream:
        while True:
            pos = stream.tell()
            raw = stream.readline()
            if not raw:
                break
            try:
                x = json.loads(raw)
            except (ValueError, UnicodeError):
                skipped += 1
                continue
            kind, body = x.get('type'), x.get('content', '')
            step, ts = x.get('step_index'), stamp(x.get('created_at'))
            if not start:
                start = ts
            end = ts or end
            model = x.get('model') or model
            last = x
            images = [unquote(urlsplit(m['uri']).path) for m in x.get('media', [])
                      if m.get('uri', '').startswith('file:') and m.get('mime_type', '').startswith('image/')]

            def add(category, text, title='', **extra):
                event = dict(id=str(pos) + '-' + str(len(events)), kind=category, text=text,
                             time=ts, title=title, source=f'{path.name} · 步骤 {step}', **extra)
                if images:
                    event['images'] = images
                events.append(event)
                return event

            if kind == 'ERROR_MESSAGE':
                add('error', x.get('error', '请求失败'), '请求异常', status='failed')
            elif kind == 'USER_INPUT':
                if last_reply:
                    last_reply['kind'] = 'answer'
                match = REQUEST.search(body)
                e = add('input', match[1] if match else body)
                inputs.append(e)
                last_reply = None
                calls, pending = [], []
            elif kind == 'PLANNER_RESPONSE':
                calls = x.get('tool_calls', [])
                pending = []
                last_reply = None
                if body:
                    e = add('progress', body, model=model)
                    if not calls and x.get('status') == 'DONE':
                        last_reply = e
                if x.get('status') == 'ERROR':
                    add('error', x.get('error', '响应失败'))
                for i, call in enumerate(calls):
                    name, args = call['name'], call.get('args', {})
                    if name == 'send_message':
                        e = add('handoff', args.get('Message', ''), '发送消息', target=args.get('Recipient'))
                    elif name == 'invoke_subagent':
                        e = add('handoff', args.get('Prompt', ''), '委派子代理')
                    else:
                        e = add('file' if name in FILE_TOOLS else 'tool', summary(args), name)
                    e['_args'] = (pos, i)
                    pending.append(e)
            elif kind == 'GENERIC':
                if pending:
                    e = pending.pop(0)
                    e['_result'] = pos
                    e['status'] = {'DONE': 'completed', 'ERROR': 'failed', 'CANCELED': 'interrupted'}.get(x.get('status'), 'unknown')
                    if images:
                        e['images'] = images
                else:
                    e = add('error' if x.get('status') == 'ERROR' else 'tool', body[:120], '工具结果', _result=pos)
                receipt = creation(body, calls)
                if receipt:
                    child, title, action = receipt
                    e['target'] = child
                    links.append(dict(id=child, title=title, relation='agent' if action == 'invoke_subagent' else 'derived',
                                      anchor=inputs[-1]['id'] if inputs else None,
                                      evidence=f'{action} · 父会话步骤 {step} 返回新会话 ID', at=ts))
                # A synchronous exec may finish without ever creating a task log.
                if e['title'] == 'run_command' and '_args' in e:
                    command = calls[e['_args'][1]].get('args', {}).get('CommandLine', '')
                    if re.search(r'codex(?:_bin)?["\']?\s+exec\b', command, re.I):
                        sid = header_id(body.partition('Command output:')[2].lstrip()[:8192])
                        if sid:
                            e['target'] = sid
                            links.append(dict(id=sid, relation='delegate', at=ts,
                                              anchor=inputs[-1]['id'] if inputs else None,
                                              evidence=f'步骤 {step} · Codex 命令返回会话 ID'))
                m = re.search(r'background task with task id: ' + re.escape(path.parents[2].name) + r'/task-(\d+)\b', body)
                if m:
                    tasks[m[1]] = (inputs[-1]['id'] if inputs else None, ts, e['id'])
            elif kind == 'SYSTEM_MESSAGE':
                receipt = re.search(r'\[Message\] timestamp=\S+ sender=(' + re.escape(path.parents[2].name)
                                    + r'/task-(\d+)) priority=\S+ content=Task id "\1" was canceled with result:', body)
                if receipt:
                    cancelled[receipt[2]] = (ts, step)
                m = MESSAGE.search(body)
                if m:
                    received = add('handoff', m[2], '收到消息', sender=m[1])
                    if not inputs:
                        received['kind'] = 'input'
                        inputs.append(received)
    if last_reply:
        last_reply['kind'] = 'answer'
    status = {'ERROR': 'failed', 'CANCELED': 'interrupted', 'CANCELLED': 'interrupted',
              'RUNNING': 'running'}.get(last.get('status'), 'replied' if last_reply else 'unknown')
    note = []
    if skipped:
        note.append(f'跳过 {skipped} 行不完整记录，下一次写入后重新读取。')
    if path.name != 'transcript_full.jsonl':
        note.append('仅读到简版日志，部分内容可能被截断。')
    prompt = inputs[0]['text'] if inputs else ''
    title = re.sub(r'@\[[^\]]+\]', '', prompt).strip() or prompt
    node = dict(id=path.parents[2].name, kind='gemini', title=' '.join(title.split())[:110] or 'Antigravity 对话',
                model=model, started=start, updated=end, status=status, duration=None, parent=None,
                evidence='', role='', name='', cwd=str(path.parents[2]), revision=str(revision),
                activity=events[-1]['text'][:100] if events else '', note=' '.join(note))
    if inputs:
        node['duration'] = max(0, end - inputs[-1]['time'])
    return node, events, links, tasks, cancelled


@lru_cache(maxsize=512)
def session_id(log, revision):
    with log.open('rb') as f:
        return header_id(f.read(8192).decode(errors='replace'))


def header_id(header):
    match = SESSION.search(header)
    if match and 'OpenAI Codex v' in header[:match.start()]:
        return match[1]
    # codex exec --json emits thread.started at the beginning of its output.
    for line in header.splitlines()[:12]:
        if line.startswith('{') and 'thread.started' in line:
            try:
                event = json.loads(line)
                if event['type'] == 'thread.started' and re.fullmatch(UUID, event['thread_id']):
                    return event['thread_id']
            except (ValueError, KeyError, TypeError):
                continue


def read(folder):
    path = transcript(folder)
    stat = path.stat()
    return parse(path, (stat.st_mtime_ns, stat.st_size))


def catalog(root):
    nodes, edges = [], []
    for folder in root.iterdir():
        if not re.fullmatch(UUID, folder.name) or not transcript(folder).is_file():
            continue
        try:
            data, _, links, tasks, cancelled = read(folder)
        except FileNotFoundError:
            continue
        node = data.copy()
        title, node['archived'], side_ids = annotation(folder)
        if title:
            node['title'] = title
        edges.extend(dict(id=uid, parent=node['id'], relation='attached',
                          evidence='side_question_cascade_ids · 附属对话') for uid in side_ids)
        if node['status'] == 'running' and time.time() - node['updated'] > 600:
            node['status'] = 'unknown'
        nodes.append(node)
        edges.extend(dict(link, parent=node['id']) for link in links)
        for log in (folder / '.system_generated/tasks').glob('task-*.log'):
            try:
                stat = log.stat()
                sid = session_id(log, (stat.st_mtime_ns, stat.st_size))
            except FileNotFoundError:
                continue
            if sid:
                anchor, ts, _ = tasks.get(log.stem[5:], (None, 0, None))
                edges.append(dict(parent=node['id'], id=sid, relation='delegate', anchor=anchor,
                                  evidence=f'{log.name} · Codex 会话 ID', at=ts,
                                  cancellation=cancelled.get(log.stem[5:])))
    return nodes, edges


def detail(root, node):
    data, items, _, tasks, _ = read(root / node['id'])
    targets = {}
    for number, (_, _, event_id) in tasks.items():
        path = root / node['id'] / f'.system_generated/tasks/task-{number}.log'
        if path.is_file():
            stat = path.stat()
            targets[event_id] = session_id(path, (stat.st_mtime_ns, stat.st_size))
    events = []
    for item in items:
        event = {k: v for k, v in item.items() if not k.startswith('_')}
        if targets.get(item['id']):
            event['target'] = targets[item['id']]
        events.append(event)
    return dict(events=events, note=data['note'])


def tool(root, node, event_id):
    folder = root / node['id']
    event = next((e for e in read(folder)[1] if e['id'] == event_id), None)
    if not event:
        raise KeyError(event_id)
    parts = []
    with transcript(folder).open('rb') as f:
        if '_args' in event:
            offset, i = event['_args']
            f.seek(offset)
            parts.append(json.dumps(json.loads(f.readline())['tool_calls'][i].get('args', {}), ensure_ascii=False, indent=2))
        if '_result' in event:
            f.seek(event['_result'])
            row = json.loads(f.readline())
            parts.append(row.get('content') or row.get('error', ''))
    return '\n\n'.join(parts)
