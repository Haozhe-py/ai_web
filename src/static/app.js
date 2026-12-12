/* global window, document, localStorage, fetch, navigator, marked, DOMPurify, katex */

(() => {
  "use strict";

  // ---------------------------------------------------------------------
  // State + element references
  // ---------------------------------------------------------------------

  const state = {
    sessions: [],
    activeSessionId: null,
    messages: [],
    sending: false,
    loadToken: 0,
    searchQuery: "",
    pendingDeleteId: null,
    pendingDeleteTitle: "",
    pendingRenameId: null,
    renameSaving: false,
    toastTimer: null,
    dialogReturnFocus: null,
    renameReturnFocus: null,
    menuSessionId: null,
    menuAnchor: null,
    isComposing: false,
  };

  const $ = (id) => document.getElementById(id);

  const app = $("app");
  const sidebarBackdrop = $("sidebarBackdrop");
  const sidebarToggle = $("sidebarToggle");
  const collapseBtn = $("collapseBtn");
  const brandBtn = $("brandBtn");
  const newSessionBtn = $("newSessionBtn");
  const sessionList = $("sessionList");
  const sessionCount = $("sessionCount");
  const sessionEmpty = $("sessionEmpty");
  const sessionEmptyTitle = $("sessionEmptyTitle");
  const sessionEmptyHint = $("sessionEmptyHint");
  const sessionSearch = $("sessionSearch");
  const searchClear = $("searchClear");
  const sidebarScroll = $("sidebarScroll");
  const themeToggle = $("themeToggle");

  const topbarTitle = $("topbarTitle");
  const saveState = $("saveState");
  const saveLabel = saveState.querySelector(".save-label");

  const conversation = $("conversation");
  const heroStage = $("heroStage");
  const chatView = $("chatView");
  const chatScroll = $("chatScroll");
  const messageList = $("messageList");
  const composerForm = $("composerForm");
  const composer = $("composerForm");
  const composerInput = $("composerInput");
  const sendBtn = $("sendBtn");

  const toast = $("toast");
  const dialogLayer = $("dialogLayer");
  const dialogBackdrop = $("dialogBackdrop");
  const dialogClose = $("dialogClose");
  const dialogCancel = $("dialogCancel");
  const dialogConfirm = $("dialogConfirm");
  const dialogDesc = $("dialogDesc");

  const renameLayer = $("renameLayer");
  const renameBackdrop = $("renameBackdrop");
  const renameForm = $("renameForm");
  const renameClose = $("renameClose");
  const renameCancel = $("renameCancel");
  const renameSave = $("renameSave");
  const renameInput = $("renameInput");
  const renameError = $("renameError");

  const sessionMenu = $("sessionMenu");
  const menuRename = $("menuRename");
  const menuDelete = $("menuDelete");

  const mobileQuery = window.matchMedia("(max-width: 880px)");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const themeQuery = window.matchMedia("(prefers-color-scheme: dark)");

  // ---------------------------------------------------------------------
  // Small utilities
  // ---------------------------------------------------------------------

  function createIcon(name) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    use.setAttribute("href", `#${name}`);
    svg.appendChild(use);
    return svg;
  }

  function isMobile() {
    return mobileQuery.matches;
  }

  function parseDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function pad(number) {
    return String(number).padStart(2, "0");
  }

  function clockLabel(value) {
    const date = parseDate(value);
    if (!date) return "";
    const now = new Date();
    const sameDay =
      date.getFullYear() === now.getFullYear() &&
      date.getMonth() === now.getMonth() &&
      date.getDate() === now.getDate();
    const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
    if (sameDay) return time;
    if (date.getFullYear() === now.getFullYear()) {
      return `${date.getMonth() + 1}/${date.getDate()} ${time}`;
    }
    return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()} ${time}`;
  }

  function relativeTime(value) {
    const date = parseDate(value);
    if (!date) return "";
    const diff = Date.now() - date.getTime();
    if (diff < 60 * 1000) return "刚刚";
    if (diff < 60 * 60 * 1000) return `${Math.max(1, Math.floor(diff / 60000))}分钟`;
    if (diff < 24 * 60 * 60 * 1000) return `${Math.floor(diff / 3600000)}小时`;
    if (diff < 48 * 60 * 60 * 1000) return "昨天";
    if (diff < 7 * 24 * 60 * 60 * 1000) return `${Math.floor(diff / 86400000)}天`;

    const now = new Date();
    if (date.getFullYear() === now.getFullYear()) {
      return `${date.getMonth() + 1}月${date.getDate()}日`;
    }
    return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;
  }

  function fullTimeLabel(value) {
    const date = parseDate(value);
    if (!date) return "";
    return date.toLocaleString("zh-CN", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
  }

  function scrollToBottom(behavior = "auto") {
    window.requestAnimationFrame(() => {
      chatScroll.scrollTo({
        top: chatScroll.scrollHeight,
        behavior: behavior === "smooth" && !reducedMotion.matches ? "smooth" : "auto",
      });
    });
  }

  function focusComposer() {
    if (!isMobile()) {
      window.requestAnimationFrame(() => composerInput.focus({ preventScroll: true }));
    }
  }

  function autoResize() {
    composerInput.style.height = "auto";
    const next = Math.min(composerInput.scrollHeight, 200);
    composerInput.style.height = `${next}px`;
  }

  function provisionalTitle(value) {
    const title = String(value)
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/~~~[\s\S]*?~~~/g, " ")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
      .replace(/\$\$[\s\S]*?\$\$/g, " ")
      .replace(/\$[^$\n]*\$/g, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/[*_~`#>]+/g, "")
      .replace(/\s+/g, " ")
      .replace(/\s+([，。！？；：、,.!?;:])/g, "$1")
      .trim();
    if (!title) return "新的对话";
    return title.length > 32 ? `${title.slice(0, 32).trimEnd()}…` : title;
  }

  function setSaveState(kind) {
    saveState.classList.toggle("is-saving", kind === "saving");
    saveState.classList.toggle("is-error", kind === "error");
    if (kind === "saving") saveLabel.textContent = "保存中";
    else if (kind === "error") saveLabel.textContent = "保存失败";
    else saveLabel.textContent = "已保存";
  }

  function showToast(message, duration = 2600) {
    if (state.toastTimer) window.clearTimeout(state.toastTimer);
    toast.textContent = message;
    toast.classList.add("show");
    state.toastTimer = window.setTimeout(() => {
      toast.classList.remove("show");
      state.toastTimer = null;
    }, duration);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      showToast("已复制");
      return;
    } catch (_) {
      // Fallback for non-secure origins / older browsers.
    }
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch (_) {
      ok = false;
    }
    textarea.remove();
    showToast(ok ? "已复制" : "复制失败");
  }

  function escapeHtml(text) {
    return String(text).replace(
      /[&<>"']/g,
      (char) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[char],
    );
  }

  // ---------------------------------------------------------------------
  // Markdown + LaTeX rendering
  // ---------------------------------------------------------------------

  let markdownRenderSeq = 0;

  function isEscaped(text, index) {
    let count = 0;
    for (let cursor = index - 1; cursor >= 0 && text[cursor] === "\\"; cursor -= 1) {
      count += 1;
    }
    return count % 2 === 1;
  }

  function makeMathToken(store, tex, display) {
    const token = `DSHMATHTOKEN${markdownRenderSeq}N${store.length}Z`;
    store.push({ token, tex, display });
    return display ? `\n\n${token}\n\n` : token;
  }

  /** Pull $...$, $$...$$, \\(...\\) and \\[...\\] out of the text, skipping code. */
  function protectMath(source, store) {
    let output = "";
    let index = 0;
    const length = source.length;

    scan: while (index < length) {
      const char = source[index];

      // Fenced code blocks are copied verbatim so `$` inside code stays literal.
      if ((char === "`" || char === "~") && source.startsWith(char.repeat(3), index)) {
        const lineStart = source.lastIndexOf("\n", index - 1) + 1;
        if (source.slice(lineStart, index).trim() === "") {
          const fence = char.repeat(3);
          let searchFrom = index + 3;
          let closeIndex = -1;
          while (searchFrom <= length) {
            const candidate = source.indexOf(fence, searchFrom);
            if (candidate === -1) break;
            const candidateLineStart = source.lastIndexOf("\n", candidate - 1) + 1;
            if (source.slice(candidateLineStart, candidate).trim() === "") {
              closeIndex = candidate;
              break;
            }
            searchFrom = candidate + 3;
          }
          if (closeIndex !== -1) {
            const lineEnd = source.indexOf("\n", closeIndex);
            const end = lineEnd === -1 ? length : lineEnd;
            output += source.slice(index, end);
            index = end;
            continue scan;
          }
        }
      }

      // Inline code.
      if (char === "`") {
        let cursor = index + 1;
        while (cursor < length) {
          if (source[cursor] === "\\") {
            cursor += 2;
            continue;
          }
          if (source[cursor] === "`") break;
          cursor += 1;
        }
        if (cursor < length) {
          output += source.slice(index, cursor + 1);
          index = cursor + 1;
          continue scan;
        }
      }

      // $$...$$ and $...$
      if (char === "$" && !isEscaped(source, index)) {
        if (source[index + 1] === "$") {
          let cursor = index + 2;
          let closeIndex = -1;
          while (cursor < length) {
            const candidate = source.indexOf("$$", cursor);
            if (candidate === -1) break;
            if (!isEscaped(source, candidate)) {
              closeIndex = candidate;
              break;
            }
            cursor = candidate + 2;
          }
          if (closeIndex !== -1) {
            const tex = source.slice(index + 2, closeIndex).trim();
            if (tex) {
              output += makeMathToken(store, tex, true);
              index = closeIndex + 2;
              continue scan;
            }
          }
        } else {
          let cursor = index + 1;
          while (cursor < length) {
            if (source[cursor] === "\\") {
              cursor += 2;
              continue;
            }
            if (source[cursor] === "\n" || source[cursor] === "$") break;
            cursor += 1;
          }
          if (cursor < length && source[cursor] === "$" && !isEscaped(source, cursor)) {
            const raw = source.slice(index + 1, cursor);
            const tex = raw.trim();
            if (tex && raw === tex) {
              output += makeMathToken(store, tex, false);
              index = cursor + 1;
              continue scan;
            }
          }
        }
      }

      // LaTeX-style delimiters.
      if (char === "\\" && (source[index + 1] === "(" || source[index + 1] === "[")) {
        const display = source[index + 1] === "[";
        const closer = display ? "\\]" : "\\)";
        const end = source.indexOf(closer, index + 2);
        if (end !== -1) {
          const tex = source.slice(index + 2, end).trim();
          if (tex) {
            output += makeMathToken(store, tex, display);
            index = end + 2;
            continue scan;
          }
        }
      }

      output += char;
      index += 1;
    }

    return output;
  }

  function renderMath(tex, display) {
    if (window.katex && typeof window.katex.renderToString === "function") {
      try {
        return window.katex.renderToString(tex, {
          displayMode: display,
          throwOnError: false,
          strict: "ignore",
          trust: false,
          output: "htmlAndMathml",
        });
      } catch (_) {
        // Fall through to plain code below.
      }
    }
    return `<code>${escapeHtml(display ? `$$${tex}$$` : `$${tex}$`)}</code>`;
  }

  /**
   * Render Markdown, sanitise the generated HTML, then splice KaTeX into the
   * safe result. Raw HTML is escaped so text such as <a> stays visible.
   */
  let markedConfigured = false;

  function configureMarked() {
    if (markedConfigured || !window.marked || typeof window.marked.use !== "function") return;
    window.marked.use({
      renderer: {
        html(token) {
          return escapeHtml(token.text ?? token.raw ?? "");
        },
      },
    });
    markedConfigured = true;
  }

  function renderMarkdown(source) {
    const raw = String(source ?? "");
    if (!raw) return "";

    if (!window.marked || !window.DOMPurify) {
      return escapeHtml(raw).replace(/\n/g, "<br>");
    }

    configureMarked();
    markdownRenderSeq += 1;
    const math = [];
    const prepared = protectMath(raw, math);

    let html;
    try {
      html = window.marked.parse(prepared, { gfm: true, breaks: true });
    } catch (_) {
      html = escapeHtml(raw).replace(/\n/g, "<br>");
    }

    const safe = window.DOMPurify.sanitize(html, {
      USE_PROFILES: { html: true },
      FORBID_TAGS: [
        "style",
        "link",
        "meta",
        "base",
        "iframe",
        "object",
        "embed",
        "form",
        "input",
        "button",
        "textarea",
        "select",
        "option",
      ],
      FORBID_ATTR: ["style"],
      ALLOW_DATA_ATTR: false,
    });

    let output = safe;
    math.forEach((item) => {
      const rendered = renderMath(item.tex, item.display);
      if (item.display) {
        const paragraph = new RegExp(`<p>\\s*${item.token}\\s*</p>`, "g");
        output = output.replace(paragraph, rendered);
      }
      output = output.split(item.token).join(rendered);
    });
    return output;
  }

  function highlightCodeBlocks(root) {
    if (!window.hljs || typeof window.hljs.highlightElement !== "function") return;
    root.querySelectorAll("pre code").forEach((block) => {
      if (block.dataset.highlighted === "yes") return;
      try {
        window.hljs.highlightElement(block);
      } catch (_) {
        // A highlighting failure must never break the message.
      }
    });
  }

  function languageLabel(language) {
    const key = String(language || "").toLowerCase();
    const labels = {
      js: "JavaScript",
      javascript: "JavaScript",
      jsx: "JSX",
      ts: "TypeScript",
      typescript: "TypeScript",
      tsx: "TSX",
      py: "Python",
      python: "Python",
      sh: "Shell",
      shell: "Shell",
      bash: "Bash",
      zsh: "Shell",
      html: "HTML",
      xml: "XML",
      css: "CSS",
      scss: "SCSS",
      json: "JSON",
      jsonc: "JSON",
      yaml: "YAML",
      yml: "YAML",
      md: "Markdown",
      markdown: "Markdown",
      sql: "SQL",
      c: "C",
      cpp: "C++",
      "c++": "C++",
      csharp: "C#",
      cs: "C#",
      java: "Java",
      go: "Go",
      rust: "Rust",
      rs: "Rust",
      php: "PHP",
      ruby: "Ruby",
      rb: "Ruby",
      kotlin: "Kotlin",
      swift: "Swift",
      diff: "Diff",
      patch: "Diff",
      plaintext: "Text",
      text: "Text",
      txt: "Text",
    };
    return labels[key] || (key ? key : "Text");
  }

  function decorateCodeBlocks(root) {
    root.querySelectorAll("pre").forEach((pre) => {
      if (pre.parentElement && pre.parentElement.classList.contains("code-block")) return;

      const code = pre.querySelector("code");
      let language = "";
      if (code) {
        const languageClass = Array.from(code.classList).find((name) =>
          name.startsWith("language-"),
        );
        if (languageClass) language = languageClass.slice("language-".length);
      }

      const wrapper = document.createElement("div");
      wrapper.className = "code-block";

      const header = document.createElement("div");
      header.className = "code-block-header";

      const label = document.createElement("span");
      label.className = "code-block-language";
      label.textContent = languageLabel(language);
      header.appendChild(label);

      const parent = pre.parentNode;
      if (!parent) return;
      parent.insertBefore(wrapper, pre);
      wrapper.append(header, pre);
    });
  }

  function enhanceMarkdown(root) {
    root.querySelectorAll("a[href]").forEach((anchor) => {
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
    });
    root.querySelectorAll("img").forEach((image) => {
      image.loading = "lazy";
      image.decoding = "async";
      image.referrerPolicy = "no-referrer";
    });
    highlightCodeBlocks(root);
    decorateCodeBlocks(root);
  }

  function fillMarkdown(element, source) {
    element.innerHTML = renderMarkdown(source);
    enhanceMarkdown(element);
  }

  /** Parse leading <think> blocks and return the visible answer separately. */
  function parseThinkBlocks(raw) {
    let answer = String(raw ?? "");
    const blocks = [];
    const leadingPattern = /^\s*<think\b[^>]*>([\s\S]*?)<\/think>/i;

    while (true) {
      const match = leadingPattern.exec(answer);
      if (!match) break;
      const block = match[1].trim();
      if (block) blocks.push(block);
      answer = answer.slice(match[0].length);
    }

    if (blocks.length > 0) {
      return {
        hasThinking: true,
        thinking: blocks.join("\n\n"),
        answer: answer.trim(),
      };
    }

    const unclosed = answer.match(/^\s*<think\b[^>]*>/i);
    if (unclosed) {
      return {
        hasThinking: true,
        thinking: answer.slice(unclosed[0].length).trim(),
        answer: "",
      };
    }

    return { hasThinking: false, thinking: "", answer: answer.trim() };
  }

  function thinkingDuration(previousUser, assistant) {
    const start = previousUser ? parseDate(previousUser.created_at) : null;
    const end = assistant ? parseDate(assistant.created_at) : null;
    if (!start || !end) return 1;
    return Math.max(1, Math.round((end.getTime() - start.getTime()) / 1000));
  }

  // ---------------------------------------------------------------------
  // API
  // ---------------------------------------------------------------------

  async function api(path, options = {}) {
    const init = { method: options.method || "GET", headers: {} };
    if (options.body !== undefined) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(options.body);
    }
    let response;
    try {
      response = await fetch(path, init);
    } catch (_) {
      throw new Error("无法连接到本地服务，请确认 Python 后端正在运行");
    }
    let data = null;
    try {
      data = await response.json();
    } catch (_) {
      data = null;
    }
    if (!response.ok) {
      const message = data && typeof data.error === "string" ? data.error : `请求失败（${response.status}）`;
      throw new Error(message);
    }
    return data;
  }

  async function loadSessions({ silent = false } = {}) {
    try {
      const data = await api("/api/sessions");
      state.sessions = Array.isArray(data && data.sessions) ? data.sessions : [];
      renderSessions();
      return true;
    } catch (error) {
      if (!silent) showToast(`加载会话失败：${error.message}`);
      return false;
    }
  }

  // ---------------------------------------------------------------------
  // Session search + context menu
  // ---------------------------------------------------------------------

  function setSearchQuery(value, { focus = false } = {}) {
    state.searchQuery = value;
    sessionSearch.value = value;
    searchClear.hidden = value.length === 0;
    renderSessions();
    if (focus) sessionSearch.focus();
  }

  function closeSessionMenu({ restoreFocus = false } = {}) {
    const anchor = state.menuAnchor;
    sessionMenu.hidden = true;
    sessionMenu.removeAttribute("data-session-id");
    if (anchor) anchor.setAttribute("aria-expanded", "false");
    state.menuSessionId = null;
    state.menuAnchor = null;
    if (restoreFocus && anchor && anchor.isConnected) {
      anchor.focus({ preventScroll: true });
    }
  }

  function openSessionMenu(anchor, session) {
    if (state.sending) {
      showToast("请等待当前回复完成");
      return;
    }
    if (state.menuSessionId === session.id && !sessionMenu.hidden) {
      closeSessionMenu({ restoreFocus: true });
      return;
    }

    closeSessionMenu({ restoreFocus: false });
    state.menuSessionId = session.id;
    state.menuAnchor = anchor;
    sessionMenu.dataset.sessionId = session.id;
    sessionMenu.hidden = false;
    anchor.setAttribute("aria-expanded", "true");

    const margin = 8;
    const gap = 6;
    const anchorRect = anchor.getBoundingClientRect();
    sessionMenu.style.left = "0px";
    sessionMenu.style.top = "0px";
    const menuWidth = sessionMenu.offsetWidth;
    const menuHeight = sessionMenu.offsetHeight;
    let left = anchorRect.right - menuWidth;
    left = Math.max(margin, Math.min(left, window.innerWidth - menuWidth - margin));
    let top = anchorRect.bottom + gap;
    if (top + menuHeight > window.innerHeight - margin) {
      top = anchorRect.top - menuHeight - gap;
    }
    top = Math.max(margin, Math.min(top, window.innerHeight - menuHeight - margin));
    sessionMenu.style.left = `${Math.round(left)}px`;
    sessionMenu.style.top = `${Math.round(top)}px`;

    window.setTimeout(() => {
      if (!sessionMenu.hidden) menuRename.focus({ preventScroll: true });
    }, 0);
  }

  function currentMenuSession() {
    if (!state.menuSessionId) return null;
    return state.sessions.find((session) => session.id === state.menuSessionId) || null;
  }

  // ---------------------------------------------------------------------
  // Sidebar
  // ---------------------------------------------------------------------

  function getFilteredSessions() {
    const query = state.searchQuery.trim().toLowerCase();
    if (!query) return state.sessions;
    return state.sessions.filter((session) =>
      String(session.title).toLowerCase().includes(query),
    );
  }

  function renderSessions() {
    closeSessionMenu({ restoreFocus: false });
    sessionList.textContent = "";
    const fragment = document.createDocumentFragment();
    const sessions = getFilteredSessions();
    const hasQuery = state.searchQuery.trim().length > 0;

    sessions.forEach((session) => {
      const row = document.createElement("div");
      row.className = "session-row";
      row.dataset.sessionId = session.id;
      row.setAttribute("role", "listitem");
      if (session.id === state.activeSessionId) row.classList.add("active");

      const main = document.createElement("button");
      main.type = "button";
      main.className = "session-main";
      main.title = session.title;
      if (session.id === state.activeSessionId) main.setAttribute("aria-current", "true");

      const title = document.createElement("span");
      title.className = "session-title";
      title.textContent = session.title;

      const time = document.createElement("span");
      time.className = "session-time";
      time.textContent = relativeTime(session.updated_at);
      time.title = fullTimeLabel(session.updated_at);

      main.append(title, time);
      main.addEventListener("click", () => {
        if (state.sending) {
          showToast("请等待当前回复完成");
          return;
        }
        if (session.id !== state.activeSessionId) openSession(session.id);
      });

      const more = document.createElement("button");
      more.type = "button";
      more.className = "session-more";
      more.setAttribute("aria-label", `操作会话“${session.title}”`);
      more.setAttribute("aria-haspopup", "menu");
      more.setAttribute("aria-expanded", "false");
      more.title = "会话操作";
      more.appendChild(createIcon("i-more"));
      more.addEventListener("click", (event) => {
        event.stopPropagation();
        openSessionMenu(more, session);
      });

      row.append(main, more);
      fragment.appendChild(row);
    });

    sessionList.appendChild(fragment);

    if (state.sessions.length === 0) {
      sessionEmptyTitle.textContent = "还没有会话";
      sessionEmptyHint.textContent = "发送第一条消息后，记录会出现在这里。";
    } else if (sessions.length === 0) {
      sessionEmptyTitle.textContent = "没有找到相关会话";
      sessionEmptyHint.textContent = "换个关键词试试，或清除搜索。";
    }

    sessionEmpty.hidden = sessions.length > 0;
    if (hasQuery) {
      sessionCount.textContent = `${sessions.length}/${state.sessions.length}`;
      sessionCount.title = `匹配 ${sessions.length} 个，共 ${state.sessions.length} 个会话`;
    } else {
      sessionCount.textContent = state.sessions.length ? String(state.sessions.length) : "";
      sessionCount.title = state.sessions.length ? `共 ${state.sessions.length} 个会话` : "";
    }
  }

  function setSidebarState() {
    const mobile = isMobile();
    const collapsed = app.classList.contains("sidebar-collapsed");
    const open = app.classList.contains("sidebar-open");

    if (mobile) {
      sidebarToggle.setAttribute("aria-label", open ? "关闭侧栏" : "打开侧栏");
      sidebarToggle.title = open ? "关闭侧栏" : "打开侧栏";
      collapseBtn.setAttribute("aria-label", "关闭侧栏");
      collapseBtn.title = "关闭侧栏";
    } else {
      sidebarToggle.setAttribute("aria-label", collapsed ? "展开侧栏" : "收起侧栏");
      sidebarToggle.title = collapsed ? "展开侧栏" : "收起侧栏";
      collapseBtn.setAttribute("aria-label", "收起侧栏");
      collapseBtn.title = "收起侧栏";
    }
  }

  function toggleSidebar() {
    if (isMobile()) {
      app.classList.toggle("sidebar-open");
    } else {
      app.classList.toggle("sidebar-collapsed");
      try {
        localStorage.setItem(
          "deepseek-chat-sidebar",
          app.classList.contains("sidebar-collapsed") ? "collapsed" : "expanded",
        );
      } catch (_) {
        // localStorage can be unavailable in private contexts.
      }
    }
    setSidebarState();
  }

  function closeSidebarOnMobile() {
    if (isMobile()) app.classList.remove("sidebar-open");
    setSidebarState();
  }

  // ---------------------------------------------------------------------
  // Theme
  // ---------------------------------------------------------------------

  function updateThemeChrome() {
    const theme = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", theme === "dark" ? "#151517" : "#ffffff");
    themeToggle.setAttribute("aria-label", theme === "dark" ? "切换到浅色主题" : "切换到深色主题");
    themeToggle.title = theme === "dark" ? "切换到浅色主题" : "切换到深色主题";
  }

  function setTheme(theme, persist = true) {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    if (persist) {
      try {
        localStorage.setItem("deepseek-chat-theme", theme);
      } catch (_) {
        // Ignore storage errors.
      }
    }
    updateThemeChrome();
  }

  function toggleTheme() {
    setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
  }

  // ---------------------------------------------------------------------
  // Conversation rendering
  // ---------------------------------------------------------------------

  function setConversationMode(mode, title = "新会话") {
    const active = mode === "active";
    conversation.dataset.mode = active ? "active" : "hero";
    chatView.hidden = !active;
    heroStage.hidden = active;
    app.classList.toggle("is-active", active);
    topbarTitle.textContent = title;
    topbarTitle.title = title;
    document.title = active && title ? `${title} — DeepSeek Chat` : "DeepSeek Chat";
  }

  function makeMeta(message, copyContent = message.content) {
    const meta = document.createElement("div");
    meta.className = "message-meta";

    const time = document.createElement("span");
    time.textContent = clockLabel(message.created_at);
    time.title = fullTimeLabel(message.created_at);
    meta.appendChild(time);

    const copy = document.createElement("button");
    copy.type = "button";
    copy.setAttribute("aria-label", "复制消息");
    copy.title = "复制";
    copy.appendChild(createIcon("i-copy"));
    copy.addEventListener("click", () => copyText(copyContent));
    meta.appendChild(copy);

    return meta;
  }

  let thinkSeq = 0;

  function makeThinkBlock(thinking, seconds) {
    thinkSeq += 1;
    const contentId = `think-content-${thinkSeq}`;

    const block = document.createElement("div");
    block.className = "think-block";

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "think-toggle";
    toggle.setAttribute("aria-expanded", "true");
    toggle.setAttribute("aria-controls", contentId);

    const icon = document.createElement("span");
    icon.className = "think-atom";
    icon.appendChild(createIcon("i-atom"));

    const label = document.createElement("span");
    label.className = "think-label";
    label.textContent = `已思考（用时 ${seconds} 秒）`;

    const chevron = document.createElement("span");
    chevron.className = "think-chevron";
    chevron.appendChild(createIcon("i-chevron-down"));

    toggle.append(icon, label, chevron);

    const content = document.createElement("div");
    content.className = "think-content";
    content.id = contentId;

    const body = document.createElement("div");
    body.className = "think-markdown markdown-body";
    fillMarkdown(body, thinking);

    content.append(body);
    block.append(toggle, content);

    toggle.addEventListener("click", () => {
      const expanded = toggle.getAttribute("aria-expanded") === "true";
      toggle.setAttribute("aria-expanded", expanded ? "false" : "true");
      content.hidden = expanded;
      block.classList.toggle("is-collapsed", expanded);
    });

    return block;
  }

  function makeUserRow(message) {
    const row = document.createElement("div");
    row.className = "user-row";

    const bubble = document.createElement("div");
    bubble.className = "user-bubble";

    const markdown = document.createElement("div");
    markdown.className = "markdown-body user-markdown";
    fillMarkdown(markdown, message.content);

    bubble.appendChild(markdown);
    row.append(bubble, makeMeta(message));
    return row;
  }

  function makeAssistantRow(message, { previousUser = null } = {}) {
    const row = document.createElement("div");
    row.className = "assistant-row";
    const parsed = parseThinkBlocks(message.content);

    if (parsed.hasThinking && parsed.thinking) {
      row.appendChild(makeThinkBlock(parsed.thinking, thinkingDuration(previousUser, message)));
    }

    if (parsed.answer) {
      const content = document.createElement("div");
      content.className = "assistant-copy markdown-body";
      fillMarkdown(content, parsed.answer);
      row.appendChild(content);
    }

    row.appendChild(makeMeta(message, parsed.answer || parsed.thinking || message.content));
    return row;
  }

  function createTurn() {
    const turn = document.createElement("div");
    turn.className = "turn";
    return turn;
  }

  function appendUserTurn(message) {
    const turn = createTurn();
    turn.appendChild(makeUserRow(message));
    messageList.appendChild(turn);
    return turn;
  }

  function appendAssistantMessage(turn, message, previousUser = null) {
    turn.appendChild(makeAssistantRow(message, { previousUser }));
  }

  function appendTyping(turn) {
    const row = document.createElement("div");
    row.className = "assistant-row";
    row.setAttribute("aria-label", "AI 助手正在回复");

    const typing = document.createElement("div");
    typing.className = "typing";
    typing.setAttribute("role", "status");
    typing.setAttribute("aria-label", "正在回复");
    for (let index = 0; index < 3; index += 1) {
      typing.appendChild(document.createElement("span"));
    }
    row.appendChild(typing);
    turn.appendChild(row);
    return row;
  }

  function appendError(turn, message, originalText) {
    const row = document.createElement("div");
    row.className = "message-error";
    row.setAttribute("role", "alert");

    const copy = document.createElement("span");
    copy.textContent = `发送失败：${message}`;

    const action = document.createElement("button");
    action.type = "button";
    action.textContent = "重新编辑";
    action.addEventListener("click", () => {
      turn.remove();
      composerInput.value = originalText;
      autoResize();
      updateSendButton();
      composerInput.focus();
      scrollToBottom();
    });

    row.append(copy, action);
    turn.appendChild(row);
  }

  function renderMessages(messages) {
    messageList.textContent = "";
    let currentTurn = null;
    let previousUser = null;

    messages.forEach((message) => {
      if (message.role === "user") {
        previousUser = message;
        currentTurn = createTurn();
        currentTurn.appendChild(makeUserRow(message));
        messageList.appendChild(currentTurn);
      } else if (message.role === "assistant") {
        if (!currentTurn) {
          currentTurn = createTurn();
          messageList.appendChild(currentTurn);
        }
        currentTurn.appendChild(makeAssistantRow(message, { previousUser }));
      }
    });
  }

  function updateSendButton() {
    sendBtn.disabled = state.sending || composerInput.value.trim().length === 0;
  }

  function setSending(value) {
    state.sending = value;
    composer.classList.toggle("is-sending", value);
    composerInput.setAttribute("aria-busy", value ? "true" : "false");
    updateSendButton();
  }

  // ---------------------------------------------------------------------
  // Navigation
  // ---------------------------------------------------------------------

  function hashSessionId() {
    const match = window.location.hash.match(/^#\/s\/([A-Za-z0-9_-]+)$/);
    return match ? match[1] : "";
  }

  function replaceHash(sessionId) {
    const next = sessionId ? `#/s/${encodeURIComponent(sessionId)}` : `${window.location.pathname}${window.location.search}`;
    window.history.replaceState(null, "", next);
  }

  function showHero({ updateHash = true, focus = true } = {}) {
    state.activeSessionId = null;
    state.messages = [];
    setConversationMode("hero");
    messageList.textContent = "";
    renderSessions();
    setSaveState("saved");
    if (updateHash) replaceHash("");
    closeSidebarOnMobile();
    autoResize();
    updateSendButton();
    if (focus) focusComposer();
  }

  async function openSession(sessionId, { updateHash = true, focus = true } = {}) {
    if (state.sending) {
      showToast("请等待当前回复完成");
      return;
    }
    const token = ++state.loadToken;
    try {
      const data = await api(`/api/sessions/${encodeURIComponent(sessionId)}`);
      if (token !== state.loadToken) return;
      const session = data && data.session;
      if (!session) throw new Error("会话数据不完整");

      state.activeSessionId = session.id;
      state.messages = Array.isArray(session.messages) ? session.messages : [];
      setConversationMode("active", session.title);
      renderMessages(state.messages);
      renderSessions();
      setSaveState("saved");
      if (updateHash) replaceHash(session.id);
      closeSidebarOnMobile();
      scrollToBottom();
      if (focus) focusComposer();
    } catch (error) {
      if (token !== state.loadToken) return;
      showToast(`打开会话失败：${error.message}`);
      if (hashSessionId() === sessionId) replaceHash("");
      showHero({ updateHash: false });
    }
  }

  function startNewSession() {
    if (state.sending) {
      showToast("请等待当前回复完成");
      return;
    }
    state.loadToken += 1;
    composerInput.value = "";
    composerInput.style.height = "";
    showHero({ updateHash: true, focus: true });
    closeSidebarOnMobile();
    autoResize();
    updateSendButton();
  }

  // ---------------------------------------------------------------------
  // Sending
  // ---------------------------------------------------------------------

  async function sendMessage() {
    if (state.sending) return;
    const text = composerInput.value.trim();
    if (!text) return;

    const existingSessionId = state.activeSessionId;
    const optimisticUserMessage = {
      role: "user",
      content: text,
      created_at: new Date().toISOString(),
    };

    setSending(true);
    setSaveState("saving");
    composerInput.value = "";
    autoResize();
    updateSendButton();

    // Drop any unsaved failed attempts so a new send starts from a clean flow.
    messageList.querySelectorAll(".turn").forEach((item) => {
      if (item.querySelector(".message-error")) item.remove();
    });

    if (!existingSessionId) {
      setConversationMode("active", provisionalTitle(text));
    }

    const turn = appendUserTurn(optimisticUserMessage);
    const typing = appendTyping(turn);
    scrollToBottom("smooth");

    try {
      const data = await api("/api/chat", {
        method: "POST",
        body: { session_id: existingSessionId, content: text },
      });

      typing.remove();
      if (data && data.assistant_message) {
        appendAssistantMessage(turn, data.assistant_message, optimisticUserMessage);
        state.messages.push(optimisticUserMessage, data.assistant_message);
      }

      if (data && data.session) {
        state.activeSessionId = data.session.id;
        setConversationMode("active", data.session.title);
        replaceHash(data.session.id);
      }
      setSaveState("saved");
      await loadSessions({ silent: true });
      scrollToBottom("smooth");
    } catch (error) {
      typing.remove();
      appendError(turn, error.message, text);
      setSaveState("error");
      showToast(`发送失败：${error.message}`);
      scrollToBottom();
    } finally {
      setSending(false);
      composerInput.focus({ preventScroll: true });
    }
  }

  // ---------------------------------------------------------------------
  // Rename dialog
  // ---------------------------------------------------------------------

  function setRenameError(message) {
    renameError.textContent = message;
    renameError.hidden = !message;
  }

  function setRenameBusy(busy) {
    renameSave.disabled = busy;
    renameCancel.disabled = busy;
    renameClose.disabled = busy;
    renameInput.disabled = busy;
    renameSave.textContent = busy ? "保存中…" : "保存";
  }

  function openRenameDialog(session, returnFocus = null) {
    if (state.sending) {
      showToast("请等待当前回复完成");
      return;
    }
    state.pendingRenameId = session.id;
    state.renameSaving = false;
    state.renameReturnFocus = returnFocus || document.activeElement;
    renameInput.value = session.title;
    setRenameError("");
    setRenameBusy(false);
    renameLayer.hidden = false;
    window.setTimeout(() => {
      renameInput.focus({ preventScroll: true });
      renameInput.select();
    }, 0);
  }

  function closeRenameDialog({ force = false } = {}) {
    if (state.renameSaving && !force) return;
    renameLayer.hidden = true;
    state.pendingRenameId = null;
    const target = state.renameReturnFocus;
    state.renameReturnFocus = null;
    if (target && target.isConnected && typeof target.focus === "function") {
      target.focus({ preventScroll: true });
    }
  }

  async function submitRename(event) {
    event.preventDefault();
    if (state.renameSaving) return;

    const sessionId = state.pendingRenameId;
    if (!sessionId) {
      closeRenameDialog();
      return;
    }

    const title = renameInput.value.replace(/\s+/g, " ").trim();
    if (!title) {
      setRenameError("会话名称不能为空");
      renameInput.focus();
      return;
    }

    state.renameSaving = true;
    setRenameError("");
    setRenameBusy(true);

    try {
      const data = await api(`/api/sessions/${encodeURIComponent(sessionId)}`, {
        method: "PATCH",
        body: { title },
      });
      const session = data && data.session;
      if (!session) throw new Error("会话数据不完整");

      state.sessions = state.sessions.map((item) =>
        item.id === session.id ? { ...item, ...session } : item,
      );
      if (state.activeSessionId === session.id) {
        setConversationMode("active", session.title);
      }
      state.renameSaving = false;
      setRenameBusy(false);
      closeRenameDialog({ force: true });
      renderSessions();
      showToast("会话已重命名");
    } catch (error) {
      state.renameSaving = false;
      setRenameBusy(false);
      setRenameError(`重命名失败：${error.message}`);
    }
  }

  // ---------------------------------------------------------------------
  // Delete dialog
  // ---------------------------------------------------------------------

  function openDeleteDialog(sessionId, title, returnFocus = null) {
    state.pendingDeleteId = sessionId;
    state.pendingDeleteTitle = title;
    state.dialogReturnFocus = returnFocus || document.activeElement;
    dialogDesc.textContent = `“${title}”及其中的所有消息将从本地记录中永久删除，此操作无法撤销。`;
    dialogLayer.hidden = false;
    window.setTimeout(() => dialogCancel.focus(), 0);
  }

  function closeDeleteDialog() {
    dialogLayer.hidden = true;
    state.pendingDeleteId = null;
    state.pendingDeleteTitle = "";
    if (state.dialogReturnFocus && typeof state.dialogReturnFocus.focus === "function") {
      state.dialogReturnFocus.focus({ preventScroll: true });
    }
    state.dialogReturnFocus = null;
  }

  async function confirmDelete() {
    const sessionId = state.pendingDeleteId;
    if (!sessionId) {
      closeDeleteDialog();
      return;
    }

    dialogConfirm.disabled = true;
    dialogCancel.disabled = true;
    const originalText = dialogConfirm.textContent;
    dialogConfirm.textContent = "删除中…";

    try {
      await api(`/api/sessions/${encodeURIComponent(sessionId)}`, { method: "DELETE" });
      const wasActive = state.activeSessionId === sessionId;
      closeDeleteDialog();
      if (wasActive) {
        startNewSession();
      }
      await loadSessions({ silent: true });
      showToast("会话已删除");
    } catch (error) {
      showToast(`删除失败：${error.message}`);
    } finally {
      dialogConfirm.disabled = false;
      dialogCancel.disabled = false;
      dialogConfirm.textContent = originalText;
    }
  }

  // ---------------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------------

  composerForm.addEventListener("submit", (event) => {
    event.preventDefault();
    sendMessage();
  });

  composerInput.addEventListener("input", () => {
    autoResize();
    updateSendButton();
  });

  composerInput.addEventListener("compositionstart", () => {
    state.isComposing = true;
  });

  composerInput.addEventListener("compositionend", () => {
    state.isComposing = false;
    autoResize();
    updateSendButton();
  });

  composerInput.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey) return;
    if (event.isComposing || state.isComposing) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    composerForm.requestSubmit();
  });

  newSessionBtn.addEventListener("click", startNewSession);
  brandBtn.addEventListener("click", startNewSession);
  sidebarToggle.addEventListener("click", toggleSidebar);
  collapseBtn.addEventListener("click", () => {
    if (isMobile()) closeSidebarOnMobile();
    else toggleSidebar();
  });
  sidebarBackdrop.addEventListener("click", closeSidebarOnMobile);
  themeToggle.addEventListener("click", toggleTheme);

  sessionSearch.addEventListener("input", () => {
    setSearchQuery(sessionSearch.value);
  });

  sessionSearch.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && sessionSearch.value) {
      event.preventDefault();
      event.stopPropagation();
      setSearchQuery("", { focus: true });
    }
  });

  searchClear.addEventListener("click", () => {
    setSearchQuery("", { focus: true });
  });

  menuRename.addEventListener("click", () => {
    const session = currentMenuSession();
    const anchor = state.menuAnchor;
    closeSessionMenu({ restoreFocus: false });
    if (session) openRenameDialog(session, anchor);
  });

  menuDelete.addEventListener("click", () => {
    const session = currentMenuSession();
    const anchor = state.menuAnchor;
    closeSessionMenu({ restoreFocus: false });
    if (session) openDeleteDialog(session.id, session.title, anchor);
  });

  sessionMenu.addEventListener("keydown", (event) => {
    const items = [menuRename, menuDelete];
    const currentIndex = items.indexOf(document.activeElement);

    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeSessionMenu({ restoreFocus: true });
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      closeSessionMenu({ restoreFocus: true });
      return;
    }
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      let nextIndex = currentIndex;
      if (event.key === "Home") nextIndex = 0;
      else if (event.key === "End") nextIndex = items.length - 1;
      else if (event.key === "ArrowDown") nextIndex = (currentIndex + 1) % items.length;
      else nextIndex = (currentIndex - 1 + items.length) % items.length;
      items[nextIndex].focus();
    }
  });

  document.addEventListener("pointerdown", (event) => {
    if (sessionMenu.hidden) return;
    const target = event.target;
    if (target && typeof target.closest === "function") {
      if (target.closest("#sessionMenu") || target.closest(".session-more")) return;
    }
    closeSessionMenu();
  });

  window.addEventListener("resize", () => closeSessionMenu());
  sidebarScroll.addEventListener("scroll", () => closeSessionMenu(), { passive: true });

  dialogBackdrop.addEventListener("click", closeDeleteDialog);
  dialogClose.addEventListener("click", closeDeleteDialog);
  dialogCancel.addEventListener("click", closeDeleteDialog);
  dialogConfirm.addEventListener("click", confirmDelete);

  renameBackdrop.addEventListener("click", () => closeRenameDialog());
  renameClose.addEventListener("click", () => closeRenameDialog());
  renameCancel.addEventListener("click", () => closeRenameDialog());
  renameForm.addEventListener("submit", submitRename);
  renameInput.addEventListener("input", () => setRenameError(""));

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!renameLayer.hidden) {
      event.preventDefault();
      closeRenameDialog();
      return;
    }
    if (!dialogLayer.hidden) {
      event.preventDefault();
      closeDeleteDialog();
      return;
    }
    if (!sessionMenu.hidden) {
      event.preventDefault();
      closeSessionMenu({ restoreFocus: true });
      return;
    }
    if (isMobile() && app.classList.contains("sidebar-open")) {
      event.preventDefault();
      closeSidebarOnMobile();
    }
  });

  mobileQuery.addEventListener("change", () => {
    app.classList.remove("sidebar-open");
    setSidebarState();
  });

  themeQuery.addEventListener("change", (event) => {
    let stored = null;
    try {
      stored = localStorage.getItem("deepseek-chat-theme");
    } catch (_) {
      stored = null;
    }
    if (!stored) setTheme(event.matches ? "dark" : "light", false);
  });

  window.addEventListener("hashchange", () => {
    if (state.sending) return;
    const id = hashSessionId();
    if (id) {
      if (id !== state.activeSessionId) openSession(id, { updateHash: false });
    } else {
      showHero({ updateHash: false });
    }
  });

  // ---------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------

  function boot() {
    try {
      if (localStorage.getItem("deepseek-chat-sidebar") === "collapsed" && !isMobile()) {
        app.classList.add("sidebar-collapsed");
      }
    } catch (_) {
      // Ignore storage errors.
    }

    setSidebarState();
    updateThemeChrome();
    autoResize();
    updateSendButton();

    loadSessions({ silent: true }).then(async () => {
      const id = hashSessionId();
      if (id) {
        await openSession(id, { updateHash: false });
      } else {
        showHero({ updateHash: false, focus: false });
      }
    });
  }

  boot();
})();
