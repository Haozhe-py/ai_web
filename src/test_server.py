"""Small standard-library tests for the chat backend.

Run from the project root:

    python3 -m unittest discover -s src -p "test_*.py"
"""

from __future__ import annotations

import sqlite3
import tempfile
import unittest
from pathlib import Path

from server import MAX_TITLE_CHARS, ChatStore, make_title, reply_shell


class ReplyShellTests(unittest.TestCase):
    def test_fixed_reply_is_exact(self) -> None:
        self.assertEqual(reply_shell("你好"), "<think>好的！</think>好的！")
        self.assertEqual(
            reply_shell("hello", [{"role": "user", "content": "hi"}]),
            "<think>好的！</think>好的！",
        )


class ChatStoreTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.db_path = Path(self._tmp.name) / "test-chat.db"
        self.store = ChatStore(self.db_path)

    def test_chat_round_trip_and_persistence(self) -> None:
        result = self.store.send_chat(None, "第一条\n消息")

        self.assertTrue(result["created"])
        self.assertEqual(result["assistant_message"]["content"], "<think>好的！</think>好的！")
        self.assertEqual(result["session"]["message_count"], 2)
        self.assertEqual(result["session"]["title"], "第一条 消息")

        session_id = result["session"]["id"]
        reopened = ChatStore(self.db_path).get_session(session_id)
        self.assertIsNotNone(reopened)
        assert reopened is not None
        self.assertEqual([item["role"] for item in reopened["messages"]], ["user", "assistant"])
        self.assertEqual(
            [item["content"] for item in reopened["messages"]],
            ["第一条\n消息", "<think>好的！</think>好的！"],
        )

    def test_follow_up_messages_update_the_same_session(self) -> None:
        first = self.store.send_chat(None, "第一轮")
        session_id = first["session"]["id"]
        second = self.store.send_chat(session_id, "第二轮")

        self.assertFalse(second["created"])
        self.assertEqual(second["session"]["message_count"], 4)
        session = self.store.get_session(session_id)
        assert session is not None
        self.assertEqual(len(session["messages"]), 4)
        self.assertEqual(session["messages"][-1]["content"], "<think>好的！</think>好的！")

    def test_rename_session(self) -> None:
        result = self.store.send_chat(None, "原标题")
        session_id = result["session"]["id"]
        original_updated_at = result["session"]["updated_at"]

        renamed = self.store.rename_session(session_id, "新标题")
        self.assertIsNotNone(renamed)
        assert renamed is not None
        self.assertEqual(renamed["title"], "新标题")
        self.assertEqual(renamed["updated_at"], original_updated_at)
        self.assertIsNone(self.store.rename_session("missing", "标题"))

        session = self.store.get_session(session_id)
        assert session is not None
        self.assertEqual(session["title"], "新标题")

    def test_delete_cascades_messages(self) -> None:
        result = self.store.send_chat(None, "待删除")
        session_id = result["session"]["id"]
        self.assertTrue(self.store.delete_session(session_id))
        self.assertIsNone(self.store.get_session(session_id))
        self.assertEqual(self.store.list_sessions(), [])
        self.assertFalse(self.store.delete_session(session_id))

    def test_title_is_single_line_and_truncated(self) -> None:
        title = make_title("  a\n\n b   c  ")
        self.assertEqual(title, "a b c")
        self.assertEqual(
            make_title("**加粗标题** 与行内公式 $E=mc^2$"),
            "加粗标题 与行内公式",
        )
        self.assertEqual(make_title("**高亮** 公式 $x$ 。"), "高亮 公式。")
        self.assertEqual(make_title("<script>alert(1)</script> 安全标题"), "安全标题")
        math_only_title = make_title("$$\n\\int_0^1 x^2\n$$")
        self.assertTrue(math_only_title.startswith("会话 "))
        self.assertEqual(len(make_title("长" * (MAX_TITLE_CHARS + 10))), MAX_TITLE_CHARS + 1)
        self.assertTrue(make_title("长" * (MAX_TITLE_CHARS + 10)).endswith("…"))

    def test_legacy_default_title_is_repaired(self) -> None:
        timestamp = "2026-01-01T00:00:00.000Z"
        with sqlite3.connect(self.db_path) as conn:
            conn.execute(
                "INSERT INTO sessions (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)",
                ("legacy", "新会话", timestamp, timestamp),
            )
            conn.execute(
                """
                INSERT INTO messages (session_id, role, content, created_at)
                VALUES (?, 'user', ?, ?)
                """,
                ("legacy", "**旧的第一条消息**", timestamp),
            )

        repaired = ChatStore(self.db_path).get_session("legacy")
        assert repaired is not None
        self.assertEqual(repaired["title"], "旧的第一条消息")


if __name__ == "__main__":
    unittest.main()
