#!/usr/bin/env python3
"""A tiny local AI chat server.

The frontend lives in ``src/static``.  This module only uses the Python
standard library: an HTTP server for the JSON API and static assets, plus
SQLite for durable conversation storage.

The "AI" itself is intentionally a shell function (``reply_shell``) that
always answers with the fixed string "好的！".  Replace that one function to
plug in a real model later.
"""

from __future__ import annotations

import argparse
import json
import mimetypes
import re
import sqlite3
import sys
import traceback
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlparse

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
DEFAULT_DATA_DIR = BASE_DIR / "data"

MAX_BODY_BYTES = 1 * 1024 * 1024
MAX_MESSAGE_CHARS = 20_000
MAX_TITLE_CHARS = 32
MAX_RENAME_CHARS = 80

FIXED_REPLY = "<think>好的！</think>好的！"


# ---------------------------------------------------------------------------
# Mock AI: one shell function to replace when a real model is available
# ---------------------------------------------------------------------------


def _always_ok() -> str:
    """The only behaviour of the mock assistant."""
    return FIXED_REPLY


def reply_shell(_user_message: str, _history: list[dict[str, Any]] | None = None) -> str:
    """Reply shell function.

    Everything the chat endpoint knows about the model is contained here.
    It currently wraps the fixed-answer function and can later wrap a real
    LLM client without changing the HTTP/API layer.
    """

    return _always_ok()


# ---------------------------------------------------------------------------
# Persistence
# ---------------------------------------------------------------------------


def utc_now() -> str:
    """Return a lexicographically sortable UTC timestamp."""
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def fallback_title() -> str:
    """A timestamp-based name for messages without readable text."""
    return f"会话 {datetime.now().strftime('%m-%d %H:%M')}"


def make_title(text: str) -> str:
    """Build a readable session title from a Markdown/LaTeX message."""

    title = text
    title = re.sub(r"```[\s\S]*?```", " ", title)
    title = re.sub(r"~~~[\s\S]*?~~~", " ", title)
    title = re.sub(r"!\[[^\]]*\]\([^)]*\)", " ", title)
    title = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", title)
    title = re.sub(r"<(script|style)\b[^>]*>[\s\S]*?</\1>", " ", title, flags=re.IGNORECASE)
    title = re.sub(r"\$\$[\s\S]*?\$\$", " ", title)
    title = re.sub(r"\\\[[\s\S]*?\\\]", " ", title)
    title = re.sub(r"(?<!\\)\$(?!\$)[^$\n]+?\$", " ", title)
    title = re.sub(r"\\\(.*?\\\)", " ", title)
    title = re.sub(r"(?m)^\s{0,3}(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)", "", title)
    title = re.sub(r"<[^>]+>", " ", title)
    title = re.sub(r"[*_~`]+", "", title)
    title = " ".join(title.split()).strip()
    title = re.sub(r"\s+([，。！？；：、,.!?;:])", r"\1", title)
    if not title:
        return fallback_title()
    if len(title) > MAX_TITLE_CHARS:
        title = title[:MAX_TITLE_CHARS].rstrip() + "…"
    return title


class ChatStore:
    """Small SQLite-backed repository for sessions and messages."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._initialize()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path, timeout=10)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        conn.execute("PRAGMA journal_mode = WAL")
        conn.execute("PRAGMA synchronous = NORMAL")
        return conn

    @contextmanager
    def _connection(self):
        """Open a connection, commit on success, roll back on error, and close it."""

        conn = self._connect()
        try:
            with conn:
                yield conn
        finally:
            conn.close()

    def _initialize(self) -> None:
        with self._connection() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS sessions (
                    id         TEXT PRIMARY KEY,
                    title      TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS messages (
                    id         INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                    role       TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
                    content    TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_messages_session
                    ON messages(session_id, id);
                CREATE INDEX IF NOT EXISTS idx_sessions_updated
                    ON sessions(updated_at DESC);
                """
            )
            self._repair_default_titles(conn)

    @staticmethod
    def _repair_default_titles(conn: sqlite3.Connection) -> None:
        """Replace legacy placeholder titles with a title from the first message."""

        rows = conn.execute(
            "SELECT id FROM sessions WHERE TRIM(title) = '' OR title = '新会话'"
        ).fetchall()
        for row in rows:
            session_id = row["id"]
            first_message = conn.execute(
                """
                SELECT content FROM messages
                WHERE session_id = ? AND role = 'user'
                ORDER BY id ASC LIMIT 1
                """,
                (session_id,),
            ).fetchone()
            title = make_title(first_message["content"]) if first_message else fallback_title()
            conn.execute("UPDATE sessions SET title = ? WHERE id = ?", (title, session_id))

    @staticmethod
    def _session_row(row: sqlite3.Row) -> dict[str, Any]:
        data = dict(row)
        if "message_count" in data:
            data["message_count"] = int(data["message_count"])
        return data

    @staticmethod
    def _message_row(row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": row["id"],
            "session_id": row["session_id"],
            "role": row["role"],
            "content": row["content"],
            "created_at": row["created_at"],
        }

    def list_sessions(self) -> list[dict[str, Any]]:
        with self._connection() as conn:
            rows = conn.execute(
                """
                SELECT s.id, s.title, s.created_at, s.updated_at,
                       COUNT(m.id) AS message_count
                FROM sessions AS s
                LEFT JOIN messages AS m ON m.session_id = s.id
                GROUP BY s.id
                ORDER BY s.updated_at DESC, s.rowid DESC
                """
            ).fetchall()
        return [self._session_row(row) for row in rows]

    def get_session(self, session_id: str) -> dict[str, Any] | None:
        with self._connection() as conn:
            row = conn.execute(
                "SELECT id, title, created_at, updated_at FROM sessions WHERE id = ?",
                (session_id,),
            ).fetchone()
            if row is None:
                return None
            messages = conn.execute(
                """
                SELECT id, session_id, role, content, created_at
                FROM messages WHERE session_id = ? ORDER BY id ASC
                """,
                (session_id,),
            ).fetchall()
        session = self._session_row(row)
        session["message_count"] = len(messages)
        session["messages"] = [self._message_row(item) for item in messages]
        return session

    def delete_session(self, session_id: str) -> bool:
        with self._connection() as conn:
            cursor = conn.execute("DELETE FROM sessions WHERE id = ?", (session_id,))
            return cursor.rowcount > 0

    def rename_session(self, session_id: str, title: str) -> dict[str, Any] | None:
        """Rename a session without changing its place in the history order."""

        with self._connection() as conn:
            cursor = conn.execute(
                "UPDATE sessions SET title = ? WHERE id = ?",
                (title, session_id),
            )
            if cursor.rowcount <= 0:
                return None
            row = conn.execute(
                "SELECT id, title, created_at, updated_at FROM sessions WHERE id = ?",
                (session_id,),
            ).fetchone()
            message_count = int(
                conn.execute(
                    "SELECT COUNT(*) FROM messages WHERE session_id = ?",
                    (session_id,),
                ).fetchone()[0]
            )

        session = self._session_row(row)
        session["message_count"] = message_count
        return session

    def send_chat(self, session_id: str | None, content: str) -> dict[str, Any]:
        """Persist the user turn, wrap a reply, persist it, and return the turn."""

        created = False
        now = utc_now()

        with self._connection() as conn:
            if session_id:
                row = conn.execute(
                    "SELECT id, title, created_at, updated_at FROM sessions WHERE id = ?",
                    (session_id,),
                ).fetchone()
                if row is None:
                    raise LookupError("会话不存在")
                history_rows = conn.execute(
                    "SELECT role, content FROM messages WHERE session_id = ? ORDER BY id ASC",
                    (session_id,),
                ).fetchall()
                history = [dict(item) for item in history_rows]
            else:
                session_id = uuid.uuid4().hex
                title = make_title(content)
                conn.execute(
                    "INSERT INTO sessions (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)",
                    (session_id, title, now, now),
                )
                history = []
                created = True

            user_created_at = utc_now()
            user_cursor = conn.execute(
                "INSERT INTO messages (session_id, role, content, created_at) VALUES (?, 'user', ?, ?)",
                (session_id, content, user_created_at),
            )

            # The model boundary is intentionally this single shell function.
            reply_text = reply_shell(content, history)

            assistant_created_at = utc_now()
            assistant_cursor = conn.execute(
                "INSERT INTO messages (session_id, role, content, created_at) VALUES (?, 'assistant', ?, ?)",
                (session_id, reply_text, assistant_created_at),
            )
            conn.execute(
                "UPDATE sessions SET updated_at = ? WHERE id = ?",
                (assistant_created_at, session_id),
            )

            session_row = conn.execute(
                "SELECT id, title, created_at, updated_at FROM sessions WHERE id = ?",
                (session_id,),
            ).fetchone()
            message_count = int(
                conn.execute(
                    "SELECT COUNT(*) FROM messages WHERE session_id = ?",
                    (session_id,),
                ).fetchone()[0]
            )

        session = self._session_row(session_row)
        session["message_count"] = message_count
        return {
            "created": created,
            "session": session,
            "user_message": {
                "id": user_cursor.lastrowid,
                "session_id": session_id,
                "role": "user",
                "content": content,
                "created_at": user_created_at,
            },
            "assistant_message": {
                "id": assistant_cursor.lastrowid,
                "session_id": session_id,
                "role": "assistant",
                "content": reply_text,
                "created_at": assistant_created_at,
            },
        }


# ---------------------------------------------------------------------------
# HTTP application
# ---------------------------------------------------------------------------


class ApiError(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


class ChatRequestHandler(BaseHTTPRequestHandler):
    server_version = "LocalAIChat/1.0"
    protocol_version = "HTTP/1.1"

    # Set by create_server().
    store: ChatStore
    static_dir: Path

    def log_message(self, fmt: str, *args: Any) -> None:
        stamp = datetime.now().strftime("%H:%M:%S")
        sys.stderr.write(f"[{stamp}] {self.address_string()} {fmt % args}\n")

    # -- response helpers ---------------------------------------------------

    def _send_bytes(
        self,
        body: bytes,
        status: int = 200,
        content_type: str = "application/octet-stream",
        extra_headers: dict[str, str] | None = None,
    ) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        if extra_headers:
            for key, value in extra_headers.items():
                self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def _send_json(self, payload: Any, status: int = 200) -> None:
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self._send_bytes(
            body,
            status=status,
            content_type="application/json; charset=utf-8",
            extra_headers={
                "Cache-Control": "no-store",
                "X-Frame-Options": "SAMEORIGIN",
            },
        )

    def _error(self, status: int, message: str) -> None:
        self._send_json({"error": message}, status=status)

    # -- request helpers ----------------------------------------------------

    def _read_json(self) -> dict[str, Any]:
        content_type = self.headers.get("Content-Type", "")
        if "application/json" not in content_type.lower():
            raise ApiError(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "请求体必须是 JSON")
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError as exc:
            raise ApiError(HTTPStatus.BAD_REQUEST, "无效的 Content-Length") from exc
        if length <= 0:
            raise ApiError(HTTPStatus.BAD_REQUEST, "请求体不能为空")
        if length > MAX_BODY_BYTES:
            raise ApiError(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "请求体过大")
        raw = self.rfile.read(length)
        try:
            payload = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise ApiError(HTTPStatus.BAD_REQUEST, "JSON 格式错误") from exc
        if not isinstance(payload, dict):
            raise ApiError(HTTPStatus.BAD_REQUEST, "请求体必须是 JSON 对象")
        return payload

    @staticmethod
    def _route_parts(path: str) -> list[str]:
        return [unquote(part) for part in path.split("/") if part]

    # -- API routes ---------------------------------------------------------

    def _handle_api_get(self, parts: list[str]) -> None:
        if parts == ["api", "health"]:
            self._send_json({"ok": True, "service": "local-ai-chat"})
            return
        if parts == ["api", "sessions"]:
            self._send_json({"sessions": self.store.list_sessions()})
            return
        if len(parts) == 3 and parts[:2] == ["api", "sessions"]:
            session = self.store.get_session(parts[2])
            if session is None:
                raise ApiError(HTTPStatus.NOT_FOUND, "会话不存在")
            self._send_json({"session": session})
            return
        raise ApiError(HTTPStatus.NOT_FOUND, "接口不存在")

    def _handle_api_post(self, parts: list[str]) -> None:
        if parts == ["api", "chat"]:
            payload = self._read_json()
            content = payload.get("content")
            session_id = payload.get("session_id")

            if not isinstance(content, str) or not content.strip():
                raise ApiError(HTTPStatus.BAD_REQUEST, "消息不能为空")
            content = content.strip()
            if len(content) > MAX_MESSAGE_CHARS:
                raise ApiError(HTTPStatus.BAD_REQUEST, f"消息不能超过 {MAX_MESSAGE_CHARS} 个字符")
            if session_id is not None and not isinstance(session_id, str):
                raise ApiError(HTTPStatus.BAD_REQUEST, "session_id 格式错误")

            try:
                result = self.store.send_chat(session_id or None, content)
            except LookupError as exc:
                raise ApiError(HTTPStatus.NOT_FOUND, str(exc)) from exc
            self._send_json(result)
            return
        raise ApiError(HTTPStatus.NOT_FOUND, "接口不存在")

    def _handle_api_delete(self, parts: list[str]) -> None:
        if len(parts) == 3 and parts[:2] == ["api", "sessions"]:
            if not self.store.delete_session(parts[2]):
                raise ApiError(HTTPStatus.NOT_FOUND, "会话不存在")
            self._send_json({"ok": True})
            return
        raise ApiError(HTTPStatus.NOT_FOUND, "接口不存在")

    def _handle_api_patch(self, parts: list[str]) -> None:
        if len(parts) == 3 and parts[:2] == ["api", "sessions"]:
            payload = self._read_json()
            title = payload.get("title")
            if not isinstance(title, str):
                raise ApiError(HTTPStatus.BAD_REQUEST, "title 格式错误")
            title = " ".join(title.split()).strip()
            if not title:
                raise ApiError(HTTPStatus.BAD_REQUEST, "会话名称不能为空")
            if len(title) > MAX_RENAME_CHARS:
                raise ApiError(
                    HTTPStatus.BAD_REQUEST,
                    f"会话名称不能超过 {MAX_RENAME_CHARS} 个字符",
                )
            session = self.store.rename_session(parts[2], title)
            if session is None:
                raise ApiError(HTTPStatus.NOT_FOUND, "会话不存在")
            self._send_json({"session": session})
            return
        raise ApiError(HTTPStatus.NOT_FOUND, "接口不存在")

    # -- static files -------------------------------------------------------

    def _serve_static(self, path: str) -> None:
        relative = "index.html" if path in ("", "/") else path.lstrip("/")
        candidate = (self.static_dir / relative).resolve()
        try:
            candidate.relative_to(self.static_dir.resolve())
        except ValueError:
            self._error(HTTPStatus.NOT_FOUND, "文件不存在")
            return

        if not candidate.is_file():
            # This is a single-page app; unknown non-asset paths go to index.
            if "." not in Path(relative).name:
                candidate = self.static_dir / "index.html"
            else:
                self._error(HTTPStatus.NOT_FOUND, "文件不存在")
                return

        try:
            body = candidate.read_bytes()
        except OSError:
            self._error(HTTPStatus.NOT_FOUND, "文件不存在")
            return

        guessed, _ = mimetypes.guess_type(candidate.name)
        content_type = guessed or "application/octet-stream"
        if content_type.startswith("text/") or content_type in {
            "application/javascript",
            "application/json",
            "image/svg+xml",
        }:
            content_type += "; charset=utf-8"

        cache = "no-cache" if candidate.name in {"index.html", "app.js", "style.css"} else "public, max-age=300"
        self._send_bytes(
            body,
            status=200,
            content_type=content_type,
            extra_headers={
                "Cache-Control": cache,
                "X-Frame-Options": "SAMEORIGIN",
                "Referrer-Policy": "same-origin",
            },
        )

    # -- HTTP verbs ---------------------------------------------------------

    def do_HEAD(self) -> None:  # noqa: N802 (BaseHTTPRequestHandler API)
        parsed = urlparse(self.path)
        if parsed.path.startswith("/api/"):
            self._send_json({"ok": True})
        else:
            self._serve_static(parsed.path)

    def do_GET(self) -> None:  # noqa: N802
        self._dispatch("GET")

    def do_POST(self) -> None:  # noqa: N802
        self._dispatch("POST")

    def do_DELETE(self) -> None:  # noqa: N802
        self._dispatch("DELETE")

    def do_PATCH(self) -> None:  # noqa: N802
        self._dispatch("PATCH")

    def _dispatch(self, method: str) -> None:
        parsed = urlparse(self.path)
        parts = self._route_parts(parsed.path)
        try:
            if parts and parts[0] == "api":
                if method == "GET":
                    self._handle_api_get(parts)
                elif method == "POST":
                    self._handle_api_post(parts)
                elif method == "DELETE":
                    self._handle_api_delete(parts)
                elif method == "PATCH":
                    self._handle_api_patch(parts)
                else:
                    self._error(HTTPStatus.METHOD_NOT_ALLOWED, "不支持的请求方法")
            elif method in {"GET", "HEAD"}:
                self._serve_static(parsed.path)
            else:
                self._error(HTTPStatus.METHOD_NOT_ALLOWED, "不支持的请求方法")
        except ApiError as exc:
            self._error(exc.status, exc.message)
        except Exception:  # pragma: no cover - defensive boundary
            traceback.print_exc()
            self._error(HTTPStatus.INTERNAL_SERVER_ERROR, "服务器内部错误")


def create_server(host: str, port: int, data_dir: Path) -> ThreadingHTTPServer:
    db_path = data_dir / "chat.db"
    store = ChatStore(db_path)

    handler = type(
        "BoundChatRequestHandler",
        (ChatRequestHandler,),
        {"store": store, "static_dir": STATIC_DIR},
    )
    httpd = ThreadingHTTPServer((host, port), handler)
    httpd.daemon_threads = True
    httpd.allow_reuse_address = True
    httpd.db_path = db_path  # type: ignore[attr-defined]
    return httpd


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Local AI chat (Python + SQLite)")
    parser.add_argument("--host", default="127.0.0.1", help="监听地址（默认 127.0.0.1）")
    parser.add_argument("--port", type=int, default=8000, help="监听端口（默认 8000）")
    parser.add_argument(
        "--data-dir",
        type=Path,
        default=DEFAULT_DATA_DIR,
        help="SQLite 数据目录（默认 src/data）",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    if not STATIC_DIR.is_dir():
        print(f"找不到前端目录：{STATIC_DIR}", file=sys.stderr)
        return 2

    try:
        httpd = create_server(args.host, args.port, args.data_dir)
    except OSError as exc:
        print(f"无法启动服务：{exc}", file=sys.stderr)
        return 1

    url = f"http://{args.host}:{args.port}"
    print("")
    print("  AI Chat 已启动")
    print(f"  地址：{url}")
    print(f"  数据：{httpd.db_path}")  # type: ignore[attr-defined]
    print("  按 Ctrl+C 停止")
    print("")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n正在停止…")
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
