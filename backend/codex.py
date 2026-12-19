"""Read Codex's local thread index and paginated public history, without a CLI process."""
from collections import defaultdict
from contextlib import contextmanager
import json
from pathlib import Path
import re
import sqlite3
import time

# A turn may remain inProgress after the client exits. A stale record is inconclusive.
FRESH_SECONDS = 600
_SPLIT = re.compile(r"([0-9a-f-]{36})_([0-9a-f-]{36})\.jsonl(?:\.zst)?$")
_TOOLS = ("commandExecution", "fileChange", "imageGeneration", "imageView",
          "mcpToolCall", "collabAgentToolCall", "subAgentActivity", "sleep")
_PUBLIC = _TOOLS + ("agentMessage", "userMessage", "contextCompaction")


@contextmanager
def _read(path):
    db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=1)
    try:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        yield db
    finally:
        db.close()


def _segments(root):
    # Continuations have their own history keys, but no entry in threads.
    # Both compressed and plain files retain the original thread ID in their name.
    parts = defaultdict(set)
    for folder in ("sessions", "archived_sessions"):
        for path in (root / folder).rglob("rollout-*_*.jsonl*"):
            match = _SPLIT.search(path.name)
            if match:
                parts[match[1]].add(match[2])
    return parts


def _summary(text, size=108):
    return " ".join((text or "").split())[:size]


def _latest(history, ids):
    placeholders = ",".join("?" for _ in ids)
    return history.execute(f"""
        SELECT t.*, p.next_rollout_ordinal, p.next_rollout_byte_offset
          FROM thread_turns t LEFT JOIN thread_history_projection_state p USING (thread_id)
         WHERE t.thread_id IN ({placeholders})
         ORDER BY t.started_at DESC, t.rollout_ordinal DESC LIMIT 1
    """, ids).fetchone()


def _current_activity(history, turn):
    row = history.execute("""
        SELECT substr(json_extract(item_json, '$.text'),1,180)
          FROM thread_items
         WHERE thread_id=? AND turn_id=? AND item_type='agentMessage'
         ORDER BY rollout_ordinal DESC LIMIT 1
    """, (turn["thread_id"], turn["turn_id"])).fetchone()
    return _summary(row[0]) if row else ""


def catalog(root: Path) -> list[dict]:
    """Only query metadata and a short progress preview for active tasks."""
    state, history = root / "state_5.sqlite", root / "thread_history_1.sqlite"
    if not state.is_file():
        return []
    with _read(state) as db:
        rows = db.execute("""
            SELECT t.id, t.source, t.model, t.cwd, t.archived, t.rollout_path,
                   t.created_at_ms, t.updated_at_ms, t.agent_path, t.agent_role,
                   t.agent_nickname, e.parent_thread_id, t.attached_thread_parent_id,
                   substr(coalesce(nullif(t.name,''), nullif(t.title,''), t.preview),1,250) AS title
              FROM threads t LEFT JOIN thread_spawn_edges e ON t.id=e.child_thread_id
             WHERE t.source NOT LIKE '%"guardian"%'
             ORDER BY t.updated_at_ms DESC
        """).fetchall()
    parts = _segments(root)
    now = time.time()
    nodes = []
    with _read(history) as db:
        for row in rows:
            uid = row["id"]
            path = Path(row["rollout_path"])
            # The latest segment may appear in the index before the directory scan.
            match = _SPLIT.search(path.name)
            if match and match[1] == uid:
                parts[uid].add(match[2])
            ids = [uid] + sorted(parts[uid])
            turn = _latest(db, ids)
            started = row["created_at_ms"] / 1000
            updated = row["updated_at_ms"] / 1000
            parent = row["parent_thread_id"] or row["attached_thread_parent_id"]
            relation, evidence = None, ""
            if row["parent_thread_id"]:
                relation, evidence = "spawn", "thread_spawn_edges · 子代理委派"
            elif parent:
                relation, evidence = "attached", "attached_thread_parent_id · 附属对话"
            name, role, agent = row["agent_nickname"] or "", row["agent_role"] or "", row["agent_path"] or ""
            status, note, activity, duration, turn_start = "unknown", "", "", None, None
            revision = str(row["updated_at_ms"])
            if turn:
                status = turn["status"]
                turn_start = turn["started_at"]
                revision += f":{len(ids)}:{turn['thread_id']}:{turn['next_rollout_ordinal']}:{status}"
                updated = max(updated, turn["completed_at"] or turn_start or 0)
                if status == "inProgress":
                    if now - updated <= FRESH_SECONDS:
                        status = "running"
                        duration = max(0, updated - turn_start) if turn_start else None
                        activity = _current_activity(db, turn)
                    else:
                        status = "unknown"
                        note = "末轮仍标为 inProgress，已有 10 分钟以上未更新，运行状态待确认。"
                elif status in ("completed", "interrupted", "failed"):
                    if turn["duration_ms"] is not None:
                        duration = turn["duration_ms"] / 1000
                else:
                    status = "unknown"
                # Only compare byte offsets against the matching uncompressed log.
                if path.suffix == ".jsonl" and path.name.endswith(turn["thread_id"] + ".jsonl"):
                    try:
                        size = path.stat().st_size
                    except FileNotFoundError:
                        pass  # Codex compresses older logs without updating rollout_path.
                    else:
                        offset = turn["next_rollout_byte_offset"]
                        if offset is not None and offset < size:
                            note += "分页索引仍有未同步的日志，当前仅显示已入库事件。"
            else:
                note = "仅有会话索引，未找到可读取的分页轮次。"
            title = _summary(row["title"]) or agent.rsplit("/", 1)[-1] or name or "Codex " + uid[:8]
            nodes.append(dict(id=uid, kind="codex", title=title, model=row["model"] or "",
                              started=started, updated=updated, turnStarted=turn_start,
                              status=status, duration=duration, parent=parent,
                              evidence=evidence,
                              role=role, name=name, agentPath=agent, cwd=row["cwd"],
                              relation=relation, at=started, exec=row["source"] == "exec",
                              revision=revision, activity=activity, note=note, archived=bool(row["archived"]),
                              path=str(path), segments=ids))
    return nodes


# The history DB can contain megabytes of tool output per event. Project only display
# fields here and fetch the actual command, diff or result separately on expansion.
_ITEMS = """
    SELECT rollout_ordinal, item_type, created_at_ms, completed_at_ms, item_id,
           CASE item_type
             WHEN 'commandExecution' THEN json_object(
               'command',substr(json_extract(item_json,'$.command'),1,240),
               'status',json_extract(item_json,'$.status'),
               'action',json_extract(item_json,'$.commandActions[0].type'),
               'path',json_extract(item_json,'$.commandActions[0].path'))
             WHEN 'fileChange' THEN json_object(
               'paths',(SELECT json_group_array(json_extract(value,'$.path'))
                          FROM json_each(item_json,'$.changes')),
               'status',json_extract(item_json,'$.status'))
             WHEN 'mcpToolCall' THEN json_object(
               'tool',json_extract(item_json,'$.tool'),
               'server',json_extract(item_json,'$.server'),
               'status',json_extract(item_json,'$.status'))
             WHEN 'imageGeneration' THEN json_object(
               'path',json_extract(item_json,'$.savedPath'),
               'status',json_extract(item_json,'$.status'))
             ELSE item_json
           END AS data
      FROM thread_items
     WHERE thread_id=? AND turn_id=? AND item_type IN (%s)
     ORDER BY rollout_ordinal
""" % ",".join("?" for _ in _PUBLIC)


def _event(row, turn):
    data = json.loads(row["data"])
    typ = row["item_type"]
    segment, ordinal = turn["thread_id"], row["rollout_ordinal"]
    event = dict(id=f"{segment}:{ordinal}", kind="tool", time=row["created_at_ms"] / 1000,
                 title="", text="", source=f"thread_items · {segment[:8]} · #{ordinal}")
    if data.get("status"):
        event["status"] = data["status"]
    if typ == "userMessage":
        content = data["content"]
        images = [part["path"] for part in content if part["type"] == "localImage"]
        event.update(kind="input", text="\n".join(p["text"] for p in content if p["type"] == "text"))
        if images:
            event["images"] = images
    elif typ == "agentMessage":
        final = row["item_id"] == turn["final_agent_item_id"] or data.get("phase") == "final_answer"
        event.update(kind="answer" if final else "progress", text=data["text"])
        if final:
            event["turnDuration"] = turn["duration_ms"] / 1000 if turn["duration_ms"] is not None else None
            event["turnStatus"] = turn["status"]
        if row["completed_at_ms"]:
            event["time"] = row["completed_at_ms"] / 1000
    elif typ == "subAgentActivity":
        action = {"started": "委派子代理", "completed": "子代理完成", "interacted": "代理通信",
                  "interrupted": "子代理中断"}.get(data["kind"], "子代理活动")
        event.update(kind="handoff", title=action, target=data["agentThreadId"],
                     text=data.get("agentPath") or data["agentThreadId"])
    elif typ == "collabAgentToolCall":
        event.update(title="协作工具", text=data["tool"])
    elif typ == "commandExecution":
        action = {"read": "读取文件", "listFiles": "列出文件", "search": "搜索"}.get(data["action"])
        event.update(title=action or "执行命令", kind="file" if action == "读取文件" else "tool", text=_summary(data["path"] or data["command"], 160))
    elif typ == "fileChange":
        event.update(kind="file", title="修改文件", text="、".join(p for p in data["paths"] if p))
    elif typ in ("imageView", "imageGeneration"):
        path = data.get("path")
        event.update(kind="file", title="查看图片" if typ == "imageView" else "生成图片",
                     text=path or "", images=[path] if path else [])
    elif typ == "mcpToolCall":
        event.update(title="MCP", text=f"{data['server']} · {data['tool']}")
    elif typ == "sleep":
        event.update(title="等待", text=f"{data['durationMs'] / 1000:g} 秒")
    elif typ == "contextCompaction":
        event.update(kind="progress", title="压缩上下文", text="Codex 已压缩本轮上下文")
    return event


def detail(root: Path, node: dict) -> dict:
    events, notes = [], [node.get("note", "")]
    if node.get("agentPath"):
        notes.append("Codex 在此子代理的分页记录中仅提供通信对象与动作，未提供委派消息正文。")
    ids = node["segments"]
    with _read(root / "thread_history_1.sqlite") as db:
        turns = db.execute("""
            SELECT thread_id,turn_id,status,started_at,completed_at,duration_ms,error_json,final_agent_item_id
              FROM thread_turns WHERE thread_id IN (%s)
             ORDER BY started_at,rollout_ordinal
        """ % ",".join("?" for _ in ids), ids).fetchall()
        for turn in turns:
            pair = turn["thread_id"], turn["turn_id"]
            final = turn["final_agent_item_id"]
            for row in db.execute(_ITEMS, pair + _PUBLIC):
                try:
                    events.append(_event(row, turn))
                except (ValueError, KeyError, TypeError):
                    notes.append("部分分页事件格式异常，已跳过。")
                    continue
                if row["item_id"] == final:
                    final = None
            if final:
                notes.append("部分轮次缺少索引所指的最终答复。")
            if turn["status"] in ("failed", "interrupted"):
                failed = turn["status"] == "failed"
                error = json.loads(turn["error_json"]) if turn["error_json"] else {}
                events.append(dict(id=turn["turn_id"] + ":end", kind="error", status=turn["status"],
                                   source=f"thread_turns · {turn['turn_id'][:8]}",
                                   time=turn["completed_at"] or turn["started_at"],
                                   title="执行失败" if failed else "执行中断",
                                   text=error.get("message") or ("本轮执行失败。" if failed else "本轮已中断。")))
    if node.get("cancellation") and node["status"] == "interrupted" and turns and turns[-1]["status"] == "inProgress":
        end, step = node["cancellation"]
        events.append(dict(id="cancel:" + str(step), kind="error", status="interrupted",
                           source=f"Antigravity · 步骤 {step}", time=end,
                           title="委派中断", text=node["note"]))
    if turns and not events:
        notes.append("未找到公开消息或工具记录。")
    return dict(events=events, note="".join(dict.fromkeys(notes)))


def tool(root: Path, node: dict, event_id: str) -> str:
    """Restrict lookup to this thread's tool items, even for a manually supplied ID."""
    segment, _, ordinal = event_id.partition(":")
    if segment not in node["segments"] or not ordinal.isdecimal() or len(ordinal) > 18:
        raise KeyError(event_id)
    with _read(root / "thread_history_1.sqlite") as db:
        row = db.execute("""
            SELECT item_json FROM thread_items
             WHERE thread_id=? AND rollout_ordinal=? AND item_type IN (%s)
        """ % ",".join("?" for _ in _TOOLS), (segment, int(ordinal)) + _TOOLS).fetchone()
    if not row:
        raise KeyError(event_id)
    item = json.loads(row["item_json"])
    if item["type"] == "commandExecution":
        return (f"{item['command']}\n\n工作目录  {item.get('cwd', '')}\n"
                f"退出码  {item.get('exitCode')}\n\n{item.get('aggregatedOutput') or ''}")
    if item["type"] == "imageGeneration":
        item.pop("result", None)  # Binary image is available separately via savedPath.
    return json.dumps(item, ensure_ascii=False, indent=2)
