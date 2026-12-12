# 本地 AI 聊天（DeepSeek Harness 风格）

一个可以直接运行的 AI 聊天网页示例：前端交互和视觉风格参考 DeepSeek Harness，后端使用 **Python 标准库 + SQLite**，不依赖第三方 Python 包。

当前“模型”是一个壳函数：无论用户发送什么，都固定回复：

```text
<think>好的！</think>好的！
```

前端会把 `<think>` 部分显示为可折叠的“深度思考”块，正文部分单独渲染。

## 快速开始

```bash
cd /path/to/ai_web
python3 src/server.py
```

然后打开：<http://127.0.0.1:8000>

可选参数：

```bash
python3 src/server.py --host 0.0.0.0 --port 8080 --data-dir ./src/data
```

- `--host`：监听地址，默认 `127.0.0.1`
- `--port`：监听端口，默认 `8000`
- `--data-dir`：SQLite 数据目录，默认 `src/data`

要求 Python 3.10+（代码使用了 `str | None` 类型标注）。本项目只在 Python 3.14 上实测过。

运行后端单元测试：

```bash
python3 -m unittest discover -s src -p "test_*.py" -v
```

## 功能

- 新会话：点击侧栏「新会话」或顶部品牌进入空白页，不额外产生空记录
- 会话历史：首次发送消息时自动创建会话，标题取自首条消息（会清理 Markdown/LaTeX 标记；无可用文本时使用唯一时间兜底，不会全部叫“新会话”）
- 旧数据修复：启动时会自动把历史遗留的“新会话”标题替换为首条消息内容
- 会话搜索：按标题实时过滤，支持清空搜索
- 会话操作：当前会话或鼠标悬停的会话显示圆形三点菜单，可「重命名」或「删除」（删除带确认弹窗）
- 本地持久化：会话与消息保存在 `src/data/chat.db`（SQLite，WAL 模式）
- 多轮消息、会话切换、深链接（`/#/s/<session-id>`）
- 深度思考块：解析 `<think>...</think>`，显示思考用时，可折叠/展开
- Markdown + LaTeX：用户消息、AI 正文和思考内容都支持 Markdown 与 KaTeX 公式
  - 行内公式：`$...$` 或 `\(...\)`
  - 块级公式：`$$...$$` 或 `\[...\]`
  - 代码块中的 `$` 不会被误当作公式
- 代码高亮：highlight.js，本地支持常见编程语言，并适配浅色 / 深色主题
  - 代码块顶部显示语言标签（如 Python、JavaScript），代码块内部可横向滚动
- 富文本安全渲染：marked + DOMPurify + KaTeX；原始 HTML 标签（例如 `<a>`）会按普通文字显示，不会被执行或吞掉
- 浅色 / 深色主题，首次跟随系统，手动切换后记住选择
- 三点菜单打开期间，对应会话的时间信息自动隐藏，避免与菜单重叠
- 响应式布局：桌面侧栏可收起，移动端侧栏为抽屉；三点按钮只在当前会话或悬停时出现
- 输入框自动增高，`Enter` 发送、`Shift + Enter` 换行，兼容中文输入法；输入区不再绘制高亮蓝框
- 消息复制、相对时间、发送中状态、错误提示

未实现：工作区、插件、账号、模型/模式切换、点赞/反馈等。

## 固定回复在哪里？

后端唯一与“模型”相关的边界在 `src/server.py`：

```python
def _always_ok() -> str:
    return FIXED_REPLY  # "<think>好的！</think>好的！"


def reply_shell(_user_message, _history=None) -> str:
    """回复壳函数；以后替换成真实模型调用即可。"""
    return _always_ok()
```

接入真实模型时只需要替换 `reply_shell()` 的实现，HTTP API、数据库和前端都不需要改动。

## HTTP API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/health` | 健康检查 |
| `GET` | `/api/sessions` | 按更新时间倒序列出会话 |
| `GET` | `/api/sessions/{id}` | 读取单个会话及全部消息 |
| `POST` | `/api/chat` | 发送消息；不传 `session_id` 时自动创建会话 |
| `PATCH` | `/api/sessions/{id}` | 重命名会话（JSON：`{"title":"..."}`） |
| `DELETE` | `/api/sessions/{id}` | 删除会话及其消息 |

发送消息：

```bash
curl -X POST http://127.0.0.1:8000/api/chat \
  -H 'Content-Type: application/json' \
  -d '{"content":"你好"}'
```

多轮会话只需回传首次响应中的 `session.id`：

```bash
curl -X POST http://127.0.0.1:8000/api/chat \
  -H 'Content-Type: application/json' \
  -d '{"session_id":"<session-id>","content":"再问一句"}'
```

重命名会话：

```bash
curl -X PATCH http://127.0.0.1:8000/api/sessions/<session-id> \
  -H 'Content-Type: application/json' \
  -d '{"title":"新的会话名称"}'
```

## 目录

```text
src/
├── server.py            # HTTP 服务、SQLite 存储、回复壳函数
├── test_server.py       # 标准库 unittest（固定回复、持久化、重命名、删除）
├── static/
│   ├── index.html       # 页面结构、SVG 图标、对话框
│   ├── style.css        # DSH 风格设计变量、Markdown/KaTeX/思考块样式
│   ├── app.js           # 会话、搜索、菜单、消息、Markdown/LaTeX、主题
│   └── vendor/          # 本地化的 marked、DOMPurify、highlight.js、KaTeX 及字体
└── data/                # 首次运行时自动生成 chat.db
```

## 说明

- 这是单机演示项目，没有鉴权和多用户隔离；默认只监听 `127.0.0.1`。
- 服务重启后历史记录仍然存在；删除操作会级联删除该会话的消息。
- 前端没有构建步骤。marked、DOMPurify、highlight.js、KaTeX 均已下载到 `src/static/vendor/`，离线也能正常渲染；不会在运行时请求 CDN。
- 第三方前端库版本与许可证见 `src/static/vendor/README.md`。
