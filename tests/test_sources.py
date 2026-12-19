"""Synthetic fixtures only. No private session data in the project."""
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from backend import antigravity as ag, codex, server

A = "aaaaaaaa-0000-0000-0000-000000000000"
B = "bbbbbbbb-0000-0000-0000-000000000000"
C = "cccccccc-0000-0000-0000-000000000000"


class Sources(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.logs = self.root / A / ".system_generated/logs"
        self.logs.mkdir(parents=True)
        self.path = self.logs / "transcript_full.jsonl"

    def append(self, step, kind, text="", **kw):
        record = dict(step_index=step, created_at="2026-12-15T10:00:00Z",
                      type=kind, content=text, status="DONE", **kw)
        with self.path.open("a") as f:
            print(json.dumps(record, ensure_ascii=False), file=f)

    def test_creation_requires_tool_and_receipt_and_follows_correct_input(self):
        receipt = "Command output:\n" + json.dumps({"conversation": {"id": B}})
        self.append(0, "USER_INPUT", f"<USER_REQUEST>\n引用 {B}\n</USER_REQUEST>")
        self.append(1, "GENERIC", receipt)
        self.append(2, "USER_INPUT", "<USER_REQUEST>\n发起研究\n</USER_REQUEST>\n附加信息")
        self.append(3, "PLANNER_RESPONSE", thinking="private", tool_calls=[
            {"name": "run_command", "args": {"CommandLine": "curl http://local/CreateConversation"}}])
        self.append(4, "GENERIC", receipt)
        self.append(5, "PLANNER_RESPONSE", "创建完毕", thinking="private")
        nodes, edges = ag.catalog(self.root)
        self.assertEqual([e["id"] for e in edges], [B])
        events = ag.detail(self.root, nodes[0])["events"]
        self.assertEqual(next(e["text"] for e in events if e["id"] == edges[0]["anchor"]), "发起研究")
        self.assertNotIn("private", str(events))
        self.assertIn(B, ag.tool(self.root, nodes[0], events[-2]["id"]))
        self.assertNotIn("private", ag.tool(self.root, nodes[0], events[-2]["id"]))

    def test_incomplete_tail_recovers_and_newest_reply_wins(self):
        self.append(0, "USER_INPUT", "<USER_REQUEST>\n开始\n</USER_REQUEST>")
        self.append(1, "PLANNER_RESPONSE", "等待中")
        with self.path.open("ab") as f:
            f.write(b'{"type":"PLANNER_RES')
        node = ag.catalog(self.root)[0][0]
        self.assertIn("不完整", ag.detail(self.root, node)["note"])
        with self.path.open("ab") as f:
            f.write(b'PONSE","status":"DONE","content":"finish","step_index":2}\n')
        detail = ag.detail(self.root, node)
        self.assertEqual(detail["note"], "")
        self.assertEqual([e["kind"] for e in detail["events"]], ["input", "progress", "answer"])

    def test_cancellation_requires_matching_task_and_sender(self):
        tasks = self.logs.parent / "tasks"
        tasks.mkdir()
        (tasks / "task-79.log").write_text(f"OpenAI Codex v1\r\nsession id: {C}\r\n")
        (tasks / "task-80.log").write_text(f"arbitrary output\nsession id: {B}\n")
        self.append(0, "USER_INPUT", "研究")
        self.append(79, "GENERIC", f"Tool is running as a background task with task id: {A}/task-79")
        message = f'[Message] timestamp=now sender={A}/task-79 priority=LOW content=Task id "{A}/task-79" was canceled with result:'
        self.append(80, "SYSTEM_MESSAGE", message.replace("sender="+A, "sender="+B))
        _, edges = ag.catalog(self.root)
        self.assertEqual(len(edges), 1)
        self.assertIsNone(edges[0]["cancellation"])
        self.append(81, "SYSTEM_MESSAGE", message)
        with patch.dict(server.ROOTS, gemini=self.root), patch.object(codex, "catalog", return_value=[
            dict(id=C, parent=None, status="unknown", turnStarted=1797328790)
        ]):
            nodes, _ = server.scan()
        self.assertEqual(nodes[C]["parent"], A)
        self.assertEqual(nodes[C]["status"], "interrupted")
        self.assertIn("步骤 81", nodes[C]["evidence"])

    def test_live_annotations_hide_branch_and_restore_without_log_write(self):
        self.append(0, "USER_INPUT", "开始")
        self.append(1, "PLANNER_RESPONSE", tool_calls=[
            {"name": "run_command", "args": {"CommandLine": "codex exec review"}}])
        self.append(2, "GENERIC", f"Command output:\nOpenAI Codex v1\nsession id: {B}\n")
        # Use a separate brain/ directory so annotations live inside the temporary home.
        brain = self.root / "brain"
        brain.mkdir()
        (self.root / A).rename(brain / A)
        annotations = self.root / "annotations"
        annotations.mkdir()
        meta = annotations / f"{A}.pbtxt"
        children = [dict(id=C, parent=B, archived=False), dict(id=B, parent=None, archived=False)]
        with patch.dict(server.ROOTS, gemini=brain), patch.object(codex, "catalog", return_value=children):
            meta.write_text('title:"示例 archived:true" archived:false')
            nodes, _ = server.scan()
            self.assertEqual(nodes[A]["title"], "示例 archived:true")
            self.assertEqual(nodes[B]["parent"], A)
            self.assertEqual(nodes[B]["relation"], "delegate")
            meta.write_text('title:"示例" archived: true')
            nodes, body = server.scan()
            self.assertFalse(nodes)
            self.assertEqual(json.loads(body)["nodes"], [])
            meta.write_text('title:"恢复的对话"')
            self.assertEqual(set(server.scan()[0]), {A, B, C})

    def test_archived_intermediate_hides_only_its_descendants(self):
        nodes = {
            C: dict(parent=B, status="running", archived=False),
            B: dict(parent=A, relation="attached", archived=True),
            A: dict(parent=None, archived=False),
            "sibling": dict(parent=A, archived=False),
        }
        self.assertEqual(set(server.visible_sessions(nodes)), {A, "sibling"})
        nodes[A]["archived"] = True
        self.assertFalse(server.visible_sessions(nodes))

    def test_paginated_history_and_private_types(self):
        sessions = self.root / "sessions"
        sessions.mkdir()
        (sessions / f"rollout-2026-{A}_{B}.jsonl.zst").touch()
        self.assertEqual(codex._segments(self.root)[A], {B})
        db = sqlite3.connect(self.root / "thread_history_1.sqlite")
        db.executescript("""
          CREATE TABLE thread_turns(thread_id,turn_id,status,started_at,completed_at,duration_ms,
              error_json,final_agent_item_id,rollout_ordinal);
          CREATE TABLE thread_items(thread_id,turn_id,rollout_ordinal INTEGER,item_type,
              created_at_ms,completed_at_ms,item_id,item_json);
        """)
        for uid, start in ((B, 20), (A, 10)):
            db.execute("INSERT INTO thread_turns VALUES (?,?,?,?,?,?,?,?,?)",
                       (uid, uid, "completed", start, start+1, 1000, None, "answer", 0))
            for i, (kind, data) in enumerate([
                ("userMessage", {"content": [{"type": "text", "text": "request\n"}]}),
                ("reasoning", {"text": "private"}),
                ("commandExecution", {"type": "commandExecution", "command": "pwd", "aggregatedOutput": "result"}),
                ("agentMessage", {"text": "answer "+uid})]):
                db.execute("INSERT INTO thread_items VALUES (?,?,?,?,?,?,?,?)",
                           (uid, uid, i, kind, start*1000, None, "answer" if i==3 else str(i), json.dumps(data)))
        db.commit()
        db.close()
        node = dict(segments=[A,B], status="completed")
        events = codex.detail(self.root, node)["events"]
        self.assertEqual([e["text"] for e in events if e["kind"]=="answer"], ["answer "+A, "answer "+B])
        self.assertEqual(events[0]["text"], "request\n")
        self.assertNotIn("private", str(events))
        self.assertNotIn("result", str(events))
        self.assertIn("result", codex.tool(self.root, node, B+":2"))
        for key in [A+":1", C+":2"]:
            with self.assertRaises(KeyError):
                codex.tool(self.root, node, key)


if __name__ == "__main__":
    unittest.main()
