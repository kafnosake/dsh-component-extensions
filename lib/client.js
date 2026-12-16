(() => {
  // src/targets.js
  var actionSlots = /* @__PURE__ */ new Set([
    "conversation.session.header.actions",
    "conversation.session.header.utilities",
    "conversation.input.left",
    "conversation.input.right",
    "conversation.input.dock",
    "conversation.composer.dock",
    "sidebar.footer.action"
  ]);
  var panelIcon = '[data-slot-factory="sidebar.panel.icon"] [data-slot="sidebar.panellist"] > [data-slot-item][data-plugin]';
  var clean = (value) => typeof value === "string" ? value.trim().replace(/\s+/gu, " ").normalize("NFC") : "";
  function labelOf(entry) {
    const { label, id } = entry.options;
    return clean((typeof label === "function" ? label() : label) ?? id);
  }
  function pick(ctx, slot, owner, label, anchor) {
    const slots = ctx.slots;
    const entries = slots.entriesOfSlot?.(slot) ?? slots.entries(slot);
    const matches = entries.filter((entry2) => (owner === null || entry2.module === owner) && (!label || labelOf(entry2) === label));
    let entry = matches[0];
    if (matches.length !== 1) {
      if (!anchor || matches.length < 2 || !slots.entriesOfSlot) return null;
      const nodes = [...anchor.parentElement.querySelectorAll(":scope > [data-slot-item], :scope > [data-slot-error]")];
      const rows = [...entries].sort((a, b) => (a.options.order ?? 0) - (b.options.order ?? 0));
      if (nodes.length !== rows.length || nodes.some(
        (el, i) => el.hasAttribute("data-slot-error") || el.getAttribute("data-plugin") !== (rows[i].module ?? "")
      )) return null;
      entry = rows[nodes.indexOf(anchor)];
      if (!matches.includes(entry)) return null;
    }
    const { module, options: { id } } = entry;
    if (!clean(module) || module.startsWith("@deepseek-ai/") || !clean(id)) return null;
    return { module, slot, id, label: labelOf(entry) || id };
  }
  function tabLabel(button2) {
    const text = clean(button2.textContent);
    if (text && !/(?:…|\.{3})$/u.test(text)) return text;
    return clean(button2.getAttribute("aria-label")) || clean(button2.getAttribute("title"));
  }
  function resolveEntry(ctx, target) {
    if (!ctx?.slots || typeof target?.closest !== "function") return null;
    if (target.closest('input, textarea, select, [contenteditable], [role="textbox"], [disabled], [aria-disabled="true"]')) return null;
    const button2 = target.closest('button, [role="button"]');
    if (!button2) return null;
    try {
      if (button2.matches('[data-conversation-tabs][role="tablist"] > button[role="tab"]')) {
        const label = tabLabel(button2);
        return label ? pick(ctx, "conversation.view", null, label) : null;
      }
      const icon = button2.querySelector(panelIcon);
      if (icon) {
        const owner2 = icon.getAttribute("data-plugin");
        const label = clean(button2.getAttribute("aria-label"));
        return owner2 && label ? pick(ctx, "sidebar.panellist", owner2, label) : null;
      }
      const item = button2.closest("[data-slot-item][data-plugin]");
      const slot = item?.parentElement?.getAttribute("data-slot");
      if (!actionSlots.has(slot)) return null;
      const owner = item.getAttribute("data-plugin");
      const match = owner ? pick(ctx, slot, owner, void 0, item) : null;
      if (match && match.label === match.id) {
        const caption = clean(button2.getAttribute("aria-label")) || clean(button2.getAttribute("title"));
        if (caption && caption.length <= 48) match.label = caption;
      }
      return match;
    } catch {
      return null;
    }
  }

  // src/catalog.js
  async function requestSnapshot(rpc, signal) {
    const delays = [250, 750, 1500];
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      try {
        return await rpc.call(
          "/component-sessions",
          "snapshot",
          {},
          AbortSignal.any([signal, AbortSignal.timeout(5e3)])
        );
      } catch (error) {
        const transient = error?.name === "TimeoutError" || /^transport failure for \/component-sessions\/snapshot: HTTP (404|405|408|502|503|504)$/.test(error?.message);
        if (!transient || signal.aborted || attempt >= delays.length) throw error;
        await new Promise((resolve) => {
          const timer = setTimeout(done, delays[attempt]);
          function done() {
            clearTimeout(timer);
            signal.removeEventListener("abort", done);
            resolve();
          }
          signal.addEventListener("abort", done, { once: true });
        });
      }
    }
  }
  function sidebarVisibility(library, save, send) {
    const pending = library.pendingHidden ??= {};
    let supported = false;
    function toggle(keys, key, hidden) {
      if (hidden) keys.add(key);
      else keys.delete(key);
    }
    async function sync(key, hidden) {
      if (!supported) return;
      await send(key, hidden);
      if (pending[key] === hidden) {
        delete pending[key];
        save();
      }
    }
    return {
      restore(snapshot) {
        supported = Array.isArray(snapshot.hidden);
        const keys = new Set(supported ? snapshot.hidden : library.hidden);
        const changes = Object.entries(pending);
        for (const [key, hidden] of changes) toggle(keys, key, hidden);
        library.hidden = [...keys];
        return Promise.all(changes.map(([key, hidden]) => sync(key, hidden)));
      },
      set(key, hidden) {
        const keys = new Set(library.hidden);
        toggle(keys, key, hidden);
        library.hidden = [...keys];
        pending[key] = hidden;
        save();
        return sync(key, hidden);
      },
      forget(key) {
        delete pending[key];
        library.hidden = library.hidden?.filter((k) => k !== key);
      }
    };
  }
  function canonical(path) {
    const name = path?.replaceAll("\\", "/").replace(/\/+$/, "") || "";
    return /^[A-Za-z]:\//.test(name) ? name.toLowerCase() : name;
  }
  function componentRoot(preference, home) {
    if (preference && canonical(preference) !== "d:/dsh-plugins/workspaces") return preference;
    if (!home) throw Error("\u5C1A\u672A\u53D6\u5F97 DSH \u4E3B\u76EE\u5F55\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002");
    const suffix = /^[a-z]:/i.test(home) ? "\\dsh-plugins\\components" : "/dsh-plugins/components";
    return home.replace(/[\\/]+$/, "") + suffix;
  }
  function workspaceRows(items, spaces, sessions = {}) {
    const managed = /* @__PURE__ */ new Map();
    const rows = [];
    for (const item of items) {
      if (!item.cwd || !item.sessionId) continue;
      if (item.originCwd) {
        if (!item.archived && !item.removed) rows.push("session:" + item.sessionId);
        continue;
      }
      const path = canonical(item.cwd);
      if (/\.ecs-(?:plugin-)?[0-9a-f]{16}$/.test(path)) managed.set(item.sessionId, path);
    }
    for (const space of spaces) {
      const path = canonical(space.path);
      const ids = space.sessionIds.filter((id) => managed.has(id) && managed.get(id) === path);
      if (!ids.length) continue;
      const empty = space.sessionIds.filter((id) => !managed.has(id) && sessions[id]?.blank === true && !sessions[id].running && !sessions[id].title);
      if (ids.length + empty.length === space.sessionIds.length) {
        rows.push("workspace:" + space.workspaceId);
        ids.push(...empty);
      }
      for (const id of ids) rows.push("session:" + id);
    }
    return rows;
  }
  function editorSpaces(items, spaces) {
    const paths2 = new Map(items.filter((i) => i.cwd && i.sessionId && !i.originCwd && /\.ecs-(?:plugin-)?[0-9a-f]{16}$/.test(canonical(i.cwd))).map((i) => [i.sessionId, canonical(i.cwd)]));
    return spaces.filter((w) => w.path && w.sessionIds.some((id) => paths2.get(id) === canonical(w.path))).map((w) => w.workspaceId);
  }
  function componentState(item, selectedId) {
    if (item.archived || item.removed) return "archived";
    return selectedId && item.sessionId === selectedId ? "current" : "listed";
  }
  function deletionCopy(item) {
    const name = "\u300C" + item.label + "\u300D";
    if (!item.file && !item.generated) {
      const plugin2 = item.packageName || item.module;
      return {
        action: "\u79FB\u51FA\u7EC4\u4EF6\u5217\u8868",
        title: "\u5C06" + name + "\u79FB\u51FA\u7EC4\u4EF6\u5217\u8868\uFF1F",
        confirm: "\u79FB\u51FA\u7EC4\u4EF6\u5217\u8868",
        busy: "\u6B63\u5728\u79FB\u51FA\u2026",
        message: "\u8FD9\u662F\u63D2\u4EF6\u300C" + plugin2 + "\u300D\u63D0\u4F9B\u7684\u9875\u9762\u3002\u53EA\u5220\u9664\u7BA1\u7406\u8BB0\u5F55\uFF0C\u6062\u590D\u539F\u5165\u53E3\u3002\u63D2\u4EF6\u3001\u5F00\u53D1\u526F\u672C\u548C\u5BF9\u8BDD\u8BB0\u5F55\u90FD\u4F1A\u4FDD\u7559\u3002"
      };
    }
    const project = item.file && (item.originCwd || item.file !== "component.html");
    const history = project ? "\u539F\u4F1A\u8BDD\u548C\u5176\u4ED6\u9879\u76EE\u6587\u4EF6\u4FDD\u7559\u3002" : item.file ? "\u4E13\u5C5E\u5BF9\u8BDD\u5C06\u5F52\u6863\uFF0C\u5176\u4ED6\u6587\u4EF6\u4FDD\u7559\u3002" : "";
    if (item.imported || !item.file) {
      return {
        action: "\u5378\u8F7D\u72EC\u7ACB\u7EC4\u4EF6",
        title: "\u5378\u8F7D\u72EC\u7ACB\u7EC4\u4EF6" + name + "\uFF1F",
        confirm: "\u786E\u8BA4\u5378\u8F7D",
        busy: "\u6B63\u5728\u5378\u8F7D\u2026",
        message: "\u8FD9\u662F\u72EC\u7ACB\u5B89\u88C5\u7684\u7EC4\u4EF6\u3002\u5C06\u5378\u8F7D\u5BF9\u5E94\u63D2\u4EF6\uFF0C\u5220\u9664\u7BA1\u7406\u8BB0\u5F55\u548C\u672C\u673A\u7684\u7EC4\u4EF6\u6587\u4EF6\u3002" + history + "\u5DF2\u5BFC\u51FA\u7684\u5B89\u88C5\u5305\u4FDD\u7559\u3002"
      };
    }
    const source = project ? "\u8FD9\u662F\u7531\u5DF2\u6709\u4F1A\u8BDD\u521B\u5EFA\u7684\u7EC4\u4EF6\u3002" : "\u8FD9\u4E2A\u7EC4\u4EF6\u7531 DSH \u7EC4\u4EF6\u6269\u5C55\u521B\u5EFA\u3002";
    const plugin = item.installed ? "\uFF0C\u5E76\u5378\u8F7D\u5BF9\u5E94\u7684\u72EC\u7ACB\u63D2\u4EF6" : item.standalone ? "\uFF0C\u5982\u5DF2\u5B89\u88C5\u5BF9\u5E94\u7684\u72EC\u7ACB\u63D2\u4EF6\uFF0C\u4E5F\u4F1A\u4E00\u5E76\u5378\u8F7D" : "";
    return {
      action: "\u5220\u9664\u7EC4\u4EF6",
      title: "\u6C38\u4E45\u5220\u9664\u7EC4\u4EF6" + name + "\uFF1F",
      confirm: "\u6C38\u4E45\u5220\u9664",
      busy: "\u6B63\u5728\u5220\u9664\u2026",
      message: source + "\u5C06\u5220\u9664\u7BA1\u7406\u8BB0\u5F55\u548C\u7EC4\u4EF6\u6587\u4EF6" + plugin + "\u3002" + history + "\u5220\u9664\u540E\u65E0\u6CD5\u64A4\u9500\u3002"
    };
  }
  async function retireWorkspace(ctx, item) {
    if (item.file !== "component.html" || !item.cwd || item.originCwd) return;
    const space = () => ctx.workspaces.list.getSnapshot().items.find((w) => w.title?.startsWith("\u7EC4\u4EF6 \xB7 ") && w.sessionIds.includes(item.sessionId) && canonical(w.path) === canonical(item.cwd) && /\.ecs-[0-9a-f]{16}$/.test(canonical(w.path)));
    const before = space();
    if (!before) return;
    await ctx.workspaces.archiveSession(item.sessionId);
    const after = space();
    if (after?.workspaceId !== before.workspaceId) return;
    const rows = workspaceRows([item], [after], ctx.sessions.list.getSnapshot().byId);
    if (rows.includes("workspace:" + after.workspaceId)) await ctx.workspaces.delete(after.workspaceId);
  }
  function pendingLabel(status) {
    switch (status?.pendingInteraction?.kind) {
      case "approval":
        return "\u7B49\u5F85\u5BA1\u6279";
      case "plan-review":
        return "\u8BA1\u5212\u5F85\u5BA1";
      case "question":
        return "\u7B49\u5F85\u56DE\u7B54";
      default:
        return "";
    }
  }
  function setComponentState(item, state) {
    item.archived = state === "archived";
    item.closed = item.archived || state === "closed";
  }

  // src/icons.js
  var glyphs = {
    timer: ["#de5638", "M9 3h6M12 6a8 8 0 1 0 .01 0M12 10v4l3 2M18 8l2-2", /番茄|时间|时钟|计时|倒数|timer|clock|focus/i],
    canvas: ["#7553d6", "M3 4h6v6H3zM15 14h6v6h-6zM9 7h4q3 0 3 3v4M6 10v4q0 3 3 3h6", /连线|画布|工作流|节点|canvas|flow/i],
    gallery: ["#228472", "M4 4h16v16H4zM4 16l5-5 4 4 3-3 4 4M15 8h.1", /画廊|图像|图片|相册|绘画|gallery|image/i],
    chart: ["#3876bd", "M4 4v16h16M8 15v-4m5 4V5m5 10V9", /看板|图表|统计|可视化|数据|chart|dashboard/i],
    calendar: ["#c56a15", "M4 6h16v14H4zM8 3v5m8-5v5M4 11h16m-11 4 2 2 4-4", /日历|待办|任务|打卡|计划|calendar|task|todo/i],
    notes: ["#916444", "M5 4h14v16H5zM9 4v16m3-11h4m-4 4h3", /便签|笔记|文档|阅读|日记|文本|notes?|book/i],
    music: ["#be4785", "M10 17V6l10-2v11m-10 2a3 3 0 1 1-3-3h3m10 1a3 3 0 1 1-3-3h3", /音乐|音频|声音|music|audio/i],
    video: ["#b6425e", "M3 6h12v12H3zM15 10l6-3v10l-6-3z", /视频|剪辑|动画|video|movie/i],
    code: ["#47659d", "M7 7l-5 5 5 5m10-10 5 5-5 5M14 4l-4 16", /编程|代码|开发|终端|code|terminal/i],
    calculator: ["#157d93", "M4 7h6M7 4v6M14 7h6M5 14l5 5M5 19l5-5m4 1h6m-6 4h6", /计数|计算|账|数学|counter|calc/i],
    panel: ["#576bb7", "M3 4h18v16H3zM3 10h18m-11 0v10", /$^/]
  };
  var presets = Object.keys(glyphs);
  function safeIcon(icon) {
    if (presets.includes(icon?.name)) return { name: icon.name };
    if (icon?.name === "custom" && typeof icon.path === "string" && icon.path.length <= 1024 && /^[Mm][MmLlHhVvCcSsQqTtAaZz0-9., +\-]{2,}$/.test(icon.path) && typeof icon.color === "string" && /^#[a-f0-9]{6}$/i.test(icon.color)) {
      return { name: "custom", color: icon.color, path: icon.path };
    }
    return null;
  }
  function iconFromHtml(html) {
    const header = html.slice(0, 32768).split(/<\/head\s*>|<body\b/i)[0];
    for (const [tag] of header.matchAll(/<meta\s[^>]{1,1400}>/ig)) {
      const attrs = /* @__PURE__ */ Object.create(null);
      for (const [, k, a, b, c] of tag.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
        attrs[k.toLowerCase()] = a ?? b ?? c;
      }
      if (attrs.name === "dsh-icon") return safeIcon({ name: attrs.content, path: attrs["data-path"], color: attrs["data-color"] });
    }
    return null;
  }
  function iconFor(item) {
    const icon = safeIcon(item.icon);
    if (icon?.name === "custom") return icon;
    const name = icon?.name || presets.find((key) => glyphs[key][2].test(item.label)) || "panel";
    const [color, path] = glyphs[name];
    return { name, color, path };
  }

  // src/model.js
  var STORE = "dsh-component-sessions.v1";
  var SESSION_USE = { source: "componentSessions", facets: { conversation: true } };
  function readLibrary(storage) {
    try {
      const data = JSON.parse(storage.getItem(STORE) || "null");
      if (Array.isArray(data?.items)) {
        for (const item of data.items) {
          delete item.hideInput;
          if (item.removed) {
            item.archived = true;
            item.closed = true;
          }
          delete item.removed;
        }
        return data;
      }
    } catch {
    }
    return { items: [] };
  }
  function newKey() {
    return crypto.randomUUID().replaceAll("-", "").slice(0, 16);
  }
  function destination(root, label, uid) {
    if (!/^(?:plugin-)?[a-f0-9]{16}$/.test(uid)) throw Error("\u65E0\u6CD5\u751F\u6210\u7EC4\u4EF6\u76EE\u5F55\u3002");
    const dir = root.trim();
    if (!/^(?:[A-Za-z]:[\\/]|\/(?!\/))/.test(dir) || /[\x00-\x1f<>"|?*]/.test(dir) || dir.split(/[\\/]/).includes("..") || /:/.test(dir.slice(2))) {
      throw Error("\u8BF7\u586B\u5199\u5BBF\u4E3B\u673A\u7684\u7EDD\u5BF9\u76EE\u5F55\u8DEF\u5F84\u3002");
    }
    const slug = label.replace(/[<>:"/\\|?*\x00-\x1f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 44).replace(/[\uD800-\uDBFF]$/, "").replace(/[. ]+$/, "");
    if (!slug || /^(?:con|nul|aux|prn|com\d|lpt\d)(?:\.|$)/i.test(slug)) {
      throw Error("\u8BF7\u6362\u4E00\u4E2A\u53EF\u7528\u4F5C\u6587\u4EF6\u5939\u540D\u79F0\u7684\u7EC4\u4EF6\u540D\u3002");
    }
    return dir.replace(/[\\/]+$/, "") + (dir.startsWith("/") ? "/" : "\\") + slug + ".ecs-" + uid;
  }
  function marketKey(target) {
    return JSON.stringify([target.module, target.slot, target.id]);
  }
  async function packageFor(ctx, module) {
    let name = module;
    const manager = ctx.get("remote.pluginManager");
    if (manager) {
      const result = await manager.listBundles({});
      if (result.ok) {
        const bundles = result.value.filter((b) => b.availability !== "missing");
        const owners = bundles.filter((b) => b.rows?.some((r) => r.moduleName === module));
        if (owners.length === 1) name = owners[0].name;
        if (owners.length > 1 && !owners.some((b) => b.name === module)) throw Error("\u65E0\u6CD5\u552F\u4E00\u786E\u5B9A\u5165\u53E3\u6240\u5C5E\u7684\u63D2\u4EF6\u5305\u3002");
      }
    }
    if (!/^(?:@[\w.-]+\/)?[\w-][\w.-]*$/u.test(name)) throw Error("\u65E0\u6CD5\u8BC6\u522B\u63D2\u4EF6\u5305\u540D\u3002");
    return name;
  }
  function introduction(item, text) {
    const pkg = item.packageName;
    return "@[" + pkg + "](dsh-plugin:" + pkg + ") \u300C" + (item.entryLabel || item.label) + "\u300D" + text;
  }
  async function bindConversion(ctx, item, method = "bind") {
    if (item.file !== ".dsh-components/" + item.key + "/index.html") return;
    const result = await ctx.connection.rpc.call(
      "/component-sessions",
      method,
      { sessionId: item.sessionId, key: item.key },
      AbortSignal.timeout(4e3)
    );
    if (!result.ok) throw Error(result.error.message || "\u672A\u80FD\u8FDE\u63A5\u7EC4\u4EF6\u670D\u52A1\u3002");
  }
  function nextLabel(items) {
    const names = new Set(items.map((item) => item.label));
    if (!names.has("\u65B0\u7EC4\u4EF6")) return "\u65B0\u7EC4\u4EF6";
    let index = 2;
    while (names.has("\u65B0\u7EC4\u4EF6 " + index)) index++;
    return "\u65B0\u7EC4\u4EF6 " + index;
  }
  async function prepare(ctx, id, prompt, mode = "keep") {
    return ctx.sessions.using(id, SESSION_USE, ({ binding }) => {
      const state = ctx.conversation.input.requestDraftInitialization(
        binding,
        { prompt, whenDraftExists: mode }
      );
      if (state === "blocked") throw Error("\u4F1A\u8BDD\u6B63\u5728\u63D0\u4EA4\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002");
      return state;
    });
  }
  async function submitFirst(ctx, item, text) {
    if (!text.trim()) throw Error("\u8BF7\u8F93\u5165\u4FEE\u6539\u9700\u6C42\u3002");
    return ctx.sessions.using(item.sessionId, SESSION_USE, async ({ binding }) => {
      const r = await binding.session.prompt([{ type: "text", text: item.file ? text : introduction(item, text) }], "queue");
      if (!r.ok) throw Error(r.error?.message || "\u4F1A\u8BDD\u672A\u63A5\u53D7\u6D88\u606F\uFF0C\u8BF7\u91CD\u8BD5\u3002");
    });
  }
  async function createSession(ctx, cwd, creator) {
    const options = { cwd };
    if (creator) {
      const presets2 = ctx.get("remote.agentPresets");
      if (presets2) {
        const list = await presets2.list();
        if (list.ok && list.value.presets.some((p) => p.id === "cordis")) options.agentPreset = "cordis";
      }
    }
    return ctx.sessions.create(options);
  }
  function mainSession(ctx) {
    const state = ctx.sessions.list.getSnapshot();
    return Object.values(state.byId).find((row) => row?.retainedBy?.mainView > 0)?.id;
  }
  async function readHtml(ctx, item, signal) {
    const files = ctx.get("remote.workspaceFiles");
    if (!files) throw Error("DSH \u5DE5\u4F5C\u533A\u6587\u4EF6\u670D\u52A1\u5C1A\u672A\u8FDE\u63A5\u3002");
    const limit = 1024 * 1024;
    const result = await files.readBytes(item.sessionId, item.file, { range: { offset: 0, length: limit } }, signal);
    if (!result.ok) {
      if (/not-found|missing|not-file/.test(result.error.code)) return null;
      throw Error(result.error.message || result.error.code);
    }
    if (!result.value.eof || result.value.data.length > limit) throw Error("\u7EC4\u4EF6\u6587\u4EF6\u4E0D\u80FD\u8D85\u8FC7 1 MiB\u3002");
    const html = new TextDecoder("utf-8", { fatal: true }).decode(result.value.data);
    if (!html.trim()) return null;
    return html;
  }

  // src/library.js
  var PAGE_VIEW = "component-sessions.page";
  function panelName(key) {
    if (!/^[a-f0-9]{16}$/.test(key)) throw Error("\u7EC4\u4EF6\u7F16\u53F7\u65E0\u6548\u3002");
    return "dsh-panel-" + key;
  }
  function discoverViews(entries) {
    const views = [];
    for (const { module, options } of entries) {
      const id = options?.id;
      if (!id || typeof module !== "string" || !module || module.startsWith("@deepseek-ai/") || module === "dsh-component-sessions") continue;
      let label;
      try {
        label = typeof options.label === "function" ? options.label() : options.label;
      } catch {
        continue;
      }
      const entry = { module, id, slot: "conversation.view", label: String(label || id) };
      const match = /^dsh-(library|panel)-([a-f0-9]{16})$/.exec(id);
      if (match && module === panelName(match[2])) {
        entry.key = match[2];
        entry.generated = true;
        entry.automatic = match[1] === "library";
      } else entry.key = marketKey(entry);
      views.push(entry);
    }
    return views;
  }
  function isManaged(item, rules) {
    return rules[item.key] === "archived" || (rules[item.key] ?? (item.sessionId ? !item.workspaceOnly : Boolean(item.automatic)));
  }
  function withDeclarations(views, definitions) {
    return views.map((view) => {
      const meta = definitions.find((d) => d.module === view.module && d.view === view.id);
      return meta ? { ...view, automatic: meta.library === true, ...meta.session === "dedicated" ? { dedicated: true } : {}, icon: meta.icon, ...meta.tools?.length ? { tools: meta.tools } : {} } : view;
    });
  }
  function excludedViews(rows, ownerKey, granted) {
    const dedicated = rows.some((row) => row.key === ownerKey && row.managed && row.dedicated);
    return rows.filter((row) => (row.managed || dedicated) && row.key !== ownerKey && !granted.has(row.key) && row.id !== "chat" && row.id !== "trajectory");
  }
  function viewRoster(source, registered) {
    let original = source.getSnapshot();
    let published = original;
    let hidden = /* @__PURE__ */ new Set();
    let active, pageId, paired;
    function update() {
      const current = source.getSnapshot();
      if (current !== published) original = current;
      const next = original.filter((tab) => tab.id !== PAGE_VIEW && !hidden.has(tab.id));
      if (paired && next[0]?.id === "chat") {
        let at = 1;
        for (const id of paired) {
          const i = next.findIndex((tab) => tab.id === id);
          if (i > 0) next.splice(at++, 0, ...next.splice(i, 1));
        }
      }
      const index = pageId ? next.findIndex((tab) => tab.id === pageId) : -1;
      if (index >= 0) next[index] = { ...next[index], id: PAGE_VIEW };
      const position = index >= 0 ? index : active && next.findIndex((tab) => tab.id === active);
      if (!paired && position > 1 && next[0]?.id === "chat") next.splice(1, 0, ...next.splice(position, 1));
      if (current.length === next.length && next.every((tab, i) => tab.id === current[i].id && tab.label === current[i].label)) {
        published = current;
        return;
      }
      published = next;
      source.set(next);
    }
    const stop = source.subscribe(() => {
      if (source.getSnapshot() !== published) update();
    });
    function sync(rows, ownerKey, page, granted = /* @__PURE__ */ new Set(), members) {
      paired = members;
      const live = registered();
      original = original.filter((tab) => live.has(tab.id));
      pageId = live.has(PAGE_VIEW) ? page : void 0;
      active = ownerKey && rows.find((row) => row.managed && row.key === ownerKey)?.id;
      hidden = new Set(excludedViews(rows, ownerKey, granted).map((row) => row.id));
      update();
    }
    return { sync, route: (id) => pageId && pageId === id ? PAGE_VIEW : id, dispose() {
      stop();
      sync([]);
    } };
  }
  function filterMore(ctx, React, rows, grants, ownerKey) {
    const name = "conversation.session.header.views.actions";
    const id = "entry-customization";
    return ctx.slots.inject(name, () => {
      let original, dispose;
      function sync() {
        const native = ctx.slots.entries(name).find((entry) => entry.options.id === id && entry.module === "@deepseek-ai/dsh-client-ui-entry-customization");
        if (native === original) return;
        original = native;
        dispose?.();
        dispose = void 0;
        if (!native) return;
        const priority = (native.options.priority ?? 0) - 1;
        if (ctx.slots.entries(name).some((e) => e.options.id === id && e.options.priority === priority)) return;
        dispose = ctx.slots.register({ name, id, priority, locale: native.locale, inject: native.inject }, function Menu(props) {
          const visible = grants();
          const managed = new Set(excludedViews(rows(), ownerKey(), visible).map((row) => row.id));
          const entries = props.entries.filter((entry) => !managed.has(entry.id) && entry.id !== "ensoul-component" && entry.id !== PAGE_VIEW);
          return React.createElement(native.component, { ...props, entries });
        });
      }
      sync();
      const stop = ctx.slots.subscribe(name, sync);
      return () => {
        stop();
        dispose?.();
      };
    });
  }
  function connectHeader(ctx, React, rows, ownerKey, page, grants = () => /* @__PURE__ */ new Set(), members = () => void 0) {
    const selectors = /* @__PURE__ */ new Map();
    const releaseMenu = filterMore(ctx, React, rows, grants, ownerKey);
    let roster;
    const release = ctx.slots.inject("conversation.session.header.actions", () => {
      const header = ctx.slots.entriesOfSlot?.("conversation.session.header")?.[0];
      if (!header?.store || !header.inject || !header.module?.startsWith("@deepseek-ai/")) return;
      const face = header.inject();
      const source = face?.hooks?.conversationViews;
      if (!face?.selectView) return;
      if (source?.getSnapshot && source.subscribe && source.set) {
        roster = viewRoster(source, () => new Set(ctx.slots.entries("conversation.view").map((v) => v.options.id)));
        roster.sync(rows(), ownerKey(), page()?.options.id, grants(), members());
      }
      const unregister = ctx.slots.register({
        name: "conversation.session.header.actions",
        id: "component-sessions.view-selector",
        store: header.store
      }, function ViewSelector({ sessionId, actions }) {
        React.useLayoutEffect(() => {
          if (!actions?.setView) return;
          const select = header.inject(sessionId, actions).selectView;
          selectors.set(sessionId, select);
          return () => {
            if (selectors.get(sessionId) === select) selectors.delete(sessionId);
          };
        }, [sessionId, actions]);
        return null;
      });
      return () => {
        roster?.dispose();
        roster = void 0;
        selectors.clear();
        unregister();
      };
    });
    return {
      sync() {
        roster?.sync(rows(), ownerKey(), page()?.options.id, grants(), members());
      },
      select(sessionId, id) {
        const select = selectors.get(sessionId);
        if (!select || !id) return false;
        select(roster?.route(id) || id);
        return true;
      },
      dispose() {
        releaseMenu();
        release();
      }
    };
  }

  // src/project-use.js
  async function sessionForDrop(sessions, target, grants) {
    if (!Array.isArray(grants)) throw Error("DSH \u7EC4\u4EF6\u6269\u5C55\u7684\u540E\u53F0\u4ECD\u662F\u65E7\u7248\uFF0C\u8BF7\u5B8C\u5168\u9000\u51FA\u5E76\u91CD\u65B0\u6253\u5F00 DSH \u540E\u518D\u62D6\u5165\u3002");
    return target.sessionId || sessions.create({ workspaceId: target.workspaceId });
  }
  function dropTarget(key, spaces, sessions, hidden) {
    if (!key || hidden.includes(key)) return null;
    if (key.startsWith("workspace:")) {
      const id2 = key.slice(10);
      const space = spaces.items.find((w) => w.workspaceId === id2);
      return space?.path ? { workspaceId: id2 } : null;
    }
    if (!key.startsWith("session:")) return null;
    const id = key.slice(8);
    const row = sessions[id];
    return row && !row.archived && !spaces.archivedSessionIds?.includes(id) && row.origin !== "subagent" ? { sessionId: id } : null;
  }
  function componentDrag(root, canUse, resolve, onDrop) {
    let source, hover;
    function highlight(row) {
      if (hover === row) return;
      hover?.removeAttribute("data-ecs-drop");
      hover = row;
      hover?.setAttribute("data-ecs-drop", "");
    }
    function reset() {
      highlight();
      source = void 0;
    }
    function start2(event) {
      const button2 = event.target.closest?.("[data-ecs-source]");
      if (!button2 || !root.contains(button2)) return;
      if (!canUse(button2.dataset.ecsSource)) return event.preventDefault();
      source = button2.dataset.ecsSource;
      event.dataTransfer.effectAllowed = "copy";
      event.dataTransfer.setData("application/x-dsh-component", source);
      event.stopPropagation();
    }
    function over(event) {
      if (!source) return;
      const item = event.target.closest?.(".ecs-item[data-ecs-target]");
      const row = item || event.target.closest?.("[data-sidebar-list-area] [data-row-key]");
      const owner = item?.dataset.ecsTarget;
      const target = owner ? root.contains(item) && owner !== source && canUse(owner) ? { owner } : null : row && resolve(row.dataset.rowKey);
      highlight(target ? row : null);
      if (!target) {
        if (event.type === "drop") reset();
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      event.dataTransfer.dropEffect = "copy";
      if (event.type === "drop") {
        const key = source;
        reset();
        if (canUse(key)) onDrop(key, target);
      }
    }
    function leave(event) {
      if (hover && (!(event.relatedTarget instanceof Node) || !hover.contains(event.relatedTarget))) highlight();
    }
    const handlers = { dragstart: start2, dragover: over, dragenter: over, dragleave: leave, drop: over, dragend: reset, blur: reset };
    for (const [name, fn] of Object.entries(handlers)) window.addEventListener(name, fn, name !== "blur");
    return () => {
      reset();
      for (const [name, fn] of Object.entries(handlers)) window.removeEventListener(name, fn, name !== "blur");
    };
  }
  function projectSpaces(snapshot, hidden) {
    const items = snapshot.items.filter((w) => !hidden.has(w.workspaceId));
    return items.length === snapshot.items.length ? snapshot : { ...snapshot, items };
  }
  function defaultProject(items, sessions, current, hidden, trail) {
    if (!hidden.size) return;
    const origin = items.find((w) => w.sessionIds.includes(current));
    if (origin && !hidden.has(origin.workspaceId)) return;
    const projects = items.filter((w) => w.path && !hidden.has(w.workspaceId));
    for (const id of trail) {
      const previous = projects.find((w) => w.sessionIds.includes(id));
      if (previous) return previous.workspaceId;
    }
    let latest, selected;
    for (const w of projects) {
      let time;
      for (const id of w.sessionIds) {
        const updated = sessions[id]?.updatedAt;
        if (updated != null && (time == null || updated > time)) time = updated;
      }
      time ??= Date.parse(w.createdAt) || 0;
      if (!selected || time > latest) {
        selected = w.workspaceId;
        latest = time;
      }
    }
    return selected;
  }
  function routeNewSession(service, fallback) {
    const original = service.startSession;
    if (typeof original !== "function" || !Object.isExtensible(service)) return () => {
    };
    const own = Object.getOwnPropertyDescriptor(service, "startSession");
    function start2(workspaceId, options) {
      return original.call(this, workspaceId ?? fallback(), options);
    }
    if (!Reflect.set(service, "startSession", start2)) return () => {
    };
    return () => {
      if (Object.getOwnPropertyDescriptor(service, "startSession")?.value !== start2) return;
      if (own) Object.defineProperty(service, "startSession", own);
      else delete service.startSession;
    };
  }
  function filterPickers(ctx, React, subscribe, getHidden) {
    const { slots } = ctx;
    function wrap(get, watch) {
      let entry, original, wrapper;
      function release() {
        if (entry && entry.component === wrapper) entry.component = original;
        entry = void 0;
      }
      function sync() {
        const next = get();
        if (entry === next) return;
        release();
        if (!next || typeof next.component !== "function" || Object.isFrozen(next)) return;
        const Picker = next.component;
        function ProjectPicker(props) {
          const hidden = React.useSyncExternalStore(subscribe, getHidden);
          React.useLayoutEffect(() => {
            const anchor = props.anchorRef?.current;
            if (!hidden.has(props.selectedId) || !anchor) return;
            anchor.setAttribute("data-ecs-workspace", "");
            return () => anchor.removeAttribute("data-ecs-workspace");
          }, [hidden, props.selectedId, props.anchorRef]);
          const snapshot = props.useWorkspaces((s) => s);
          const visible = React.useMemo(() => projectSpaces(snapshot, hidden), [snapshot, hidden]);
          const select = React.useCallback((selector) => selector(visible), [visible]);
          return React.createElement(Picker, { ...props, useWorkspaces: select });
        }
        next.component = ProjectPicker;
        entry = next;
        original = Picker;
        wrapper = ProjectPicker;
      }
      sync();
      const stop = watch(sync);
      return () => {
        stop?.();
        release();
      };
    }
    const slot = "conversation.hero.workspace";
    const stopHero = wrap(
      () => slots.entries(slot).find((e) => e.module === "@deepseek-ai/dsh-client-ui-workspace"),
      (fn) => slots.subscribe(slot, fn)
    );
    const stopFactory = wrap(() => slots.factory?.("workspace.picker"), (fn) => slots.subscribeFactory?.("workspace.picker", fn));
    return () => {
      stopHero();
      stopFactory();
    };
  }
  function projectView(view, owner, rules) {
    return !!view && !owner?.archived && !owner?.removed && rules[view.key] !== "archived" && isManaged(owner || view, rules);
  }

  // src/sidebar.js
  var css = `
[data-sidebar-scrollport]:has(> .ecs-nav) { grid-template-rows: 8px max-content max-content max-content; }
.ecs-nav {
  grid-area: 3 / 2; min-width: 0; margin-bottom: 8px; user-select: none;
  --ecs-hover: var(--dsw-alias-interactive-bg-hover, color-mix(in srgb, currentColor 7%, transparent));
  --ecs-sub: var(--dsw-alias-label-secondary, inherit);
  color: var(--dsw-alias-label-primary, inherit);
}
.ecs-nav [hidden] { display: none; }
.ecs-nav button {
  display: flex; align-items: center; justify-content: center; gap: var(--dsh-sidebar-label-gap, 6px);
  border: 0; background: transparent; color: inherit; padding: 0; margin: 0; font: inherit;
  height: 28px; width: 28px; flex: none; cursor: pointer; border-radius: var(--dsw-radius-sm, 6px);
}
.ecs-nav button:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, #6397ef); outline-offset: -2px; }
.ecs-nav svg { flex: none; }
.ecs-nav .ecs-line { display: flex; align-items: center; min-width: 0; gap: 2px; }
.ecs-nav .ecs-head { height: 32px; color: var(--ecs-sub); }
.ecs-nav .ecs-title { font-size: 14px; color: var(--dsw-alias-label-tertiary, inherit); }
.ecs-nav .ecs-title[aria-expanded=false] svg { transform: rotate(-90deg); }
.ecs-nav .ecs-main {
  flex: 1; width: auto; min-width: 0; justify-content: flex-start; height: 32px;
  padding-inline-start: var(--dsh-sidebar-row-padding, 12px);
}
.ecs-nav .ecs-main span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ecs-nav .ecs-item {
  margin: 2px 3px 0; border-radius: var(--dsw-radius-md, 9px); font-size: 14px;
}
.ecs-nav .ecs-item .ecs-main { padding-inline-start: calc(var(--dsh-sidebar-row-padding, 12px) - 3px); }
.ecs-nav .ecs-item .ecs-main[data-pending]::after {
  content: ""; flex: none; width: 6px; height: 6px; margin-left: 2px; border-radius: 50%;
  background: var(--dsw-alias-state-business-primary, #4777ee);
}
.ecs-nav .ecs-directory { max-height: 36dvh; overflow-y: auto; }
.ecs-nav .ecs-secondary { margin:6px 0 2px var(--dsh-sidebar-row-padding,12px); color:var(--ecs-sub); }
.ecs-nav .ecs-secondary-label { padding:2px 0 4px 8px; font-size:12px; color:var(--dsw-alias-label-tertiary,inherit); }
.ecs-nav .ecs-secondary .ecs-directory { max-height:20dvh; border-inline-start:1px solid var(--dsw-alias-border-l3,#8883); }
.ecs-nav .ecs-secondary .ecs-item { font-size:13px; margin-block-start:0; }
.ecs-nav .ecs-secondary .ecs-main { height:29px; }
.ecs-nav .ecs-item .ecs-eye { width:24px; }
.ecs-nav .ecs-reveal[aria-expanded=true], .ecs-nav .ecs-item:has([aria-current=page], [aria-expanded=true]) { background: var(--ecs-hover); }
.ecs-nav .ecs-item svg { color: var(--ecs-sub); }
.ecs-nav .ecs-item[data-ecs-drop], [data-sidebar-list-area] [data-row-key][data-ecs-drop] {
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4777ee) 12%, transparent);
  outline: 1px solid var(--dsw-alias-state-business-primary, #4777ee); outline-offset: -1px;
}
.ecs-nav [aria-current=page] svg { color: var(--dsw-alias-state-business-primary, #6397ef); }
.ecs-nav .ecs-name {
  width: 100%; min-width: 0; height: 30px; padding: 0 8px; margin: 1px 0; font: inherit;
  color: inherit; background: var(--dsw-alias-bg-base, Canvas); border: 0; border-radius: var(--dsw-radius-sm, 6px);
  outline: 1px solid var(--dsw-alias-state-business-primary, #6397ef); outline-offset: -1px;
}
.ecs-options {
  position: fixed; inset: auto; margin: 0; padding: 4px; width:max-content; min-width:156px;
  max-width:min(300px,calc(100vw - 16px)); box-sizing:border-box; border:none;
  color: var(--dsw-alias-label-primary, CanvasText); background: var(--dsw-alias-bg-elevated, var(--dsw-alias-bg-base, Canvas));
  border-radius: var(--dsw-radius-lg, 12px); box-shadow: 0 0 0 1px var(--dsw-alias-border-l3, #8883), 0 5px 20px #0002;
}
.ecs-options button {
  display: flex; align-items: center; gap: 9px; width: 100%; height: 34px; border: none;
  font: inherit; font-size: 14px; background: none; color: inherit; padding: 0 10px;
  border-radius: var(--dsw-radius-md, 8px); cursor: pointer;
}
.ecs-options button:is(:hover,:focus-visible) { background: var(--dsw-alias-interactive-bg-hover, #8882); outline: none; }
.ecs-options button { box-sizing:border-box; white-space:nowrap; }
.ecs-options button svg { flex:none; }
.ecs-options .ecs-peer { min-width:0; overflow:hidden; text-overflow:ellipsis; margin-inline-start:auto;
  color:var(--dsw-alias-label-secondary,inherit); font-size:13px; }
.ecs-options button.ecs-delete { color:var(--dsw-alias-label-error, light-dark(#be3236, #ff8585)); }
@media (hover:hover) {
  .ecs-nav .ecs-item:hover, .ecs-nav button:not(.ecs-main):hover { background: var(--ecs-hover); }
  .ecs-nav .ecs-title:hover { color: var(--dsw-alias-label-primary, inherit); }
  .ecs-nav .ecs-item:not(:hover):not(:focus-within) .ecs-more[aria-expanded=false],
  .ecs-nav .ecs-item:not([data-concealed]):not(:hover):not(:focus-within) .ecs-eye { opacity: 0; }
}
`;
  var paths = {
    expand: "m4 6 4 4 4-4",
    add: "M8 2.5v11M2.5 8h11",
    layers: "M8 1.6 1.5 5 8 8.4 14.5 5 8 1.6ZM1.5 8 8 11.4 14.5 8M1.5 11 8 14.4 14.5 11",
    more: "M3 8h.15M8 8h.15M13 8h.15",
    rename: "M10.5 3.5 12 2l2 2-1.5 1.5m-2-2-8 8-.5 2.5 2.5-.5 8-8m-2-2 2 2",
    eye: "M1 8s2.4-4.6 7-4.6S15 8 15 8s-2.4 4.6-7 4.6S1 8 1 8ZM10 8a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
    eyeOff: "M2 2l12 12M6.7 3.5 8 3.4C12.6 3.4 15 8 15 8s-.6 1.2-2 2.4M3.5 5.1A10 10 0 0 0 1 8s2.4 4.6 7 4.6c1.2 0 2.2-.3 3.1-.7M6.5 6.5a2.1 2.1 0 0 0 3 3",
    unlink: "M5 7 3 9a2.83 2.83 0 0 0 4 4l2-2M7 5l2-2a2.83 2.83 0 0 1 4 4l-2 2M2 4h2V2m8 12v-2h2",
    delete: "M2 4h12M6 4V2h4v2m-7 0 1 10h8l1-10M6.5 7v4M9.5 7v4",
    panel: "M3.5 2.5h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1ZM2.5 6h11M6 6v7.5"
  };
  function node(tag, className) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    return el;
  }
  function button(icon, title, action, className = "", label = "") {
    const el = node("button", className);
    el.type = "button";
    el.title = title;
    el.setAttribute("aria-label", title);
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", paths[icon]);
    for (const [key, value] of Object.entries({
      "aria-hidden": "true",
      width: 16,
      height: 16,
      viewBox: "0 0 16 16",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": icon === "more" ? "2" : "1.4",
      "stroke-linecap": "round",
      "stroke-linejoin": "round"
    })) svg.setAttribute(key, value);
    svg.append(path);
    if (label) {
      const text = node("span");
      text.textContent = label;
      el.append(text);
    }
    if (icon === "expand") el.append(svg);
    else el.prepend(svg);
    el.addEventListener("click", action);
    return el;
  }
  function mountSidebar({ sessionStatus, onNew, onOpen, onVisibility, onDelete, onRename, canUse, resolveDrop, onDrop, connections, onDetach }) {
    const style = node("style");
    style.textContent = css;
    document.head.append(style);
    const root = node("section", "ecs-nav");
    const stopDrag = componentDrag(root, canUse, resolveDrop, onDrop);
    root.setAttribute("aria-label", "\u7EC4\u4EF6");
    const head = node("div", "ecs-line ecs-head");
    const list = node("div", "ecs-directory");
    const secondary = node("div", "ecs-secondary");
    const caption = node("div", "ecs-secondary-label");
    const hiddenList = node("div", "ecs-directory");
    caption.textContent = "\u5DF2\u9690\u85CF";
    secondary.setAttribute("role", "group");
    secondary.setAttribute("aria-label", caption.textContent);
    secondary.append(caption, hiddenList);
    let folded = false;
    let showHidden = false;
    let disposed = false;
    let last = "";
    let lastRows = "";
    let dismissMenu;
    function sync() {
      list.hidden = folded;
      reveal.hidden = !hiddenList.childElementCount;
      if (reveal.hidden) showHidden = false;
      secondary.hidden = !showHidden;
      reveal.setAttribute("aria-expanded", String(showHidden));
      reveal.title = showHidden ? "\u6536\u8D77\u9690\u85CF\u7EC4\u4EF6" : "\u663E\u793A\u9690\u85CF\u7EC4\u4EF6";
      reveal.setAttribute("aria-label", reveal.title);
      title.setAttribute("aria-expanded", String(!folded));
    }
    const title = button("expand", "\u7EC4\u4EF6", () => {
      folded = !folded;
      showHidden = false;
      sync();
    }, "ecs-main ecs-title", "\u7EC4\u4EF6");
    const reveal = button("layers", "\u663E\u793A\u9690\u85CF\u7EC4\u4EF6", () => {
      folded = false;
      showHidden = !showHidden;
      sync();
    }, "ecs-reveal");
    const add = button("add", "\u65B0\u5EFA\u7EC4\u4EF6", () => {
      showHidden = folded = false;
      sync();
      onNew();
    });
    head.append(title, reveal, add);
    root.append(head, secondary, list);
    sync();
    function editName(row, key, label) {
      const input = node("input", "ecs-name");
      input.setAttribute("aria-label", "\u7EC4\u4EF6\u540D\u79F0");
      input.value = label;
      input.maxLength = 64;
      const original = [...row.children];
      let done = false;
      function finish(cancel) {
        if (done) return;
        done = true;
        const name = input.value.trim();
        row.replaceChildren(...original);
        if (!cancel && name && name !== label) onRename(key, name);
      }
      input.addEventListener("keydown", (event) => {
        if (event.isComposing) return;
        if (event.key === "Enter" || event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          finish(event.key === "Escape");
        }
      });
      input.addEventListener("blur", () => finish(false));
      row.replaceChildren(input);
      input.select();
    }
    function options(row, item) {
      const { key, label } = item;
      const more = button("more", label + " \u7684\u66F4\u591A\u64CD\u4F5C", () => {
        dismissMenu?.();
        const menu = node("div", "ecs-options");
        menu.popover = "auto";
        menu.setAttribute("role", "menu");
        menu.setAttribute("aria-label", label);
        const close = () => {
          if (!menu.isConnected) return;
          window.removeEventListener("resize", close);
          root.parentElement?.removeEventListener("scroll", close);
          more.setAttribute("aria-expanded", "false");
          menu.remove();
          if (dismissMenu === close) dismissMenu = void 0;
        };
        dismissMenu = close;
        const action = (icon, text, run) => {
          const el = button(icon, text, () => {
            close();
            more.focus();
            run();
          }, icon === "delete" ? "ecs-delete" : "", text);
          el.setAttribute("role", "menuitem");
          menu.append(el);
          return el;
        };
        if (item.sessionId) action("rename", "\u91CD\u547D\u540D", () => editName(row, key, label));
        for (const link of connections(key)) {
          const entry = action("unlink", "\u89E3\u9664\u878D\u5408", () => onDetach(link.owner, link.key));
          const peer = node("span", "ecs-peer");
          peer.textContent = link.label;
          entry.title = "\u89E3\u9664\u4E0E\u300C" + link.label + "\u300D\u7684\u878D\u5408";
          entry.setAttribute("aria-label", entry.title);
          entry.append(peer);
        }
        action("delete", deletionCopy(item).action, () => onDelete(key));
        menu.addEventListener("toggle", (e) => {
          if (e.newState === "closed") close();
        });
        menu.addEventListener("keydown", (e) => {
          if (e.key === "Escape" || e.key === "Tab") {
            close();
            more.focus();
          } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const items = [...menu.children];
            const next = items.indexOf(document.activeElement) + (e.key === "ArrowDown" ? 1 : -1);
            items[(next + items.length) % items.length].focus();
          }
        });
        document.body.append(menu);
        more.setAttribute("aria-expanded", "true");
        menu.showPopover();
        const box = more.getBoundingClientRect();
        menu.style.left = Math.max(6, Math.min(box.left, innerWidth - menu.offsetWidth - 6)) + "px";
        menu.style.top = Math.max(6, box.bottom + menu.offsetHeight + 8 > innerHeight ? box.top - menu.offsetHeight - 4 : box.bottom + 4) + "px";
        window.addEventListener("resize", close);
        root.parentElement?.addEventListener("scroll", close);
        menu.firstElementChild.focus({ preventScroll: true });
      }, "ecs-more");
      more.setAttribute("aria-haspopup", "menu");
      more.setAttribute("aria-expanded", "false");
      return more;
    }
    const buttons = /* @__PURE__ */ new Map();
    function syncPending() {
      const statuses = sessionStatus.getSnapshot();
      for (const [id, button2] of buttons) {
        const label = pendingLabel(statuses.get(id));
        if ((button2.dataset.pending || "") === label) continue;
        const title2 = button2.getAttribute("aria-label");
        if (label) {
          button2.dataset.pending = label;
          button2.setAttribute("aria-description", label);
          button2.title = title2 + " \xB7 " + label;
        } else {
          delete button2.dataset.pending;
          button2.removeAttribute("aria-description");
          button2.title = title2;
        }
      }
    }
    const stopStatus = sessionStatus.subscribe(syncPending);
    function update(items, activeId, hiddenKeys) {
      if (disposed) return;
      const signature = JSON.stringify(items.map((i) => [i.key, i.label, i.icon, componentState(i, activeId), i.sessionId, canUse(i.key), hiddenKeys.has(i.key)]));
      if (signature === last) return;
      last = signature;
      dismissMenu?.();
      buttons.clear();
      list.replaceChildren();
      hiddenList.replaceChildren();
      for (const item of items) {
        const { key, label } = item;
        const state = componentState(item, activeId);
        const row = node("div", "ecs-line ecs-item");
        row.dataset.state = state;
        const concealed = hiddenKeys.has(key);
        row.toggleAttribute("data-concealed", concealed);
        const open = button("panel", label, () => onOpen(key), "ecs-main", label);
        if (canUse(key)) {
          open.draggable = true;
          row.dataset.ecsTarget = key;
          open.dataset.ecsSource = key;
          open.setAttribute("aria-description", "\u62D6\u5230\u53E6\u4E00\u4E2A\u7EC4\u4EF6\u4E0A\u878D\u5408\uFF0C\u62D6\u5230\u4F1A\u8BDD\u4E2D\u4F7F\u7528\uFF0C\u6216\u62D6\u5230\u5DE5\u4F5C\u533A\u65B0\u5EFA\u4F1A\u8BDD");
        }
        const glyph = iconFor(item);
        const svg = open.querySelector("svg");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("stroke-width", "2");
        if (!concealed) svg.style.cssText = "color:white;padding:2px;box-sizing:border-box;width:17px;height:17px;border-radius:5px;background:" + glyph.color;
        svg.firstChild.setAttribute("d", glyph.path);
        if (state === "current") open.setAttribute("aria-current", "page");
        if (item.sessionId) buttons.set(item.sessionId, open);
        const eye = button(
          concealed ? "eyeOff" : "eye",
          (concealed ? "\u53D6\u6D88\u9690\u85CF" : "\u9690\u85CF") + "\u300C" + label + "\u300D",
          () => onVisibility(key, !concealed),
          "ecs-eye"
        );
        row.append(open, eye, options(row, item));
        const directory = concealed ? hiddenList : list;
        directory.append(row);
      }
      syncPending();
      sync();
    }
    function attach() {
      const port = document.querySelector("[data-sidebar-scrollport]");
      if (!port) {
        root.remove();
        return;
      }
      const nav = port.querySelector(":scope > nav");
      const before = nav ? nav.nextElementSibling : port.firstElementChild;
      if (before !== root) port.insertBefore(root, before);
    }
    const observer = new MutationObserver(() => {
      if (root.isConnected && root.parentElement?.hasAttribute("data-sidebar-scrollport") && root.previousElementSibling?.localName === "nav") return;
      attach();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true, attributeFilter: ["data-sidebar-scrollport"] });
    attach();
    return {
      update,
      setWorkspaceRows(keys) {
        const signature = JSON.stringify(keys);
        if (signature === lastRows) return;
        lastRows = signature;
        const rules = keys.map((key) => {
          const row = '[data-row-key="' + CSS.escape(key) + '"]';
          const area = "[data-sidebar-scrollport] [data-sidebar-list-area] ";
          const group = key.startsWith("workspace:") ? ", " + area + '[style*="--dsh-workspace-indent"]:has(> span > ' + row + '):not(:has([style*="--dsh-workspace-indent"]))' : "";
          return area + row + group + " { display:none !important; }";
        });
        const next = css + rules.join("\n");
        if (style.textContent !== next) style.textContent = next;
      },
      dispose() {
        disposed = true;
        stopStatus();
        stopDrag();
        buttons.clear();
        dismissMenu?.();
        observer.disconnect();
        root.remove();
        style.remove();
      }
    };
  }

  // src/composer.js
  var css2 = `
/* A third-party page may set display:none directly on DSH's composer.
   Only reveal it while its own chat is actually in use. */
[data-conversation-variant="main"] .ecs-host[data-page]:has([data-chat-aside]) [data-conversation-scroll] > [data-composer-seat],
[data-conversation-variant="main"] [data-conversation-scroll] > [data-composer-seat]:has(.ecs-first) {
  display: block !important;
}
/* Before the first message DSH has no chat aside. Keep the native hero
   composer visible even if the page plugin hid its seat with inline CSS. */
[data-conversation-variant="main"] .ecs-host[data-project][data-page][data-draft=chat]
  .ecs-conversation [data-conversation-scroll] > [data-composer-seat] {
  display: flex !important;
}
.ecs-first {
  padding: 0 var(--dsh-composer-side-clearance, 20px) 18px;
  font-size: var(--dsh-content-font-size, 14px);
}
.ecs-first form {
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l2);
  box-sizing: border-box; margin: 0 auto; width: 100%; max-width: var(--dsh-composer-card-max-width, 760px);
  background: var(--dsw-specific-input-major, Canvas); color: var(--dsw-alias-label-primary, CanvasText);
  border-radius: var(--dsw-radius-panel, 20px); box-shadow: var(--dsw-elevation-soft, 0 0 0 1px #8883, 0 3px 14px #0001);
  padding: 10px 10px 8px 16px;
}
.ecs-first textarea {
  display: block; width: 100%; background: none; border: 0; padding: 0; margin: 0 0 10px;
  font: inherit; line-height: calc(24px + var(--dsh-content-font-delta, 0px)); color: inherit;
  max-height: min(30dvh, 210px); resize: none; outline: none; field-sizing: content; min-height: 24px;
}
.ecs-first textarea::placeholder { color: var(--dsw-alias-label-tertiary, GrayText); }
.ecs-first footer { display: flex; gap: 8px; align-items: center; font-size: 13px; color: var(--dsw-alias-label-secondary, GrayText); }
.ecs-first .ecs-target { display: flex; flex: 1; gap: 6px; align-items: center; min-width: 0; }
.ecs-first .ecs-target span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ecs-first button {
  font: inherit; color: inherit; background: none; padding: 4px 8px; border: 0; border-radius: var(--dsw-radius-sm, 6px); cursor: pointer;
}
.ecs-first button:hover { background: var(--dsw-alias-interactive-bg-hover, #8882); }
.ecs-first button[type=submit] {
  display: grid; place-items: center; border-radius: 50%; padding: 0; width: 30px; height: 30px;
  color: white; background: var(--dsw-alias-state-business-primary, #4777ee);
}
.ecs-first button:disabled { opacity: .42; cursor: default; }
.ecs-first [role=alert] { color: var(--dsw-alias-state-danger-primary, #cf5348); font-size: 13px; margin-bottom: 6px; }
[data-conversation-content][data-conversation-variant=main][data-content-phase=hero][data-conversation-session]
  [data-conversation-scroll] > [data-composer-seat]:has(.ecs-first-view) {
  display:flex !important; box-sizing:border-box; position:absolute !important; inset:0 !important;
  height:100%; min-height:0; flex-direction:column; margin:0; padding-top:0;
}
.ecs-first-view { flex:1 1 0; min-height:0; overflow:auto; display:flex; flex-direction:column; }
.ecs-first-view + .ecs-first { flex:none; padding-top:10px; }
`;
  function mountComposer(ctx, React, api) {
    const h = React.createElement;
    const style = document.createElement("style");
    style.textContent = css2;
    document.head.append(style);
    const placeholder = ctx.slots.inject("conversation.input.placeholder", () => ctx.slots.register({
      name: "conversation.input.placeholder",
      priority: -10,
      select: ({ sessionId }) => api.getItem(sessionId) ? { id: sessionId } : null
    }, ({ sessionId }) => {
      const item = React.useSyncExternalStore(api.subscribe, () => api.getItem(sessionId));
      if (item?.dedicated) return "\u4E0E\u300C" + item.label + "\u300D\u5BF9\u8BDD\u2026";
      if (item?.packageName) return "\u60F3\u600E\u4E48\u6539\u300C" + item.label + "\u300D\uFF1F";
      return item?.html ? "\u8BA9 AI \u64CD\u4F5C\u6216\u4FEE\u6539\u7EC4\u4EF6\u2026" : "\u63CF\u8FF0\u4F60\u60F3\u8981\u7684\u7EC4\u4EF6\u2026";
    }));
    class PreviewBoundary extends React.Component {
      state = { failed: false };
      static getDerivedStateFromError() {
        return { failed: true };
      }
      render() {
        return this.state.failed ? h("div", { role: "status" }, "\u8FD9\u4E2A\u9875\u9762\u9700\u8981\u5728\u6709\u6D88\u606F\u7684\u4F1A\u8BDD\u4E2D\u6253\u5F00\u3002") : this.props.children;
      }
    }
    function begin(origin, draft, blank) {
      const view = !draft.panel && blank && draft.item.slot === "conversation.view" && ctx.slots.entriesOfSlot?.("conversation.view").find((v) => v.module === draft.item.module && v.options.id === draft.item.id);
      function FirstMessage(props) {
        const [text, setText] = React.useState(draft.text);
        const [error, setError] = React.useState("");
        const [busy, setBusy] = React.useState(false);
        const input = React.useRef(null);
        React.useLayoutEffect(() => {
          if (!draft.panel) input.current?.focus({ preventScroll: true });
        }, []);
        const cancel = () => {
          if (!draft.sending) api.cancel();
        };
        async function send(e) {
          e.preventDefault();
          if (!text.trim() || draft.sending) return;
          draft.sending = true;
          setBusy(true);
          setError("");
          try {
            await api.submit(draft, text.trim());
          } catch (cause) {
            setError(cause?.message || String(cause));
            setBusy(false);
            requestAnimationFrame(() => input.current?.focus());
          } finally {
            draft.sending = false;
          }
        }
        const label = draft.item.label;
        const svg = (d) => h("svg", {
          width: 16,
          height: 16,
          viewBox: "0 0 16 16",
          fill: "none",
          stroke: "currentColor",
          strokeWidth: 1.45,
          strokeLinecap: "round",
          strokeLinejoin: "round",
          "aria-hidden": true
        }, h("path", { d }));
        const form = h(
          "div",
          { className: "ecs-first" },
          h(
            "form",
            { onSubmit: send, "aria-label": "\u4FEE\u6539" + label, "aria-busy": busy },
            h("textarea", {
              ref: input,
              rows: 1,
              value: text,
              readOnly: busy,
              "aria-label": "\u4FEE\u6539\u9700\u6C42",
              placeholder: "\u60F3\u600E\u4E48\u6539\u300C" + label + "\u300D\uFF1F",
              onChange(e) {
                draft.text = e.target.value;
                setText(draft.text);
              },
              onKeyDown(e) {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === "Escape") {
                  e.stopPropagation();
                  e.preventDefault();
                  cancel();
                }
                if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
                  e.preventDefault();
                  e.stopPropagation();
                  e.currentTarget.form.requestSubmit();
                }
              }
            }),
            error && h("div", { role: "alert" }, error),
            h(
              "footer",
              null,
              h(
                "div",
                { className: "ecs-target", title: "\u9996\u6B21\u53D1\u9001\u65F6\u521B\u5EFA\u72EC\u7ACB\u5DE5\u4F5C\u533A\uFF0C\u4FDD\u7559\u539F\u63D2\u4EF6\u548C\u5F53\u524D\u4F1A\u8BDD\u8349\u7A3F" },
                svg("M10.5 3.5 12 2l2 2-1.5 1.5m-2-2-8 8-.5 2.5 2.5-.5 8-8m-2-2 2 2"),
                h("span", null, label + " \xB7 \u72EC\u7ACB\u4F1A\u8BDD")
              ),
              h("button", { type: "button", title: "Esc", onClick: cancel, disabled: busy }, "\u53D6\u6D88"),
              h(
                "button",
                { type: "submit", disabled: busy || !text.trim(), "aria-label": "\u53D1\u9001\u4FEE\u6539\u9700\u6C42", title: "\u53D1\u9001" },
                svg("M8 14V2M3 7l5-5 5 5")
              )
            )
          )
        );
        if (!view) return form;
        return h(React.Fragment, null, h(
          "div",
          { className: "ecs-first-view" },
          h(PreviewBoundary, null, h(view.component, props))
        ), form);
      }
      if (draft.panel) {
        draft.Form = FirstMessage;
        return;
      }
      return ctx.slots.inject("conversation.composer", () => ctx.slots.register({
        name: "conversation.composer",
        priority: -20,
        ...view && { store: view.store, inject: view.inject, locale: view.locale },
        select: ({ sessionId, pendingInteraction }) => sessionId === origin && !pendingInteraction ? { active: true } : null
      }, FirstMessage));
    }
    return { begin, dispose() {
      placeholder();
      style.remove();
    } };
  }

  // src/controls.js
  function installControls(fused = false) {
    const actions = /* @__PURE__ */ new Map();
    const ids = /* @__PURE__ */ new WeakMap();
    const prefix = Math.random().toString(36).slice(2, 6) + "-";
    let count = 0;
    const text = (v, n = 100) => String(v || "").replace(/\s+/g, " ").trim().slice(0, n);
    const selector = 'button,[role="button"],[role="switch"],input,select,textarea,[data-port],[data-act]';
    function controls() {
      return [...document.querySelectorAll(selector)].filter((el) => !el.matches('input[type="hidden"],input[type="password"],input[type="file"],[autocomplete*="password"]') && !el.closest('[inert],[aria-hidden="true"],[data-private]') && el.getClientRects().length && el.checkVisibility({ visibilityProperty: true, opacityProperty: true }));
    }
    const id = (el) => {
      if (!ids.has(el)) ids.set(el, prefix + ++count);
      return ids.get(el);
    };
    function describe(el) {
      const group = el.closest("[data-node]");
      const node2 = group?.parentElement?.closest("[data-node]") || group;
      const kind = el.dataset.port || el.getAttribute("role") || el.type || el.localName;
      const label = text(el.getAttribute("aria-label") || el.title || el.labels?.[0]?.innerText || el.placeholder || el.innerText || el.dataset.act || el.name || el.id || kind);
      const item = { id: id(el), kind, label };
      if (node2) item.node = text(node2.querySelector(".node-title,[data-node-title]")?.textContent || node2.dataset.node);
      if (el.matches("input,textarea,select")) item.value = text(el.value, 250);
      if (el.options) item.options = [...el.options].slice(0, 24).map((o) => text(o.value));
      if (el.matches(':disabled,[aria-disabled="true"]')) item.disabled = true;
      if (el.matches("[type=checkbox],[type=radio]")) item.checked = el.checked;
      return item;
    }
    const center = (el) => {
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    };
    function connections(els) {
      const ports = els.filter((el) => el.dataset.port).map((el) => ({ el, ...center(el) }));
      if (!ports.length) return [];
      const edges = [];
      for (const path of [...document.querySelectorAll("path[data-edge]")].slice(0, 100)) {
        const matrix = path.getScreenCTM();
        if (!matrix || !path.getAttribute("d")) continue;
        const nearest = (at, side) => {
          const pt = path.getPointAtLength(at).matrixTransform(matrix);
          const port = ports.find((p) => p.el.dataset.port === side && Math.hypot(pt.x - p.x, pt.y - p.y) < 8);
          return port && id(port.el);
        };
        const from = nearest(0, "out"), to = nearest(path.getTotalLength(), "in");
        if (from && to) edges.push({ from, to });
      }
      return edges;
    }
    function inspect(els) {
      const result = {
        title: text(document.title),
        text: text(document.body?.innerText, 2100),
        actions: [...actions].map(([name, a]) => ({ name, description: a.description })),
        edges: connections(els),
        controls: []
      };
      let size = JSON.stringify(result).length;
      for (const el of els) {
        const entry = describe(el);
        size += JSON.stringify(entry).length + 1;
        if (size > 29500) {
          result.truncated = true;
          break;
        }
        result.controls.push(entry);
      }
      return result;
    }
    function connect(from, to) {
      if (from.dataset.port !== "out" || to?.dataset.port !== "in") throw Error("\u8BF7\u9009\u62E9\u8F93\u51FA\u7AEF\u53E3\u548C\u8F93\u5165\u7AEF\u53E3\u3002");
      const start2 = center(from), end = center(to);
      if (!to.contains(document.elementFromPoint(end.x, end.y))) throw Error("\u8BF7\u5148\u8BA9\u76EE\u6807\u7AEF\u53E3\u8FDB\u5165\u89C6\u91CE\uFF0C\u4F8B\u5982\u70B9\u51FB\u9002\u5E94\u5168\u90E8\u8282\u70B9\u3002");
      const fire = (el, type, p) => el.dispatchEvent(new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        isPrimary: true,
        pointerType: "mouse",
        buttons: type === "pointerup" ? 0 : 1,
        button: 0,
        clientX: p.x,
        clientY: p.y
      }));
      fire(from, "pointerdown", start2);
      fire(to, "pointermove", end);
      fire(to, "pointerup", end);
      return { dispatched: "connect", hint: "\u91CD\u65B0 inspect \u6838\u5B9E\u8FDE\u7EBF\u3002" };
    }
    function fill(el, value) {
      if (!el.matches("textarea,select,input:not([type=button],[type=submit],[type=reset],[type=image],[type=checkbox],[type=radio])") || el.readOnly || typeof value !== "string") throw Error("\u6B64\u63A7\u4EF6\u4E0D\u53EF\u586B\u5199\u3002");
      if (el.options && ![...el.options].some((o) => o.value === value && !o.disabled)) throw Error("\u9009\u9879\u4E0D\u5B58\u5728\u3002");
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")?.set;
      if (!setter) throw Error("\u6B64\u63A7\u4EF6\u4E0D\u53EF\u586B\u5199\u3002");
      setter.call(el, el.maxLength >= 0 ? value.slice(0, el.maxLength) : value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return { value: text(el.value, 250) };
    }
    async function run({ action, target, value, to }) {
      if (action === "peers") return [];
      if (action === "actions") return [...actions].map(([name, a]) => ({ name, description: a.description }));
      if (action === "call") {
        const entry = actions.get(target);
        if (!entry) throw Error("\u6CA1\u6709\u8FD9\u4E2A\u64CD\u4F5C\u3002");
        return { result: await entry.fn(JSON.parse(value || "{}")) ?? null };
      }
      const els = controls();
      if (action === "inspect") return inspect(els);
      const find = (key) => els.find((el2) => ids.get(el2) === key);
      const el = find(target);
      if (!el || el.matches(':disabled,[aria-disabled="true"]')) throw Error("\u63A7\u4EF6\u5DF2\u53D8\u5316\u6216\u4E0D\u53EF\u7528\uFF0C\u8BF7\u91CD\u65B0 inspect\u3002");
      if (action === "fill") return fill(el, value);
      if (action === "connect") return connect(el, find(to));
      if (action !== "click" || el.dataset.port) throw Error("\u64CD\u4F5C\u4E0D\u9002\u7528\u3002");
      el.click();
      return { dispatched: "click", label: describe(el).label };
    }
    function peerRequest(request) {
      if (!fused || parent === window) return request.method === "peers" ? Promise.resolve([]) : Promise.reject(Error("\u6CA1\u6709\u5DF2\u878D\u5408\u7684\u7EC4\u4EF6\u3002"));
      return new Promise((resolve, reject) => {
        const { port1, port2 } = new MessageChannel();
        const timer = setTimeout(() => {
          port1.close();
          reject(Error("\u672A\u8FDE\u63A5\u878D\u5408\u7EC4\u4EF6\u6216\u64CD\u4F5C\u8D85\u65F6\u3002"));
        }, 1e4);
        port1.onmessage = ({ data }) => {
          clearTimeout(timer);
          port1.close();
          if (data?.error) reject(Error(data.error));
          else resolve(data?.result);
        };
        parent.postMessage({ type: "dsh-fusion-request", request }, "*", [port2]);
      });
    }
    window.dshComponent = Object.freeze({
      peers: () => peerRequest({ method: "peers" }),
      call: (key, name, args = {}) => peerRequest({ method: "call", key, name, args }),
      expose(name, description, fn) {
        if (!name || typeof name !== "string" || name.length > 64 || typeof fn !== "function" || actions.size >= 32) throw Error("\u65E0\u6548\u7EC4\u4EF6\u64CD\u4F5C");
        actions.set(name, { description: text(description, 240), fn });
        return () => actions.delete(name);
      }
    });
    window.addEventListener("message", async (event) => {
      const port = event.ports[0];
      if (event.source !== parent || !port || event.data?.type !== "component-ui") return;
      try {
        const result = JSON.stringify(await run(event.data.input));
        if (result.length > 32e3) throw Error("\u7ED3\u679C\u8FC7\u957F\u3002");
        port.postMessage(result);
      } catch (e) {
        port.postMessage(JSON.stringify({ error: text(e?.message, 350) }));
      } finally {
        port.close();
      }
    });
  }
  function frameActions(frame, signal) {
    return function invoke(input) {
      return new Promise((resolve) => {
        const { port1, port2 } = new MessageChannel();
        const cancel = () => finish('{"error":"\u7EC4\u4EF6\u672A\u8FD4\u56DE\u7ED3\u679C\uFF0C\u8BF7\u5148\u6838\u5B9E\u72B6\u6001\u3002"}');
        const timer = setTimeout(cancel, 8e3);
        function finish(value) {
          clearTimeout(timer);
          signal.removeEventListener("abort", cancel);
          port1.close();
          resolve(value);
        }
        if (signal.aborted || !frame.contentWindow) return cancel();
        signal.addEventListener("abort", cancel, { once: true });
        port1.onmessage = (e) => finish(typeof e.data === "string" && e.data.length <= 32e3 ? e.data : '{"error":"\u65E0\u6548\u8FD4\u56DE\u503C"}');
        frame.contentWindow.postMessage({ type: "component-ui", input }, "*", [port2]);
      });
    };
  }
  function serveFrame(ctx, sessionId, frame, key) {
    const controller = new AbortController();
    const invoke = frameActions(frame, controller.signal);
    return serveSession(ctx, sessionId, key ? { key } : null, controller, (input) => frame.isConnected ? invoke(input) : '{"error":"\u7EC4\u4EF6\u5DF2\u5173\u95ED"}');
  }
  function serveSession(ctx, sessionId, activation, controller, invoke) {
    const { signal } = controller;
    const token = activation ? crypto.randomUUID() : void 0;
    const send = (name, data = {}) => ctx.connection.rpc.call("/component-sessions", name, { sessionId, token, ...data }, signal);
    async function listen() {
      if (activation && !(await send("activate", activation)).ok) return;
      while (!signal.aborted) {
        try {
          const r = await send("listen");
          if (signal.aborted) break;
          if (!r.ok) throw Error();
          if (r.value) {
            const result = await invoke(r.value.input);
            if (!signal.aborted) await send("reply", { ticket: r.value.ticket, result });
          }
        } catch {
          if (!signal.aborted) await new Promise((resolve) => setTimeout(resolve, 1500));
        }
      }
    }
    void listen().catch(() => {
    });
    return () => {
      controller.abort();
      if (activation) ctx.connection.rpc.call("/component-sessions", "release", { sessionId, token }, AbortSignal.timeout(4e3)).catch(() => {
      });
    };
  }

  // src/fusion.js
  function bounded(value, limit = 16e3) {
    const str = JSON.stringify(value ?? null);
    if (str.length > limit) throw Error("\u6570\u636E\u8FC7\u957F\uFF0C\u8BF7\u8FD4\u56DE\u6458\u8981\u6216\u8D44\u6E90\u6807\u8BC6\u3002");
    return JSON.parse(str);
  }
  function fusionBridge(items, plan) {
    const peers = new Map(items.map(({ key, label }) => [key, { key, label, methods: /* @__PURE__ */ new Map() }]));
    const direct = new Set(plan?.direct || [items[0].key]);
    const tabs = new Set(plan?.tabs || peers.keys());
    const linked = /* @__PURE__ */ new Map();
    if (plan) {
      for (const [parent2, child] of plan.links) {
        if (!linked.has(parent2)) linked.set(parent2, /* @__PURE__ */ new Set());
        linked.get(parent2).add(child);
      }
    } else linked.set(items[0].key, new Set(peers.keys()));
    let disposed = false;
    const adjacent = (a, b) => !disposed && a !== b && peers.has(a) && peers.has(b) && (direct.has(a) && direct.has(b) || linked.get(a)?.has(b) || linked.get(b)?.has(a));
    const active = /* @__PURE__ */ new Set();
    async function describe(peer) {
      const actions = peer.invoke ? await peer.invoke({ action: "actions" }) : [...peer.methods].map(([name, { description }]) => ({ name, description }));
      return { key: peer.key, label: peer.label, actions: Array.isArray(actions) ? actions : [] };
    }
    async function call(key, name, args) {
      const peer = peers.get(key);
      if (!peer || disposed || typeof name !== "string" || !name || name.length > 64) throw Error("\u672A\u627E\u5230\u878D\u5408\u63A5\u53E3\u3002");
      const input = bounded(args);
      if (active.has(key)) throw Error("\u8BE5\u7EC4\u4EF6\u6B63\u5728\u6267\u884C\u53E6\u4E00\u9879\u64CD\u4F5C\u3002");
      active.add(key);
      let timer;
      try {
        const run = async () => {
          if (peer.invoke) {
            const reply = await peer.invoke({ action: "call", target: name, value: JSON.stringify(input) });
            return reply.result;
          }
          const method = peer.methods.get(name);
          if (!method) throw Error("\u7EC4\u4EF6\u672A\u66B4\u9732\u6B64\u63A5\u53E3\u3002");
          return method.fn(input);
        };
        const value = await Promise.race([run(), new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error("\u8C03\u7528\u8D85\u65F6\uFF0C\u8BF7\u5148\u6838\u5BF9\u6267\u884C\u72B6\u6001\u3002")), 8500);
        })]);
        if (disposed) throw Error("\u5DF2\u89E3\u9664\u878D\u5408\u3002");
        return bounded(value, 3e4);
      } finally {
        clearTimeout(timer);
        active.delete(key);
      }
    }
    for (const peer of peers.values()) {
      peer.api = Object.freeze({
        expose(name, description, fn) {
          if (disposed || !name || typeof name !== "string" || name.length > 64 || typeof fn !== "function" || peer.methods.size >= 32)
            throw Error("\u65E0\u6548\u7EC4\u4EF6\u64CD\u4F5C\u3002");
          const method = { description: String(description).slice(0, 240), fn };
          peer.methods.set(name, method);
          return () => {
            if (peer.methods.get(name) === method) peer.methods.delete(name);
          };
        },
        async peers() {
          if (disposed) return [];
          const rows = await Promise.all([...peers.values()].filter((p) => adjacent(peer.key, p.key)).map(describe));
          return disposed ? [] : bounded(rows, 31e3);
        },
        async call(key, name, args = {}) {
          if (!adjacent(peer.key, key)) throw Error("\u7EC4\u4EF6\u4E4B\u95F4\u6CA1\u6709\u76F4\u63A5\u878D\u5408\u3002");
          return call(key, name, args);
        }
      });
      peer.serve = (_ctx, _id, frame) => {
        const controller = new AbortController();
        const invoke = frameActions(frame, controller.signal);
        const send = async (input) => {
          const reply = JSON.parse(await invoke(input));
          if (reply?.error) throw Error(reply.error);
          return reply;
        };
        peer.invoke = send;
        const receive = async (event) => {
          const port = event.ports[0];
          if (!port || !event.source || event.source !== frame.contentWindow || event.data?.type !== "dsh-fusion-request") return;
          const req = event.data.request;
          try {
            if (disposed || !frame.isConnected || !["peers", "call"].includes(req?.method)) throw Error("\u7EC4\u4EF6\u8BF7\u6C42\u65E0\u6548\u3002");
            const result = req.method === "peers" ? await peer.api.peers() : await peer.api.call(req.key, req.name, req.args);
            if (!controller.signal.aborted) port.postMessage({ result });
          } catch (e) {
            port.postMessage({ error: String(e.message).slice(0, 350) });
          } finally {
            port.close();
          }
        };
        window.addEventListener("message", receive);
        return () => {
          window.removeEventListener("message", receive);
          controller.abort();
          if (peer.invoke === send) delete peer.invoke;
        };
      };
    }
    return {
      api: (key) => peers.get(key)?.api,
      serve: (key) => peers.get(key)?.serve,
      async execute(input, visible) {
        try {
          const key = input.component || visible;
          const peer = peers.get(key);
          let value;
          if (disposed || !peer) throw Error("\u7EC4\u4EF6\u5DF2\u5207\u6362\u3002");
          if (!tabs.has(key)) throw Error("\u8BF7\u901A\u8FC7\u4E0A\u7EA7\u7EC4\u4EF6\u8C03\u7528\u8BE5\u63A5\u53E3\u3002");
          if (input.action === "peers") value = await Promise.all([...peers.values()].filter((p) => tabs.has(p.key)).map(describe));
          else if (input.action === "call") value = { result: await call(key, input.target, JSON.parse(input.value || "{}")) };
          else if (key !== visible) throw Error("\u8BF7\u5148\u5207\u6362\u5230\u6B64\u7EC4\u4EF6\u3002");
          else if (peer.invoke) value = await peer.invoke(input);
          else if (input.action === "inspect") value = await describe(peer);
          else throw Error("\u8BF7\u4F7F\u7528\u7EC4\u4EF6\u66B4\u9732\u7684\u5177\u540D\u63A5\u53E3\u3002");
          return JSON.stringify(bounded(value, 32e3));
        } catch (e) {
          return JSON.stringify({ error: String(e.message).slice(0, 350) });
        }
      },
      dispose() {
        disposed = true;
        peers.clear();
      }
    };
  }

  // src/frame.js
  function apiOrigins(value, host) {
    const allowed = /* @__PURE__ */ new Set();
    for (const word of value.trim().split(/\s+/).slice(0, 16)) {
      if (!/^https?:\/\/[a-z0-9.\[\]:-]+\/?$/i.test(word)) continue;
      try {
        const url = new URL(word);
        if (url.origin !== host && !url.hostname.endsWith(".localhost")) allowed.add(url.origin);
      } catch {
      }
    }
    return [...allowed];
  }
  function createFrame(React, ctx, head, origins) {
    const h = React.createElement;
    return function Frame({ route, panelKey, sessionId, html, title, style, serve, readOnly, project, owner }) {
      const [address, setAddress] = React.useState(null);
      const [ready, setReady] = React.useState(false);
      const frame = React.useRef(null);
      const source = React.useMemo(() => {
        const template = document.createElement("template");
        template.innerHTML = html;
        const meta = template.content.querySelector('meta[name="dsh-connect"]');
        const sources = meta && !readOnly ? origins(meta.content, location.origin).join(" ") : "";
        if (!sources) return head + html;
        const policy = "img-src data: blob: " + sources + "; media-src data: blob: " + sources + "; connect-src " + sources;
        return head.replace("img-src data: blob:", policy) + html;
      }, [html, readOnly]);
      React.useEffect(() => {
        if (readOnly) return;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6500);
        let cancelled = false;
        const start2 = async () => {
          try {
            if (!["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) throw Error();
            const result = await ctx.connection.rpc.call(route, "frame", { key: panelKey, sessionId, parent: location.origin, project, owner }, controller.signal);
            if (cancelled) return;
            if (!result.ok || typeof result.value !== "string" || !/^http:\/\/ecs-[0-9a-f]{36}\.localhost:\d{1,5}\/[a-f0-9]{48}$/.test(result.value)) throw Error();
            const url = new URL(result.value);
            if (url.origin === location.origin) throw Error();
            setAddress(url);
          } catch {
            if (!cancelled) setAddress(false);
          } finally {
            clearTimeout(timer);
          }
        };
        void start2();
        return () => {
          cancelled = true;
          clearTimeout(timer);
          controller.abort();
        };
      }, [route, panelKey, sessionId, readOnly, project, owner]);
      React.useLayoutEffect(() => {
        if (!address || readOnly) return;
        const receive = (e) => {
          if (e.data !== "dsh-panel-ready" || e.origin !== address.origin || !e.source || e.source !== frame.current?.contentWindow) return;
          clear();
          e.source.postMessage({ type: "dsh-panel-document", source }, address.origin);
          setReady(true);
        };
        const timer = setTimeout(() => {
          clear();
          setAddress(false);
        }, 3e3);
        function clear() {
          clearTimeout(timer);
          window.removeEventListener("message", receive);
        }
        window.addEventListener("message", receive);
        return clear;
      }, [address, source, readOnly]);
      React.useEffect(() => {
        if (ready && serve && !readOnly) return serve(ctx, sessionId, frame.current, project ? panelKey : void 0);
      }, [ready, serve, sessionId, readOnly, project, panelKey]);
      const props = { ref: frame, title, style, referrerPolicy: "no-referrer" };
      if (readOnly || address === false) return h(
        React.Fragment,
        null,
        !readOnly && h("div", { role: "status" }, "\u7EC4\u4EF6\u5B58\u50A8\u6682\u4E0D\u53EF\u7528\uFF0C\u5F53\u524D\u4E3A\u4E34\u65F6\u9884\u89C8\u3002"),
        h("iframe", { ...props, key: "temporary", sandbox: "allow-scripts", srcDoc: source, onLoad: () => setReady(true) })
      );
      if (!address) return null;
      return h("iframe", { ...props, key: address.href, src: address.href, sandbox: "allow-scripts allow-same-origin" });
    };
  }

  // src/view.js
  var sandboxHead = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; worker-src 'none'">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="x-dns-prefetch-control" content="off">
<style>html{color-scheme:light dark}body{font:14px system-ui,sans-serif}</style>
<script>
  for (const type of ['click', 'auxclick']) {
    addEventListener(type, event => {
      const link = event.target.closest?.('a,area')
      if (link && !link.getAttribute('href')?.startsWith('#')) event.preventDefault()
    }, true)
  }
  window.navigation?.addEventListener('navigate', event => {
    if (!event.hashChange && event.cancelable) event.preventDefault()
  })
<\/script>`;
  function previewDocument(html, fused = false) {
    return sandboxHead + "<script>;(" + installControls.toString() + ")(" + (fused ? "true" : "") + ")<\/script>" + html;
  }
  var chat = ".ecs-host:is(:has([data-chat-aside]),[data-draft=chat])";
  var split = chat + "[data-side]";
  var edge = 24;
  var chain = "M6.5 9.5l3-3M5.4 6.6l-2.5 2.5a2.83 2.83 0 0 0 4 4l2.5-2.5M6.6 5.4l2.5-2.5a2.83 2.83 0 0 1 4 4l-2.5 2.5";
  var halfChain = "M1 8h5.5M7 11a3 3 0 0 1 0-6h4.5a3 3 0 0 1 0 6Z";
  var linkMask = (path) => `url("data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'><path d='${path}' fill='none' stroke='black' stroke-width='1.5' stroke-linecap='round'/></svg>") center/contain no-repeat`;
  var css3 = `
.ecs-fused-name::before,
[data-conversation-tabs] :is([data-ecs-linked],[data-ecs-child]) > span::before,
.ecs-page-tabs :is([data-ecs-linked],[data-ecs-child])::before {
  content:""; display:inline-block; width:1em; height:1em; vertical-align:-.14em;
  margin-inline-end:4px; background:currentColor;
  mask:${linkMask(chain)};
}
[data-conversation-tabs] [data-ecs-child] > span::before,
.ecs-page-tabs [data-ecs-child]::before {
  mask:${linkMask(halfChain)}; margin-inline-end:2px;
}
.ecs-host, .ecs-conversation { display: contents; }
.ecs-chat-tools, .ecs-separator { display: none; }
.ecs-component {
  --ecs-line: var(--dsw-alias-border-l3, color-mix(in srgb, currentColor 12%, transparent));
  display: flex; flex-direction: column; min-width: 0; min-height: 0; flex: 1 1 0;
  position: absolute; inset: 0; visibility: hidden; isolation: isolate;
}
.ecs-host:is(:has(.ecs-marker),[data-draft=page]) .ecs-component, ${split} .ecs-component {
  position: relative; inset: auto; visibility: visible;
}
.ecs-host:has(.ecs-component) [data-conversation-scroll]:has(.ecs-marker) {
  flex: 0 1 auto; scrollbar-gutter: auto; margin: 0;
}
/* DSH still owns approvals, user questions and other pending interactions. */
.ecs-host:has(.ecs-component) [data-conversation-scroll]:has(.ecs-marker)
  > [data-composer-seat]:has([data-chain-overlay-fallback="conversation.composer"][style*="display: contents"]) {
  display: none;
}
.ecs-host[data-first] [data-conversation-scroll], .ecs-conversation > .ecs-first {display:none}
.ecs-host[data-project][data-draft=page] .ecs-conversation { display:none; }
.ecs-host[data-project][data-draft=chat]:not([data-side]) .ecs-conversation {
  display:flex; flex-direction:column; flex:1; min-width:0; min-height:0;
}
.ecs-host[data-project][data-draft=chat] [data-conversation-scroll] { min-width:0; overflow:auto; }
${chat}[data-first] .ecs-conversation { display:flex; flex-direction:column; min-height:0; min-width:0; }
${chat}[data-first]:not([data-side]) .ecs-conversation { flex:1 }
${chat}[data-first] .ecs-conversation > .ecs-first {display:block;margin-top:auto;min-width:0}
.ecs-page-tabs { display:flex; gap:28px; padding:0 28px; border-bottom:1px solid var(--dsw-alias-border-l3,#8883); }
.ecs-page-tabs button { font:inherit; color:var(--dsw-alias-label-secondary,inherit); background:none; padding:8px 0;
  border:0; border-bottom:2px solid transparent; cursor:pointer; }
.ecs-page-tabs button[aria-selected=true] {color:var(--dsw-alias-state-business-primary,#608eea);border-color:currentColor}
.ecs-page-tabs button {white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer}
button[data-ecs-workspace] > span {font-size:0}
button[data-ecs-workspace] > span::before {content:'\u7EC4\u4EF6\u5DE5\u4F5C\u533A';font-size:14px}
.ecs-plugin-page {display:flex;flex-direction:column;min-width:0;min-height:0;flex:1;overflow:auto}
${chat}[data-ready] .ecs-chat-tools {
  display:flex; align-items:center; gap:3px; min-height:34px; padding:2px 10px; flex:none;
}
.ecs-chat-tools button:first-child { margin-right:auto; }
${split} {
  display:flex;
  flex: 1 1 0; min-height: 0; min-width: 0; container-type: inline-size;
  --dsh-chat-content-width: min(calc(100% - 32px), 880px);
  --dsh-composer-side-clearance: 8px;
  --dsh-composer-card-max-width: min(calc(100% - 16px), 912px);
  --dsh-chat-end-inset: 0px;
}
${split} .ecs-conversation {
  display:flex; flex-direction:column; min-width:0; min-height:0; overflow:clip;
  flex: 0 0 var(--ecs-drag-width, min(var(--ecs-width, 420px), calc(100% - ${edge}px)));
}
${split} [data-conversation-scroll] { margin-right:0; }
${split} .ecs-component { z-index:1; }
@media (prefers-reduced-motion:no-preference) {
  ${split} .ecs-conversation { animation:ecs-reveal 165ms ease-out; }
  ${split}[data-side=right] .ecs-conversation { --ecs-from:inset(0 0 0 100%); }
}
@keyframes ecs-reveal { from { clip-path:var(--ecs-from, inset(0 100% 0 0)); } to { clip-path:inset(0); } }
.ecs-component:has(.ecs-separator[data-active]) iframe { pointer-events:none; }
${split}:has(.ecs-separator[data-active]) { cursor:col-resize; user-select:none; overflow:clip; }
${split}[data-side=right] .ecs-component { order: -1; }
/* Native chat handles otherwise block two vertical strips of a component.
   Follow the same page/split states as above, leaving embedded chats alone. */
[data-conversation-variant=main]:has(
  .ecs-host .ecs-marker, .ecs-host[data-draft=page],
  .ecs-host[data-side] [data-chat-aside], .ecs-host[data-side][data-draft=chat]
) > [data-slot-factory-children="conversation.content:widthControls"] > * { display:none; }
${split} .ecs-separator {
  display:block;
  position:absolute; top:0; bottom:0; right:-4px; z-index:3; width:9px; cursor:col-resize;
  touch-action:none; outline:none; background:transparent;
}
.ecs-host[data-side=left] .ecs-separator { left:-4px; right:auto; }
.ecs-separator::before { content:''; position:absolute; inset:0 4px; background:var(--ecs-line); }
.ecs-separator:is(:hover,:focus-visible,[data-active])::before {
  inset-inline:3px; background:var(--dsw-alias-state-business-primary, #608eea);
}
@container (max-width: 620px) {
  ${split} .ecs-conversation { flex-basis:100%; }
  ${split} .ecs-component { position:absolute; inset:0; visibility:hidden; }
  ${split} .ecs-chat-tools button:not(:last-child) { display:none; }
  ${split} .ecs-chat-tools { justify-content:end; }
}
.ecs-component .ecs-past {
  align-self: center; margin-block: 6px; font: inherit; font-size: 13px;
  background: transparent; color:inherit; padding: 4px 10px; border: 1px solid var(--ecs-line); border-radius: 8px; cursor: pointer;
}
.ecs-component > [role=alert] { font-size:13px; color:var(--dsw-alias-state-danger-primary, #ce5555); padding:8px 14px; }
.ecs-component > iframe { display:block; flex:1 1 0; min-width:0; min-height:0; width:100%; height:0; border:0; }
.ecs-host .ecs-component[data-inactive] {
  position:absolute !important; inset:0 !important; visibility:hidden !important; pointer-events:none;
}
.ecs-chat-action {
  display:inline-flex; align-items:center; justify-content:center; gap:5px; padding:0 6px; height:26px;
  border:0; border-radius:7px; background:transparent; color:var(--dsw-alias-label-secondary, inherit);
  font:inherit; font-size:13px; white-space:nowrap; cursor:pointer; -webkit-app-region:no-drag;
}
.ecs-chat-action:hover { background:var(--dsw-alias-interactive-bg-hover, #8882); }
`;
  var icons = {
    refresh: "M13.5 2v4H9.5M13.2 6a5.6 5.6 0 1 0 0 4",
    rollback: "M2 7V3m0 4h4M2 7a6 6 0 1 1 1.5 5M8 5v3l2 1"
  };
  function registerDeletion(ctx, React, api, { Modal, Button }) {
    const h = React.createElement;
    function ConfirmDeletion() {
      const item = React.useSyncExternalStore(api.subscribe, api.deletion);
      if (!item) return null;
      const copy = deletionCopy(item);
      return h(Modal, {
        open: true,
        tone: "warning",
        title: copy.title,
        description: copy.message,
        closeLabel: "\u5173\u95ED",
        onClose: api.cancelDelete,
        footer: h(
          React.Fragment,
          null,
          h(Button, { variant: "outline", "data-modal-autofocus": "", disabled: item.busy, onClick: api.cancelDelete }, "\u53D6\u6D88"),
          h(
            Button,
            { variant: "primary", style: { background: "#c73539", color: "white" }, disabled: item.busy, onClick: api.confirmDelete },
            item.busy ? copy.busy : copy.confirm
          )
        )
      }, item.error && h("div", { role: "alert", style: { fontSize: 13, color: "var(--dsw-alias-label-error, #df5656)" } }, item.error));
    }
    return ctx.slots.inject("shell.overlay", () => ctx.slots.register({
      name: "shell.overlay",
      id: "component-sessions.confirm-deletion"
    }, ConfirmDeletion));
  }
  function removalItems(api, h) {
    return api.grants().map(({ key, label, linked }) => ({
      id: "remove:" + key,
      key,
      label: linked ? h(
        "span",
        { title: linked },
        "\u4ECE\u672C\u4F1A\u8BDD\u79FB\u9664\u300C",
        h("span", { className: "ecs-fused-name", "data-ecs-linked": linked, title: linked }, label),
        "\u300D"
      ) : "\u4ECE\u672C\u4F1A\u8BDD\u79FB\u9664\u300C" + label + "\u300D"
    }));
  }
  function markLinkedTabs(members) {
    const strip = document.querySelector("[data-conversation-tabs]");
    const linked = new Map(members.filter((m) => m.linked || m.child).map((m) => [m.tabLabel, m]));
    if (!strip || !linked.size) return;
    function sync() {
      for (const tab of strip.querySelectorAll("[role=tab]")) {
        const member = linked.get(tab.textContent.trim());
        const previous = tab.dataset.ecsLinked || tab.dataset.ecsChild;
        if (previous && tab.title === previous) tab.removeAttribute("title");
        delete tab.dataset.ecsLinked;
        delete tab.dataset.ecsChild;
        delete tab.dataset.ecsChildKey;
        if (member?.child) tab.dataset.ecsChildKey = member.key;
        if (member?.linked) tab.dataset.ecsLinked = tab.title = member.linked;
        else if (member?.child) tab.dataset.ecsChild = tab.title = member.child;
      }
    }
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(strip, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      linked.clear();
      sync();
    };
  }
  function registerActions(ctx, React, MenuItemButton, api) {
    const h = React.createElement;
    function Rows({ onDismiss }) {
      const id = api.current();
      if (!id) return null;
      const item = api.snapshot(id);
      function action(name, label, path = "M2 2h12v12H2zM2 6h12M6 6v8", key) {
        return h(MenuItemButton, {
          key: key || name,
          onSelect() {
            onDismiss();
            api[name](id, key);
          },
          icon: h("svg", {
            viewBox: "0 0 16 16",
            width: 16,
            height: 16,
            fill: "none",
            stroke: "currentColor",
            strokeWidth: 1.25,
            strokeLinejoin: "round",
            strokeLinecap: "round",
            "aria-hidden": true
          }, h("path", { d: path }))
        }, label);
      }
      if (!item || item.project) return h(
        React.Fragment,
        null,
        item ? action("develop", "\u5F00\u53D1\u7EC4\u4EF6") : action("convert", "\u5C06\u6B64\u4F1A\u8BDD\u53D8\u6210\u7EC4\u4EF6"),
        removalItems(api, h).map((row) => action("removeUse", row.label, void 0, row.key))
      );
      if (item.closed || item.archived) return action("open", "\u91CD\u65B0\u6253\u5F00\u7EC4\u4EF6");
      if (item.packageName && item.dedicated) return action("releasePage", "\u89E3\u9664\u7BA1\u7406\u300C" + item.label + "\u300D");
      if (item.packageName) return action("applyPlugin", "\u68C0\u67E5\u5E76\u51C6\u5907\u5E94\u7528");
      return h(
        React.Fragment,
        null,
        item.html && !api.showing(id) && action("open", "\u6253\u5F00\u7EC4\u4EF6"),
        item.html && !item.imported && !item.installing && !api.standaloneVisible(item.key) && action("install", "\u5B89\u88C5\u4E3A\u72EC\u7ACB\u63D2\u4EF6"),
        item.html && action("download", "\u5BFC\u51FA\u63D2\u4EF6\u5305", "M8 1v9m-4-4 4 4 4-4M2 10v4h12v-4"),
        action("refresh", "\u5237\u65B0\u7EC4\u4EF6", icons.refresh),
        item.canRollback && action("rollback", item.past ? "\u8FD4\u56DE\u5F53\u524D\u7248\u672C" : "\u9884\u89C8\u4E0A\u4E00\u7248", icons.rollback)
      );
    }
    return ctx.slots.inject("conversation.session.header.views.actions", () => ctx.slots.register({
      name: "conversation.session.header.views.actions",
      id: "component-session",
      order: 10
    }, Rows));
  }
  function registerView(ctx, React, api, id = "ensoul-component") {
    return ctx.slots.inject("conversation.view", () => ctx.slots.register({
      name: "conversation.view",
      id,
      order: 5,
      label: "\u7EC4\u4EF6"
    }, function ComponentView({ sessionId }) {
      React.useLayoutEffect(() => {
        api.shown(sessionId);
      }, [sessionId]);
      return React.createElement("span", { className: "ecs-marker", hidden: true });
    }));
  }
  function registerSurface(ctx, React, api, { Modal, Button, Menu }) {
    const h = React.createElement;
    const subscribe = (listener) => api.subscribe(listener);
    const useItem = (id) => React.useSyncExternalStore(subscribe, () => api.snapshot(id));
    const style = document.createElement("style");
    style.textContent = css3;
    document.head.append(style);
    function ProjectMenu({ item }) {
      const anchorRef = React.useRef(null);
      const [open, setOpen] = React.useState(false);
      const removals = removalItems(api, h);
      return h(
        React.Fragment,
        null,
        h("button", {
          type: "button",
          style: { flex: "none" },
          ref: anchorRef,
          "aria-label": "\u7EC4\u4EF6\u64CD\u4F5C",
          "aria-haspopup": "menu",
          "aria-expanded": open,
          onClick: () => setOpen(!open)
        }, "\u2026"),
        h(Menu, {
          anchor: null,
          anchorRef,
          open,
          portal: true,
          side: "bottom",
          onClose: () => setOpen(false),
          items: [{ id: "develop", label: "\u5F00\u53D1\u7EC4\u4EF6" }, ...removals],
          onSelect: (id) => {
            setOpen(false);
            if (id === "develop") api.develop(item.sessionId);
            else api.removeUse(item.sessionId, removals.find((row) => row.id === id)?.key);
          }
        })
      );
    }
    function Toolbar({ item }) {
      const { sessionId, side } = item;
      const fullChat = item.layout === "full";
      function button2(label, path, onClick, caption) {
        return h("button", {
          className: "ecs-chat-action",
          type: "button",
          title: label,
          "aria-label": label,
          onClick
        }, h(
          "svg",
          {
            viewBox: "0 0 20 20",
            width: 16,
            height: 16,
            strokeWidth: 1.5,
            stroke: "currentColor",
            fill: "none",
            strokeLinecap: "round",
            strokeLinejoin: "round",
            "aria-hidden": true
          },
          h("path", { d: path })
        ), caption);
      }
      return h(
        "div",
        { className: "ecs-chat-tools", role: "group", "aria-label": "\u5BF9\u8BDD\u5E03\u5C40" },
        button2(
          fullChat ? "\u8FD8\u539F\u4FA7\u8FB9\u5BF9\u8BDD" : "\u94FA\u6EE1\u5BF9\u8BDD",
          fullChat ? "M3 7h4V3m6 0v4h4M3 13h4v4m6 0v-4h4" : "M3 7V3h4m6 0h4v4M3 13v4h4m6 0h4v-4",
          () => api.expand(sessionId),
          fullChat ? "\u8FD8\u539F\u4FA7\u8FB9\u5BF9\u8BDD" : "\u94FA\u6EE1"
        ),
        !fullChat && button2(
          side === "right" ? "\u5C06\u5BF9\u8BDD\u79FB\u5230\u5DE6\u4FA7" : "\u5C06\u5BF9\u8BDD\u79FB\u5230\u53F3\u4FA7",
          "M3 7h14l-3-3M17 13H3l3 3",
          () => api.flip(sessionId)
        ),
        button2(
          "\u6536\u8D77\u4FA7\u8FB9\u5BF9\u8BDD",
          side === "right" ? "M12 4l6 6-6 6M6 4v12" : "M8 4l-6 6 6 6M14 4v12",
          () => api.closeChat(sessionId)
        )
      );
    }
    function Handle({ item }) {
      const left = item.side !== "right";
      const drag = React.useRef(null);
      const handle = React.useRef(null);
      function snap(width, total) {
        return width <= edge ? 0 : width >= total - edge ? total : Math.round(width);
      }
      function commit(width, total) {
        const next = snap(width, total);
        if (next === 0) api.closeChat(item.sessionId);
        else if (next === total) api.expand(item.sessionId);
        else api.resize(item.sessionId, next);
      }
      function clear() {
        const state = drag.current;
        if (!state) return;
        drag.current = null;
        state.host.style.removeProperty("--ecs-drag-width");
        delete state.el.dataset.active;
      }
      function move(e, finish) {
        const state = drag.current;
        if (!state || state.pointer !== e.pointerId) return;
        const { host, rect, start: start2, width } = state;
        const next = width + (left ? 1 : -1) * (e.clientX - start2);
        if (!finish) {
          host.style.setProperty("--ecs-drag-width", snap(next, rect.width) + "px");
        } else {
          clear();
          if (Math.abs(e.clientX - start2) > 1) commit(next, rect.width);
        }
      }
      React.useLayoutEffect(() => {
        const el = handle.current;
        const host = el.closest(".ecs-host");
        const pane = host.querySelector(".ecs-conversation");
        const observer = new ResizeObserver(() => {
          el.setAttribute("aria-valuemax", String(host.clientWidth));
          el.setAttribute("aria-valuenow", String(pane.clientWidth));
          el.setAttribute("aria-valuetext", pane.clientWidth + " px");
        });
        observer.observe(pane);
        observer.observe(host);
        return () => {
          observer.disconnect();
          clear();
        };
      }, [left]);
      return h("div", {
        ref: handle,
        className: "ecs-separator",
        role: "separator",
        tabIndex: 0,
        "aria-label": "\u8C03\u6574\u5BF9\u8BDD\u5BBD\u5EA6",
        "aria-orientation": "vertical",
        "aria-valuemin": 0,
        title: "\u62D6\u5230\u4E24\u7AEF\u94FA\u6EE1\u6216\u6536\u8D77\u5BF9\u8BDD\uFF0C\u53CC\u51FB\u6062\u590D\u9ED8\u8BA4\u5BBD\u5EA6",
        onPointerDown(e) {
          if (e.button !== 0 || drag.current) return;
          const el = e.currentTarget;
          const host = el.closest(".ecs-host");
          drag.current = {
            el,
            host,
            rect: host.getBoundingClientRect(),
            pointer: e.pointerId,
            start: e.clientX,
            width: host.querySelector(".ecs-conversation").getBoundingClientRect().width
          };
          el.setPointerCapture(e.pointerId);
          el.dataset.active = "";
          e.preventDefault();
        },
        onLostPointerCapture: clear,
        onPointerCancel: clear,
        onPointerMove: (e) => move(e, false),
        onPointerUp: (e) => move(e, true),
        onDoubleClick: () => api.resize(item.sessionId, 420),
        onKeyDown(e) {
          if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) return;
          e.preventDefault();
          const host = e.currentTarget.closest(".ecs-host");
          const width = host.querySelector(".ecs-conversation").clientWidth;
          const delta = (e.key === "ArrowRight" ? 20 : -20) * (left ? 1 : -1);
          commit(e.key === "Home" ? 0 : e.key === "End" ? host.clientWidth : width + delta, host.clientWidth);
        }
      });
    }
    const Frame = createFrame(React, ctx, previewDocument(""), apiOrigins);
    const PairedFrame = createFrame(React, ctx, previewDocument("", true), apiOrigins);
    function Preview({ item }) {
      return h(
        "section",
        { className: "ecs-component", "aria-label": "\u7EC4\u4EF6" },
        item.past && h(
          "button",
          { type: "button", className: "ecs-past", onClick: () => api.rollback(item.sessionId) },
          "\u6B63\u5728\u9884\u89C8\u4E0A\u4E00\u7248 \xB7 \u8FD4\u56DE\u5F53\u524D\u7248\u672C"
        ),
        item.error && h("div", { role: "alert" }, item.error),
        h(Frame, {
          title: item.label || "\u7EC4\u4EF6\u9884\u89C8",
          panelKey: item.key,
          sessionId: item.sessionId,
          html: item.html,
          route: "/component-sessions",
          serve: serveFrame,
          readOnly: item.past,
          project: item.project
        }),
        item.layout === "side" && h(Handle, { item })
      );
    }
    const slot = "component-sessions.active-page";
    function PluginPage({ entry, renderSlot, componentScope, dshComponent }) {
      const root = React.useRef(null);
      const gallery = entry.module === "dsh-image-gen" && entry.options.id === "gallery";
      React.useLayoutEffect(() => {
        if (!gallery) return;
        const key = "dsh-ig-only-current-workspace";
        let initial, changed = false;
        try {
          initial = localStorage.getItem(key);
        } catch {
        }
        const project = componentScope.mode === "workspace";
        let previous;
        const apply = () => {
          const box = root.current?.querySelector("input.dsh-ig-workspace-checkbox");
          if (!box || previous === box) return;
          previous = box;
          if (box.checked !== project) {
            box.click();
            changed = true;
          }
          if (project) box.disabled = true;
        };
        const observer = new MutationObserver(apply);
        observer.observe(root.current, { childList: true, subtree: true });
        apply();
        return () => {
          observer.disconnect();
          if (!changed || initial === void 0) return;
          try {
            if (localStorage.getItem(key) !== String(project)) return;
            if (initial === null) localStorage.removeItem(key);
            else localStorage.setItem(key, initial);
          } catch {
          }
        };
      }, [gallery, componentScope]);
      React.useLayoutEffect(() => ctx.slots.register({
        name: slot,
        id: entry.options.id,
        store: entry.store,
        inject: entry.inject,
        locale: entry.locale
      }, function ScopedView(props) {
        return h(entry.component, {
          ...props,
          componentScope,
          dshComponent,
          ...gallery && !props.useWorkspaces ? { useWorkspaces: (selector) => selector(ctx.workspaces.list.getSnapshot()) } : {}
        });
      }), [entry, componentScope, dshComponent]);
      return h("div", { className: "ecs-plugin-page", ref: root }, renderSlot(slot, {}, { only: entry.options.id }));
    }
    function Fusion({ group, item, renderSlot, scope }) {
      const bridge = React.useMemo(() => fusionBridge(group.members, group.plan), [group.members, group.plan]);
      const active = React.useRef(group.active);
      active.current = group.active;
      React.useEffect(() => {
        const controller = new AbortController();
        const activation = { key: group.owner, members: group.members.map((m) => m.key), project: !!item.project };
        const stop = serveSession(ctx, item.sessionId, activation, controller, (input) => bridge.execute(input, active.current));
        return () => {
          stop();
          bridge.dispose();
        };
      }, [bridge, item.sessionId]);
      return group.members.map((m) => {
        const hidden = m.key !== group.active;
        const own = m.key === group.owner;
        return h(
          "section",
          {
            className: "ecs-component",
            key: m.key,
            "aria-label": m.label,
            "data-inactive": hidden ? "" : void 0,
            "aria-hidden": hidden || void 0,
            inert: hidden || void 0
          },
          m.entry ? h(PluginPage, { entry: m.entry, renderSlot, componentScope: scope, dshComponent: bridge.api(m.key) }) : h(PairedFrame, {
            key: own ? item.version : m.key,
            title: m.label,
            panelKey: m.key,
            owner: group.owner,
            sessionId: item.sessionId,
            html: own ? item.html : m.html,
            route: "/component-sessions",
            serve: bridge.serve(m.key),
            project: !!item.project
          }),
          !hidden && item.layout === "side" && h(Handle, { item })
        );
      });
    }
    function Surface({ children, hero, renderSlot }) {
      const host = React.useRef(null);
      const [main, setMain] = React.useState(false);
      React.useLayoutEffect(() => {
        setMain(host.current.closest("[data-conversation-variant]")?.dataset.conversationVariant === "main");
      }, []);
      const sessionId = React.useSyncExternalStore(subscribe, api.current);
      const selecting = React.useSyncExternalStore(subscribe, api.selecting);
      const saved = useItem(sessionId);
      const entry = React.useSyncExternalStore(subscribe, api.page);
      const first = React.useSyncExternalStore(subscribe, api.first);
      const item = first || saved;
      const currentGroup = React.useSyncExternalStore(subscribe, api.group);
      const group = !first && currentGroup?.sessionId === sessionId && currentGroup?.owner === item?.key ? currentGroup : null;
      React.useLayoutEffect(() => main && group && !hero ? markLinkedTabs(group.tabs) : void 0, [main, group?.tabs, hero]);
      const scope = React.useMemo(() => item?.project ? { mode: "workspace", id: item.scope, label: item.workspaceLabel } : { mode: "library" }, [item?.project, item?.scope, item?.workspaceLabel]);
      const ready = main && item && (entry || item.html) && !item.archived && !item.closed;
      const initial = ready && first && entry;
      const blank = ready && hero && (initial || item.project || item.dedicated);
      const side = ready && item.layout === "side" ? item.side || "left" : void 0;
      return h(
        React.Fragment,
        null,
        blank && h(
          "div",
          { className: "ecs-page-tabs", role: "tablist" },
          h("button", { type: "button", role: "tab", "aria-selected": !!item.chat, onClick: () => api.openChat(sessionId) }, "\u5BF9\u8BDD"),
          item.project || group ? api.uses().map((tab) => h("button", {
            key: tab.key,
            type: "button",
            role: "tab",
            "data-ecs-linked": tab.linked,
            "data-ecs-child": tab.child,
            title: tab.linked || tab.child,
            "data-ecs-child-key": tab.child ? tab.key : void 0,
            "aria-selected": !item.chat && tab.key === (group?.active || item.key),
            onClick: () => tab.key === (group?.active || item.key) ? api.closeChat(sessionId) : api.use(sessionId, tab.key, false)
          }, tab.label)) : h("button", { type: "button", role: "tab", "aria-selected": !item.chat, onClick: () => api.closeChat(sessionId) }, item.label),
          item.project && h(ProjectMenu, { item })
        ),
        h(
          "div",
          {
            className: "ecs-host",
            ref: host,
            "data-side": side,
            "data-ready": ready ? "" : void 0,
            "data-page": main && entry ? "" : void 0,
            "data-first": initial ? "" : void 0,
            "data-draft": blank ? item.chat ? "chat" : "page" : void 0,
            "data-project": ready && (item.project || item.dedicated) ? "" : void 0,
            style: { "--ecs-width": (item?.width || 420) + "px" }
          },
          h(
            "div",
            { className: "ecs-conversation" },
            ready && item.layout && h(Toolbar, { item }),
            children,
            initial && h(api.form())
          ),
          ready && (group ? h(Fusion, { group, item, renderSlot, scope, key: sessionId + ":" + item.key }) : entry ? h(
            "section",
            { className: "ecs-component", "aria-label": "\u7EC4\u4EF6", key: sessionId + ":" + item.key },
            h(PluginPage, { entry, renderSlot, componentScope: scope }),
            item.layout === "side" && h(Handle, { item })
          ) : h(Preview, { key: sessionId + ":" + item.key + ":" + item.version + ":" + Boolean(item.past), item })),
          main && selecting && selecting === sessionId && h(Modal, {
            open: true,
            title: "\u5C06\u8FD9\u4E2A\u4F1A\u8BDD\u79FB\u5165\u7EC4\u4EF6\u5217\u8868\uFF1F",
            closeLabel: "\u53D6\u6D88",
            onClose: () => api.choose(null),
            description: "\u79FB\u5165\u540E\uFF0C\u540E\u7EED\u4FEE\u6539\u4F1A\u5199\u5165\u72EC\u7ACB\u76EE\u5F55\u3002\u7559\u5728\u539F\u5DE5\u4F5C\u533A\uFF0C\u7EC4\u4EF6\u6587\u4EF6\u4F1A\u4FDD\u5B58\u5728\u5F53\u524D\u9879\u76EE\u3002\u4E24\u79CD\u65B9\u5F0F\u90FD\u4F1A\u4FDD\u7559\u5BF9\u8BDD\u5386\u53F2\u548C\u539F\u9879\u76EE\u6587\u4EF6\u3002",
            footer: h(
              React.Fragment,
              null,
              h(Button, { "data-modal-autofocus": "", onClick: () => api.choose(null) }, "\u53D6\u6D88"),
              h(Button, { variant: "outline", onClick: () => api.choose("local") }, "\u7559\u5728\u539F\u5DE5\u4F5C\u533A"),
              h(Button, { variant: "primary", onClick: () => api.choose("move") }, "\u79FB\u5165\u7EC4\u4EF6\u5217\u8868")
            )
          })
        )
      );
    }
    const disposePage = registerView(ctx, React, api, PAGE_VIEW);
    const disposeSurface = ctx.slots.inject("conversation.hero.frame", () => ctx.slots.register({
      name: "conversation.hero.frame",
      id: "component-surface",
      children: { [slot]: { kind: "list", scope: "session" } }
    }, Surface));
    return () => {
      disposeSurface();
      disposePage();
      style.remove();
    };
  }

  // src/settings.js
  function registerSettings(ctx, React, Button, api) {
    const h = React.createElement;
    function Settings() {
      const entries = React.useSyncExternalStore(api.subscribe, api.getRows);
      const [pending, setPending] = React.useState("");
      return h(
        "section",
        { "aria-label": "DSH \u7EC4\u4EF6\u6269\u5C55", style: { paddingBlock: 14 } },
        h("h3", { style: { fontSize: 16, fontWeight: 600, margin: 0 } }, "DSH \u7EC4\u4EF6\u6269\u5C55"),
        h(
          "p",
          { style: { fontSize: 13, lineHeight: 1.6, margin: "6px 0 14px", color: "var(--dsw-alias-label-secondary)" } },
          "\u52A0\u5165\u540E\uFF0C\u5165\u53E3\u4F1A\u79FB\u5230\u5DE6\u4FA7\u300C\u7EC4\u4EF6\u300D\u3002\u62D6\u5230\u4F1A\u8BDD\u91CC\u5373\u53EF\u4F7F\u7528\uFF0C\u89E3\u9664\u7BA1\u7406\u540E\u6062\u590D\u539F\u5165\u53E3\u3002"
        ),
        !entries.length && h("p", null, "\u6682\u65E0\u53EF\u63A5\u5165\u7684\u9876\u90E8\u63D2\u4EF6\u3002"),
        entries.map((row) => {
          const { color, path } = iconFor(row);
          const label = row.managed ? "\u89E3\u9664\u7BA1\u7406" : "\u52A0\u5165\u7EC4\u4EF6\u5217\u8868";
          return h(
            "div",
            { key: row.key, style: {
              display: "flex",
              alignItems: "center",
              gap: 11,
              paddingBlock: 12,
              borderTop: "1px solid var(--dsw-alias-border-l3, #8883)"
            } },
            h(
              "svg",
              {
                viewBox: "0 0 24 24",
                width: 24,
                height: 24,
                fill: "none",
                stroke: "white",
                strokeWidth: 1.8,
                strokeLinecap: "round",
                strokeLinejoin: "round",
                "aria-hidden": true,
                style: { padding: 3, borderRadius: 7, background: color, flex: "none" }
              },
              h("path", { d: path })
            ),
            h(
              "div",
              { style: { flex: 1, minWidth: 0, overflowWrap: "anywhere" } },
              h("div", { style: { fontSize: 14, fontWeight: 500 } }, row.label),
              h("div", { style: { fontSize: 12, marginTop: 3, color: "var(--dsw-alias-label-tertiary)" } }, row.module)
            ),
            h(Button, {
              size: "sm",
              variant: row.managed ? "ghost" : "outline",
              "aria-label": label + " \xB7 " + row.label,
              disabled: !!pending,
              async onClick() {
                setPending(row.key);
                try {
                  await api.associate(row.key, !row.managed);
                } finally {
                  setPending("");
                }
              }
            }, label)
          );
        })
      );
    }
    return ctx.slots.inject("plugins.bundle.config", () => ctx.slots.register({
      name: "plugins.bundle.config",
      key: "dsh-component-sessions"
    }, Settings));
  }

  // src/tool-views.js
  var galleryTools = ["generate_image", "generate_images", "edit_image", "decompose_image_layers"];
  function viewForTool(views, name) {
    const matches = views.filter((v) => v.module === "dsh-image-gen" && v.id === "gallery" && galleryTools.includes(name) || v.tools?.includes(name));
    return matches.length === 1 ? matches[0] : void 0;
  }

  // src/fusion-plan.js
  function fusionPlan(links, owner, grants = [], usable = () => true) {
    const direct = /* @__PURE__ */ new Set([owner, ...grants]);
    const children = /* @__PURE__ */ new Map();
    for (const [a, b] of links) {
      if (!children.has(a)) children.set(a, /* @__PURE__ */ new Set());
      children.get(a).add(b);
    }
    const mounted = new Set(direct), tabs = new Set(direct), related = [];
    for (const parent2 of mounted) {
      for (const child of children.get(parent2) || []) {
        if (direct.has(parent2) && direct.has(child)) continue;
        if (!mounted.has(child) && !usable(child)) continue;
        mounted.add(child);
        if (direct.has(parent2)) tabs.add(child);
        related.push([parent2, child]);
      }
    }
    return { keys: [...mounted], tabs: [...tabs], direct: [...direct], links: related };
  }
  function checkFusion(links, owner, guest) {
    if (fusionPlan(links, guest).keys.includes(owner)) throw Error("\u8FD9\u4E24\u4E2A\u7EC4\u4EF6\u4F1A\u5F62\u6210\u5FAA\u73AF\u4F9D\u8D56\uFF0C\u65E0\u6CD5\u878D\u5408\u3002");
  }

  // src/client.js
  var ID = "dsh-component-sessions";
  var COMPONENT_ACTIVITY = ID + ".active";
  function start(ctx, React, primitives) {
    const { MenuItemButton, Button } = primitives;
    const sessionStatus = ctx.uiSession.sessionStatus;
    const conversation = ctx.get("uiConversation");
    const releaseActivity = conversation?.views?.register?.({
      target: COMPONENT_ACTIVITY,
      create: () => ({ empty: false, replace: () => true, apply: () => true }),
      isActive: (visible) => visible === true
    });
    function activatePanel(id) {
      if (!releaseActivity || !ctx.sessions.list.getSnapshot().byId[id]?.blank) return false;
      const binding = ctx.sessions.binding(id);
      if (!binding) return false;
      conversation.binding(binding).activate(COMPONENT_ACTIVITY);
      return true;
    }
    const library = readLibrary(localStorage);
    const visibility = sidebarVisibility(library, save, async (key, hidden) => {
      try {
        await request("setHidden", { key, hidden });
      } catch {
        throw Error("\u663E\u793A\u8BBE\u7F6E\u5DF2\u4FDD\u5B58\u5728\u672C\u673A\uFF0C\u7A0D\u540E\u4F1A\u518D\u5C1D\u8BD5\u540C\u6B65\u3002");
      }
    });
    const subscribers = /* @__PURE__ */ new Set();
    const panels = /* @__PURE__ */ new Map();
    const drafts = /* @__PURE__ */ new Map();
    let selecting, deletion = null, views = [], rows = [], rules = {}, catalogReady = false;
    const publishing = /* @__PURE__ */ new Map();
    const settingsListeners = /* @__PURE__ */ new Set();
    const managed = (item) => isManaged(item, rules);
    const findView = (key) => views.find((v) => v.key === key);
    let grants, project = null, hiddenRows = [], hiddenSpaces = /* @__PURE__ */ new Set(), useVersion = 0;
    let links = [], group = null, groupVersion = 0, groupSignature = "";
    const selection = /* @__PURE__ */ new Map();
    const observing = /* @__PURE__ */ new Set();
    const pickerListeners = /* @__PURE__ */ new Set();
    const stopPickers = filterPickers(ctx, React, (fn) => {
      pickerListeners.add(fn);
      return () => pickerListeners.delete(fn);
    }, () => hiddenSpaces);
    const editorKey = Symbol.for("dsh.panel.editor.v1");
    const status = document.createElement("div");
    status.setAttribute("role", "status");
    status.style.cssText = "position:fixed;bottom:24px;left:50%;transform:translateX(-50%);font:14px system-ui;padding:10px 16px;border-radius:10px;background:#21232b;color:#fff;box-shadow:0 4px 22px #0003;z-index:100000;max-width:70vw;overflow-wrap:anywhere;pointer-events:none";
    let toastTimer, current, pending, watcher, releaseView, creating = false, disposed = false;
    let sequence = 0, navigation = 0;
    const byId = (id) => library.items.find((i) => i.sessionId === id);
    const byKey = (key) => library.items.find((i) => i.key === key);
    const opened = (id) => {
      const item = byId(id);
      return item && !item.closed && !item.archived && (!item.packageName || managed(item)) ? item : void 0;
    };
    let hostHome;
    const getRoot = () => componentRoot(library.root, hostHome || ctx.connection.home);
    const trail = [];
    const stopNewSession = routeNewSession(ctx.uiWorkspace, () => defaultProject(
      ctx.workspaces.list.getSnapshot().items,
      ctx.sessions.list.getSnapshot().byId,
      mainSession(ctx),
      hiddenSpaces,
      trail
    ));
    function announce(text) {
      if (disposed) return;
      clearTimeout(toastTimer);
      status.textContent = text;
      document.body.append(status);
      toastTimer = setTimeout(() => status.remove(), 4600);
    }
    function attempt(fn) {
      return (...args) => Promise.resolve().then(() => fn(...args)).catch((e) => announce(e.message || String(e)));
    }
    function publish(id, patch) {
      const item = byId(id);
      if (!item || disposed) return;
      panels.set(id, { ...panels.get(id), ...item, ...patch });
      for (const f of subscribers) f();
      if (id === current) window.dispatchEvent(new Event("dsh-panel-editor-change"));
    }
    function redraw() {
      const available = catalogReady ? views.filter((v) => managed(v) && !byKey(v.key)).map((v) => ({ ...v, closed: true, archived: rules[v.key] === "archived" })) : [];
      const items = library.items.filter(managed).map((i) => i.icon ? i : { ...i, icon: findView(i.key)?.icon });
      sidebar.update([...items, ...available], current, new Set(library.hidden));
    }
    function syncDirectory() {
      if (disposed) return;
      const items = library.items.filter(managed);
      const spaces = ctx.workspaces.list.getSnapshot().items;
      hiddenRows = workspaceRows(items, spaces, ctx.sessions.list.getSnapshot().byId);
      sidebar.setWorkspaceRows(hiddenRows);
      const ids = editorSpaces(items, spaces);
      if (hiddenSpaces.size !== ids.length || ids.some((id) => !hiddenSpaces.has(id))) {
        hiddenSpaces = new Set(ids);
        for (const f of pickerListeners) f();
      }
    }
    async function request(method, data = {}, timeout = 12e3) {
      const result = await ctx.connection.rpc.call("/component-sessions", method, data, AbortSignal.timeout(timeout));
      if (!result.ok) throw Error(result.error.message);
      return result.value;
    }
    const draftPage = () => pending?.origin === current && pending?.panel ? pending : null;
    function pageEntry(item) {
      if (item?.slot !== "conversation.view") return null;
      return ctx.slots.entriesOfSlot?.("conversation.view").find((entry) => entry.module === item.module && entry.options.id === item.id && !entry.children) || null;
    }
    function activePage() {
      const draft = draftPage();
      if (draft) return pageEntry(draft.item);
      if (project && project.sessionId === current && !project.html) return pageEntry(project);
      const item = opened(current);
      return item?.packageName && managed(item) ? pageEntry(item) : null;
    }
    function notify() {
      for (const f of subscribers) f();
    }
    const header = connectHeader(
      ctx,
      React,
      () => rows,
      () => pending && pending.origin === current ? pending.item.key : project?.key || opened(current)?.key,
      () => group ? { options: { id: group.tabs.find((m) => m.key === group.active).id } } : activePage(),
      permitted,
      () => group?.tabs.map((m) => m.id)
    );
    function canUse(key) {
      const view = findView(key);
      return projectView(view, byKey(key), rules) && (view.generated || !!pageEntry(view));
    }
    function grantsHere() {
      return new Set((grants || []).filter(([id, key]) => id === current && !byId(id) && canUse(key)).map(([, key]) => key));
    }
    const labelFor = (key) => byKey(key)?.label || findView(key)?.label;
    function fusionHint(key) {
      const names = links.filter(([owner]) => owner === key).map(([, guest]) => labelFor(guest)).filter(Boolean);
      return names.length ? "\u5DF2\u878D\u5408\u300C" + names.join("\u300D\u3001\u300C") + "\u300D" : void 0;
    }
    const grantUse = (sessionId, key) => request("grant", { sessionId, key, enabled: true, label: labelFor(key) });
    function permitted() {
      const allowed = grantsHere();
      if (group && group.sessionId === current) for (const m of group.tabs) allowed.add(m.key);
      return allowed;
    }
    function connections(owner) {
      return links.filter(([target]) => target === owner).map(([, key]) => ({
        owner,
        key,
        label: labelFor(key) || "\u5DF2\u505C\u7528\u7684\u7EC4\u4EF6"
      }));
    }
    function loadAccess(snapshot) {
      links = Array.isArray(snapshot.links) ? snapshot.links : [];
      grants = Array.isArray(snapshot.links) && Array.isArray(snapshot.grants) ? snapshot.grants : void 0;
    }
    async function requireAccess() {
      if (grants) return;
      loadAccess(await request("snapshot"));
      if (!grants) throw Error("\u7EC4\u4EF6\u6269\u5C55\u540E\u53F0\u4ECD\u662F\u65E7\u7248\u3002\u8BF7\u5B8C\u5168\u9000\u51FA\u5E76\u91CD\u65B0\u6253\u5F00 DSH\uFF0C\u518D\u62D6\u5165\u7EC4\u4EF6\u3002");
    }
    async function fuse(owner, key, enabled) {
      if (enabled && (!canUse(owner) || !canUse(key) || owner === key)) return;
      await requireAccess();
      if (disposed) return;
      if (enabled) checkFusion(links, owner, key);
      const label = byKey(key)?.label || findView(key)?.label;
      links = await request("fusion", { owner, key, enabled, label });
      if (disposed) return;
      syncGroup();
      header.sync();
      notify();
      if (enabled) await openComponent(owner);
    }
    function syncGroup() {
      const base = !pending && (project || opened(current) && panels.get(current));
      const direct = base?.project ? grantsHere() : void 0;
      const plan = base && !base.past && canUse(base.key) && (base.html || !base.file) && (!direct || direct.has(base.key)) ? fusionPlan(links, base.key, direct, canUse) : null;
      const signature = plan?.keys.length > 1 ? JSON.stringify([current, !!base.project, plan, plan.direct.map(fusionHint)]) : "";
      if (signature === groupSignature) return;
      groupSignature = signature;
      const tick = ++groupVersion;
      const previous = group?.sessionId === current && group.owner === base?.key && group.active;
      group = null;
      if (!signature) return;
      const id = current;
      const active = plan.tabs.includes(previous) ? previous : base.key;
      const load = async (key) => {
        const view = findView(key);
        const parents = plan.links.filter(([owner, guest]) => guest === key && plan.direct.includes(owner)).map(([owner]) => labelFor(owner));
        const member = {
          key,
          id: view.id,
          label: labelFor(key),
          tabLabel: view.label,
          linked: plan.direct.includes(key) ? fusionHint(key) : void 0,
          child: parents.length ? "\u6765\u81EA\u300C" + parents.join("\u300D\u3001\u300C") + "\u300D \xB7 Ctrl + \u5355\u51FB\u6253\u5F00\u72EC\u7ACB\u4F1A\u8BDD" : void 0,
          entry: view.generated ? null : pageEntry(view)
        };
        if (view.generated && key !== base.key) {
          const r = await ctx.connection.rpc.call("/" + panelName(key), "read", {}, AbortSignal.timeout(6500));
          if (!r.ok || !r.value?.html) throw Error("\u65E0\u6CD5\u8BFB\u53D6\u300C" + member.label + "\u300D\u3002");
          member.html = r.value.html;
        }
        return member;
      };
      Promise.all(plan.keys.map(load)).then((members) => {
        if (disposed || tick !== groupVersion || mainSession(ctx) !== id) return;
        const tabs = members.filter((member) => plan.tabs.includes(member.key));
        group = { sessionId: id, owner: base.key, active, members, tabs, plan };
        header.sync();
        notify();
        if (mainRoot(id)?.querySelector(".ecs-marker")) header.select(id, tabs.find((m) => m.key === active).id);
      }).catch((error) => {
        if (tick !== groupVersion) return;
        groupSignature = "";
        announce(error.message);
      });
    }
    function switchMember(id, key) {
      const member = group?.tabs.find((m) => m.key === key);
      if (!member || current !== id || group.sessionId !== id) return;
      ++navigation;
      group = { ...group, active: key };
      if (project && grantsHere().has(key)) selection.set(id, key);
      header.sync();
      updateLayout(id, { chat: false, layout: "side" });
      header.select(id, member.id);
    }
    function forget(key) {
      visibility.forget(key);
      links = links.filter((pair) => !pair.includes(key));
      if (pending?.item.key === key) clearDraft();
      const item = byKey(key);
      if (item && !managed(item) && item.sessionId === current) {
        publish(current, { layout: void 0, chat: false });
        header.select(current, "chat");
      }
      grants = grants?.filter(([, k]) => k !== key);
      for (const [id, k] of selection) if (k === key) selection.delete(id);
      if (project?.key === key) dismissUse();
      syncGroup();
    }
    function dismissUse() {
      ++useVersion;
      project = null;
      syncGroup();
      header.sync();
      notify();
      if (current) header.select(current, "chat");
    }
    async function displayUse(id, key, chat2 = true, select = true) {
      if (disposed || current !== id || !grantsHere().has(key) || pending?.sending) return;
      clearDraft();
      const tick = ++useVersion;
      const view = findView(key);
      let html;
      if (view.generated) {
        const result = await ctx.connection.rpc.call("/" + panelName(key), "read", {}, AbortSignal.timeout(6e3));
        if (!result.ok || !result.value?.html) throw Error("\u4E0D\u80FD\u6253\u5F00\u7EC4\u4EF6\uFF0C\u8BF7\u68C0\u67E5\u63D2\u4EF6\u662F\u5426\u5DF2\u542F\u7528\u3002");
        html = result.value.html;
      }
      const scope = await request("scope", { sessionId: id, key, project: true });
      if (disposed || tick !== useVersion || current !== id || !grantsHere().has(key)) return;
      selection.set(id, key);
      const space = ctx.workspaces.list.getSnapshot().items.find((w) => w.sessionIds.includes(id));
      const previous = project?.sessionId === id ? project : null;
      project = {
        ...view,
        label: labelFor(key),
        sessionId: id,
        project: true,
        layout: previous?.layout || "side",
        chat: chat2,
        html,
        side: previous?.side,
        width: previous?.width,
        scope,
        workspaceLabel: space?.title || space?.path?.split(/[\\/]/).pop()
      };
      syncGroup();
      header.sync();
      activatePanel(id);
      notify();
      window.dispatchEvent(new Event("dsh-panel-editor-change"));
      if (!select) return;
      requestAnimationFrame(() => {
        if (tick !== useVersion || disposed || mainSession(ctx) !== id) return;
        header.select(id, chat2 ? "chat" : view.id);
      });
    }
    function resolveDrop(row) {
      const target = dropTarget(row, ctx.workspaces.list.getSnapshot(), ctx.sessions.list.getSnapshot().byId, hiddenRows);
      if (target?.workspaceId && hiddenSpaces.has(target.workspaceId)) return null;
      return target?.sessionId && byId(target.sessionId) ? null : target;
    }
    let dropping = false;
    async function dropComponent(key, target) {
      if (dropping || pending?.sending || !canUse(key)) return;
      dropping = true;
      try {
        if (target.owner) return await fuse(target.owner, key, true);
        await requireAccess();
        if (disposed || !canUse(key)) return;
        const id = await sessionForDrop(ctx.sessions, target, grants);
        if (disposed || !id || byId(id) || !canUse(key)) return;
        await ctx.sessions.using(id, SESSION_USE, async () => {
          grants = await grantUse(id, key);
          if (disposed) return;
          clearDraft();
          ctx.uiWorkspace.openSession(id);
          for (let i = 0; i < 90 && !disposed && (mainSession(ctx) !== id || !mainRoot(id)); i++)
            await new Promise((resolve) => requestAnimationFrame(resolve));
          if (disposed || mainSession(ctx) !== id) return;
          sync();
          await displayUse(id, key);
        });
      } finally {
        dropping = false;
      }
    }
    async function autoGrant(id) {
      if (!catalogReady || !grants || !id || byId(id) || disposed) return;
      const activity = await request("activity", { sessionId: id });
      const ack = [];
      for (const [tool, call] of activity) {
        const view = viewForTool(views, tool);
        if (!view || !canUse(view.key) || disposed || current !== id || byId(id)) continue;
        const marker = JSON.stringify([id, call]);
        if (observing.has(marker)) continue;
        observing.add(marker);
        try {
          if (!grantsHere().has(view.key)) {
            grants = await grantUse(id, view.key);
            if (!disposed && current === id) {
              syncGroup();
              header.sync();
              restoreGrants();
              notify();
            }
          }
          ack.push([tool, call]);
        } finally {
          observing.delete(marker);
        }
      }
      if (ack.length) await request("activity", { sessionId: id, ack });
    }
    const resumeUse = attempt((id, key, select = true) => {
      if (disposed || current !== id) return;
      const tick = useVersion;
      return ctx.sessions.using(id, SESSION_USE, () => {
        if (tick === useVersion && !pending && !project) return displayUse(id, key, true, select);
      });
    });
    function restoreGrants() {
      if (!catalogReady || !current || dropping || pending || project || selection.has(current)) return;
      const blank = ctx.sessions.list.getSnapshot().byId[current]?.blank;
      const keys = [...grantsHere()];
      if (!keys.length || !blank && keys.length < 2) return;
      const key = keys.at(-1);
      selection.set(current, key);
      resumeUse(current, key, !!blank);
    }
    function updateRows() {
      rows = views.map((v) => {
        const entry = byKey(v.key);
        return { ...v, dedicated: entry?.dedicated || v.dedicated, icon: entry?.icon || v.icon, managed: managed(entry || v) };
      });
      if (project && !canUse(project.key)) dismissUse();
      syncGroup();
      header.sync();
      restoreGrants();
      notify();
      for (const f of settingsListeners) f();
    }
    function readViews() {
      if (disposed) return;
      const previous = findView(byId(current)?.key);
      views = discoverViews(ctx.slots.entriesOfSlot?.("conversation.view") ?? ctx.slots.entries("conversation.view"));
      const snapshot = views;
      if (views.length) request("declarations", { modules: views.map((v) => v.module) }).then((definitions) => {
        if (disposed || snapshot !== views) return;
        views = withDeclarations(snapshot, definitions);
        updateRows();
        redraw();
        if (catalogReady && current) attempt(autoGrant)(current);
      }).catch(() => {
      });
      updateRows();
      redraw();
      const item = opened(current);
      if (item?.file && panels.get(current)?.html && previous?.id !== findView(item.key)?.id) {
        syncView();
        if (!previous || mainRoot(current)?.querySelector(".ecs-marker")) showPanel(item, false);
      }
    }
    const settingsApi = {
      getRows: () => rows,
      subscribe(f) {
        settingsListeners.add(f);
        return () => settingsListeners.delete(f);
      },
      associate: attempt(async (key, value) => {
        rules = await request("associate", { key, value });
        if (!value) forget(key);
        const item = byKey(key);
        if (item?.file) {
          publishing.delete(item.sessionId);
          if (value && current === item.sessionId) watcher?.later();
        }
        updateRows();
        redraw();
        syncDirectory();
      })
    };
    const releaseSettings = registerSettings(ctx, React, Button, settingsApi);
    const startup = new AbortController();
    let syncWarning = false;
    async function catalog(method, data) {
      try {
        const result = method === "snapshot" ? await requestSnapshot(ctx.connection.rpc, startup.signal) : await ctx.connection.rpc.call("/component-sessions", method, data, AbortSignal.timeout(5e3));
        if (!result.ok) throw Error(result.error.message);
        return result.value;
      } catch {
        if (!disposed && !syncWarning) {
          syncWarning = true;
          announce(method === "snapshot" ? "\u7EC4\u4EF6\u76EE\u5F55\u672A\u80FD\u540C\u6B65\uFF0C\u6682\u65F6\u663E\u793A\u672C\u673A\u7F13\u5B58\u3002\u540E\u53F0\u5C31\u7EEA\u540E\u8BF7\u5237\u65B0\u9875\u9762\u3002" : "\u7EC4\u4EF6\u76EE\u5F55\u6682\u65F6\u53EA\u4FDD\u5B58\u5728\u672C\u673A\u754C\u9762\u7F13\u5B58\u4E2D\u3002");
        }
      }
    }
    async function restoreCatalog() {
      const snapshot = await catalog("snapshot", {});
      const entries = snapshot?.items;
      if (!Array.isArray(entries) || disposed) return;
      hostHome = snapshot.home;
      rules = snapshot.associations || {};
      loadAccess(snapshot);
      visibility.restore(snapshot).catch((error) => announce(error.message));
      library.items = library.items.filter((item) => {
        if (!snapshot.deleted.some(([key, id]) => item.key === key && item.sessionId === id)) return true;
        panels.delete(item.sessionId);
        return false;
      });
      catalogReady = true;
      for (const item of library.items) if (item.archived) {
        if (!entries.some((row) => row.key === item.key) && !library.hidden.includes(item.key)) {
          visibility.set(item.key, true).catch((error) => announce(error.message));
        }
        setComponentState(item, "open");
        publish(item.sessionId, {});
      }
      for (const saved of entries) {
        const local = byId(saved.sessionId) || byKey(saved.key);
        if (local && (local.updatedAt || 0) >= saved.updatedAt) continue;
        if (local) Object.assign(local, saved);
        else library.items.push(saved);
        publish(saved.sessionId, {});
      }
      const ids = new Map(entries.map((i) => [i.sessionId, i.updatedAt]));
      for (const item of library.items) {
        if (!ids.has(item.sessionId) || ids.get(item.sessionId) < item.updatedAt) void catalog("put", item);
      }
      library.items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      save();
      updateRows();
      sync();
      attempt(autoGrant)(current);
      watcher?.later();
    }
    function save(item) {
      if (disposed) return;
      if (item) {
        item.updatedAt = Date.now();
        item.createdAt ||= item.updatedAt;
        void catalog("put", item);
        if (findView(item.key)) updateRows();
      }
      try {
        localStorage.setItem(STORE, JSON.stringify(library));
      } catch {
        announce("\u65E0\u6CD5\u7F13\u5B58\u7EC4\u4EF6\u7D22\u5F15\u3002\u8BF7\u68C0\u67E5\u6D4F\u89C8\u5668\u5B58\u50A8\u7A7A\u95F4\u3002");
      }
      redraw();
      syncDirectory();
    }
    function attach(item) {
      if (project?.sessionId === item.sessionId) dismissUse();
      if (!byKey(item.key)) library.items.unshift(item);
      setComponentState(item, "open");
      publish(item.sessionId, {});
      save(item);
    }
    function rename(item, label) {
      const old = item.label;
      item.label = label;
      item.autoName = false;
      publish(item.sessionId, {});
      save(item);
      if (!item.cwd || item.originCwd || old === label) return;
      const session = ctx.sessions.list.getSnapshot().byId[item.sessionId];
      if (session?.title === old || !session?.title && session?.displayTitle === old) {
        ctx.sessions.using(item.sessionId, SESSION_USE, (ref) => ref.binding.session.rename(label)).catch(() => {
        });
      }
      const spaces = ctx.workspaces.list.getSnapshot().items;
      const space = spaces.find((w) => w.path === item.cwd && w.sessionIds.includes(item.sessionId));
      if (space?.title === "\u7EC4\u4EF6 \xB7 " + old && space.sessionIds.length === 1) {
        ctx.workspaces.rename(space.workspaceId, "\u7EC4\u4EF6 \xB7 " + label).catch(() => {
        });
      }
    }
    function leavePanel(item) {
      if (current !== item.sessionId) return;
      clearDraft();
      navigation++;
      const sessions = ctx.sessions.list.getSnapshot().byId;
      const back = trail.find((id) => id !== current && sessions[id] && (!byId(id) || opened(id)));
      if (item.cwd && back) ctx.uiWorkspace.openSession(back);
      else {
        const tab = [...document.querySelectorAll("[data-conversation-tabs] [role=tab]")].find((el) => /^(对话|Chat)$/.test(el.textContent.trim()));
        tab?.click();
      }
      sync();
    }
    function setDeletion(value) {
      deletion = value;
      for (const f of subscribers) f();
    }
    function askDelete(key) {
      const item = byKey(key) || findView(key);
      if (!item || deletion) return;
      setDeletion({ ...item, busy: false, error: "" });
    }
    async function confirmDelete() {
      if (!deletion || deletion.busy) return;
      const target = deletion;
      const { key, sessionId: id, updatedAt } = target;
      setDeletion({ ...target, busy: true, error: "" });
      try {
        if (!catalogReady) throw Error("\u7EC4\u4EF6\u76EE\u5F55\u8FD8\u672A\u8FDE\u63A5\uFF0C\u6682\u65F6\u4E0D\u80FD\u5220\u9664\u3002");
        if (pending?.item.key === key && pending.sending || panels.get(id)?.installing || id && sessionStatus.getSnapshot().get(id)?.running) throw Error("\u8BF7\u7B49\u5F53\u524D\u4EFB\u52A1\u7ED3\u675F\u540E\u518D\u5220\u9664\u3002");
        const item = byKey(key);
        if (item?.sessionId !== id || item?.updatedAt !== updatedAt) throw Error("\u7EC4\u4EF6\u5DF2\u66F4\u65B0\uFF0C\u8BF7\u91CD\u65B0\u786E\u8BA4\u3002");
        const erase = () => request("delete", { key, confirmed: true, ...id ? { sessionId: id, updatedAt } : {} }, 12e4);
        rules = item?.file ? await ctx.sessions.using(id, SESSION_USE, erase) : await erase();
        if (disposed) return;
        forget(key);
        if (pending?.item.key === key) clearDraft();
        drafts.delete(key);
        if (item) {
          if (watcher?.id === id) {
            watcher.stop();
            watcher = void 0;
          }
          library.items = library.items.filter((i) => i !== item);
          panels.delete(id);
          publishing.delete(id);
          leavePanel(item);
          void retireWorkspace(ctx, item).catch(() => announce("\u7EC4\u4EF6\u5DF2\u5220\u9664\uFF0C\u539F\u4F1A\u8BDD\u4ECD\u53EF\u5728 DSH \u4E2D\u67E5\u627E\u3002"));
        }
        save();
        updateRows();
        sync();
        setDeletion(null);
        window.dispatchEvent(new Event("dsh-panel-editor-change"));
      } catch (error) {
        if (!disposed) setDeletion({ ...target, busy: false, error: error.message || "\u5220\u9664\u5931\u8D25\uFF0C\u8BF7\u91CD\u8BD5\u3002" });
      }
    }
    const sidebar = mountSidebar({
      sessionStatus,
      canUse,
      resolveDrop,
      onDrop: attempt(dropComponent),
      onNew: attempt(createPanel),
      onOpen: attempt(openComponent),
      connections,
      onDetach: attempt((owner, key) => fuse(owner, key, false)),
      onVisibility: attempt(visibility.set),
      onDelete: askDelete,
      onRename(key, label) {
        const item = byKey(key);
        if (item) rename(item, label);
      }
    });
    const stopViews = ctx.slots.subscribe("conversation.view", readViews);
    readViews();
    const stopDirectory = ctx.workspaces.list.subscribe(syncDirectory);
    syncDirectory();
    const composer = mountComposer(ctx, React, {
      subscribe: (f) => {
        subscribers.add(f);
        return () => subscribers.delete(f);
      },
      getItem: (id) => opened(id) ? panels.get(id) : void 0,
      cancel: clearDraft,
      submit: sendMarket
    });
    function focus(id) {
      if (disposed || mainSession(ctx) !== id) return;
      if (draftPage()) return mainRoot(id)?.querySelector(".ecs-first textarea")?.focus({ preventScroll: true });
      if (mainRoot(id)?.querySelector(".ecs-marker")) return;
      const binding = ctx.sessions.binding(id);
      if (binding) ctx.conversation.input.for(binding.ctx).focus();
    }
    function clearDraft() {
      const draft = pending;
      pending = void 0;
      draft?.dispose?.();
      if (draft && !disposed) {
        syncGroup();
        header.sync();
        notify();
        if (draft.panel && current === draft.origin && !draft.sending) {
          const owner = opened(current);
          if (owner && (activePage() || panels.get(current)?.html)) showPanel(owner, false);
          else header.select(current, "chat");
        }
      }
      if (draft && !draft.sending && current === draft.origin) requestAnimationFrame(() => {
        if (!pending) focus(draft.origin);
      });
    }
    function mainRoot(id) {
      return document.querySelector('[data-conversation-variant="main"][data-conversation-session="' + CSS.escape(id) + '"]');
    }
    function showPanel(item, placeCursor = true) {
      const id = item.sessionId;
      syncGroup();
      if (group && group.active !== item.key && group.owner === item.key) {
        group = { ...group, active: item.key };
        header.sync();
        notify();
      }
      if (item.dedicated) publish(id, { layout: "side", chat: false });
      const tick = ++navigation;
      const preview = item.file && panels.get(id)?.html;
      const activated = (preview || item.dedicated && pageEntry(item)) && activatePanel(id);
      const firstChat = panels.get(id)?.firstChat;
      const needsInput = firstChat || pendingLabel(sessionStatus.getSnapshot().get(id));
      const target = needsInput ? "\u5BF9\u8BDD" : item.file ? preview ? findView(item.key)?.label || "\u7EC4\u4EF6" : "\u5BF9\u8BDD" : item.slot === "conversation.view" ? item.entryLabel || item.label : null;
      function afterMount(left) {
        if (disposed || tick !== navigation || pending) return;
        const root = mainSession(ctx) === id && mainRoot(id);
        if (!root) {
          if (left) requestAnimationFrame(() => afterMount(left - 1));
          return;
        }
        if ((firstChat || activated) && root.dataset.contentPhase === "hero" && left) {
          requestAnimationFrame(() => afterMount(left - 1));
          return;
        }
        const viewId = needsInput ? "chat" : (preview || item.slot === "conversation.view") && findView(item.key)?.id;
        if (target && root.dataset.contentPhase !== "hero" && !header.select(id, viewId)) {
          const tabs = [...document.querySelectorAll("[data-conversation-tabs] button[role=tab]")].filter((el) => (el.textContent.trim() === target || target === "\u5BF9\u8BDD" && el.textContent.trim() === "Chat") && el.getClientRects().length);
          if (tabs.length === 1 && tabs[0].getAttribute("aria-selected") !== "true") tabs[0].click();
          if (!tabs.length && left) return requestAnimationFrame(() => afterMount(left - 1));
        }
        if (firstChat && (preview || !item.file)) {
          publish(id, { firstChat: false });
          requestAnimationFrame(() => focus(id));
        } else if (placeCursor && !preview && !needsInput && !activePage()) requestAnimationFrame(() => focus(id));
      }
      requestAnimationFrame(() => afterMount(24));
    }
    async function reopen(item) {
      if (!item || disposed) return;
      clearDraft();
      if (item.unsent) return openComponent(item.key);
      const intent = openIntent;
      if (!ctx.sessions.list.getSnapshot().byId[item.sessionId]) {
        await ctx.sessions.refresh();
        if (disposed || intent !== openIntent || byKey(item.key) !== item) return;
        if (!ctx.sessions.list.getSnapshot().byId[item.sessionId]) {
          throw Error("\u672A\u80FD\u52A0\u8F7D\u300C" + item.label + "\u300D\u7684\u539F\u4F1A\u8BDD\uFF0C\u8BF7\u68C0\u67E5 DSH \u4F1A\u8BDD\u5217\u8868\u540E\u91CD\u8BD5\u3002");
        }
      }
      await ctx.sessions.using(item.sessionId, SESSION_USE, async () => {
        if (disposed) return;
        if (intent !== openIntent) return;
        ctx.uiWorkspace.openSession(item.sessionId);
        for (let n = 0; n < 120 && (mainSession(ctx) !== item.sessionId || !mainRoot(item.sessionId)); n++) {
          if (disposed || intent !== openIntent) return;
          await new Promise((resolve) => requestAnimationFrame(resolve));
        }
        if (intent !== openIntent || disposed) return;
        if (mainSession(ctx) !== item.sessionId || !mainRoot(item.sessionId)) throw Error("\u672A\u80FD\u5207\u6362\u5230\u7EC4\u4EF6\u4F1A\u8BDD\uFF0C\u8BF7\u91CD\u65B0\u6253\u5F00\u3002");
        attach(item);
        sync();
        showPanel(item);
      });
    }
    async function provision(item, dedicated = false) {
      const market = Boolean(item.module && !item.generated);
      if (market) item.packageName = await packageFor(ctx, item.module);
      if (item.generated) {
        const result = await ctx.connection.rpc.call("/" + panelName(item.key), "read", {}, AbortSignal.timeout(5e3));
        if (!result.ok || !result.value.html) throw Error("\u65E0\u6CD5\u8BFB\u53D6\u8FD9\u4E2A\u7EC4\u4EF6\u7684\u6E90\u6587\u4EF6\u3002");
        Object.assign(item, {
          file: "component.html",
          standalone: true,
          installed: true,
          imported: true,
          workspaceOnly: !item.automatic,
          icon: iconFromHtml(result.value.html)
        });
        const cwd2 = destination(getRoot(), item.label, item.key);
        const sessionId2 = await createSession(ctx, cwd2, false);
        await request("seed", { sessionId: sessionId2, key: item.key, html: result.value.html });
        Object.assign(item, { cwd: cwd2, sessionId: sessionId2, unsent: !dedicated });
        attach(item);
        return;
      }
      const root = getRoot();
      const cwd = destination(root, item.label, market ? "plugin-" + newKey() : item.key);
      if (disposed) throw Error("\u63D2\u4EF6\u5DF2\u91CD\u65B0\u52A0\u8F7D\u3002");
      const sessionId = await createSession(ctx, cwd, market && !dedicated);
      Object.assign(item, { cwd, root, sessionId, unsent: market && !dedicated });
      library.root = root;
      attach(item);
      try {
        await ctx.sessions.using(sessionId, SESSION_USE, (ref) => ref.binding.session.rename(item.label));
      } catch {
      }
    }
    async function createPanel() {
      if (creating || disposed || pending?.sending) return;
      creating = true;
      clearDraft();
      const before = mainSession(ctx);
      try {
        const item = { key: newKey(), label: nextLabel(library.items), autoName: true, file: "component.html", standalone: true };
        await provision(item);
        if (disposed || before !== mainSession(ctx)) return;
        ctx.uiWorkspace.openSession(item.sessionId);
        sync();
        showPanel(item);
      } finally {
        creating = false;
      }
    }
    async function convert(id) {
      if (!id || mainSession(ctx) !== id || byId(id) || creating) return;
      creating = true;
      try {
        const choice = await new Promise((resolve) => {
          selecting = { id, resolve };
          for (const f of subscribers) f();
        });
        if (!choice || disposed || mainSession(ctx) !== id || byId(id)) return;
        clearDraft();
        const row = ctx.sessions.list.getSnapshot().byId[id];
        const key = newKey();
        const label = row?.title || row?.displayTitle || nextLabel(library.items);
        const item = choice === "move" ? await request("move", { sessionId: id, key, label, root: getRoot() }) : { sessionId: id, key, label, autoName: true, workspaceOnly: true, standalone: true, file: ".dsh-components/" + key + "/index.html" };
        if (choice === "local") await bindConversion(ctx, item);
        if (disposed) return;
        attach(item);
        sync();
        if (mainSession(ctx) === id) showPanel(item);
      } finally {
        creating = false;
      }
    }
    function choose(choice) {
      const decision = selecting;
      selecting = void 0;
      decision?.resolve(choice);
      for (const f of subscribers) f();
    }
    const launching = /* @__PURE__ */ new Map();
    let openIntent = 0;
    async function openComponent(key) {
      if (pending?.sending) throw Error("\u8BF7\u7B49\u5F53\u524D\u6D88\u606F\u53D1\u9001\u5B8C\u6210\u3002");
      const intent = ++openIntent;
      clearDraft();
      let item = byKey(key);
      if (!item) {
        const entry = findView(key);
        if (!entry || !canUse(key)) throw Error("\u7EC4\u4EF6\u8FD8\u672A\u52A0\u8F7D\uFF0C\u8BF7\u68C0\u67E5\u5BF9\u5E94\u63D2\u4EF6\u662F\u5426\u5DF2\u542F\u7528\u3002");
        if (!launching.has(key)) {
          const next = { ...entry, entryLabel: entry.label, dedicated: true };
          launching.set(key, provision(next, true).then(() => next).finally(() => launching.delete(key)));
        }
        item = await launching.get(key);
      }
      if (intent !== openIntent || disposed || !item || !managed(item)) return;
      if (item.packageName || item.imported) {
        item.dedicated = true;
        item.unsent = false;
      }
      await reopen(item);
    }
    function startDraft(item, edit = true) {
      const origin = mainSession(ctx);
      if (!origin || !mainRoot(origin)) return announce("\u8BF7\u5148\u6253\u5F00\u4E00\u4E2A\u4F1A\u8BDD\u3002");
      if (pending?.item.key === item.key) {
        if (pending.panel) {
          if (edit) viewApi.openChat(origin);
          else viewApi.closeChat(origin);
        } else if (edit) document.querySelector(".ecs-first textarea")?.focus();
        return;
      }
      if (project) dismissUse();
      clearDraft();
      const draft = { origin, item, sending: false, text: drafts.get(item.key)?.text || "" };
      if (pageEntry(item)) draft.panel = { ...item, sessionId: origin, layout: "side", chat: edit };
      drafts.set(item.key, draft);
      draft.dispose = composer.begin(origin, draft, mainRoot(origin).dataset.contentPhase === "hero");
      pending = draft;
      syncGroup();
      header.sync();
      notify();
      if (draft.panel && edit) {
        header.select(origin, "chat");
        requestAnimationFrame(() => focus(origin));
      }
    }
    async function sendMarket(draft, text) {
      if (draft !== pending || mainSession(ctx) !== draft.origin) throw Error("\u5DF2\u5207\u6362\u4F1A\u8BDD\uFF0C\u8BF7\u91CD\u65B0\u6253\u5F00\u5165\u53E3\u3002");
      const item = draft.item;
      if (!item.sessionId) await provision(item);
      if (disposed) return;
      await submitFirst(ctx, item, text);
      item.unsent = false;
      drafts.delete(item.key);
      save(item);
      if (draft !== pending || disposed || mainSession(ctx) !== draft.origin) return;
      if (draft.panel) {
        const { layout, side, width } = draft.panel;
        publish(item.sessionId, { layout, side, width, firstChat: true });
      }
      clearDraft();
      ctx.uiWorkspace.openSession(item.sessionId);
      sync();
      showPanel(item);
    }
    async function distribute(item, html, force = false) {
      const id = item.sessionId;
      const last = publishing.get(id);
      if (!html || disposed || deletion?.busy && deletion.key === item.key || !force && (last === html || !item.standalone || rules[item.key] === false)) return;
      if (panels.get(id)?.installing) return;
      publishing.set(id, html);
      publish(id, { installing: true });
      try {
        const install = !item.installed || force && !item.imported;
        if (install) {
          item.standalone = true;
          await request("put", item);
        }
        let result;
        if (item.imported) {
          if (!panels.get(id)?.previous && !force) return;
          const r = await ctx.connection.rpc.call("/" + panelName(item.key), "save", { html }, AbortSignal.timeout(1e4));
          if (!r.ok) throw Error("\u539F\u63D2\u4EF6\u4E0D\u652F\u6301\u66F4\u65B0\u672C\u5730\u526F\u672C\u3002");
        } else {
          result = await request("publish", { sessionId: id, key: item.key, html, install }, 12e4);
        }
        if (disposed) return;
        if (install) {
          item.installed = true;
          save(item);
          if (result?.application === "restart-required") announce("\u63D2\u4EF6\u5DF2\u5B89\u88C5\uFF0C\u4E0B\u6B21\u6253\u5F00 DSH \u540E\u663E\u793A\u72EC\u7ACB\u5165\u53E3\u3002");
          if (result?.application === "disabled") announce("\u8BE5\u63D2\u4EF6\u5DF2\u505C\u7528\uFF0C\u53EF\u5728\u63D2\u4EF6\u9875\u91CD\u65B0\u542F\u7528\u3002");
        }
        window.dispatchEvent(new CustomEvent("dsh-panel-published", { detail: panelName(item.key) }));
      } finally {
        publish(id, { installing: false });
        const latest = panels.get(id)?.latest;
        if (latest && latest !== html) attempt(distribute)(item, latest);
      }
    }
    async function download(id) {
      const item = byId(id);
      if (!item?.file) return;
      const html = await readHtml(ctx, item, AbortSignal.timeout(8e3));
      if (!html) throw Error("\u6CA1\u6709\u53EF\u5BFC\u51FA\u7684\u7EC4\u4EF6\u6587\u4EF6\u3002");
      const data = await request("export", { key: item.key, sessionId: id, html });
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const a = document.createElement("a");
      a.download = panelName(item.key) + ".tgz";
      a.href = URL.createObjectURL(new Blob([bytes], { type: "application/gzip" }));
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 3e4);
    }
    function onClick(event) {
      if (disposed || !event.isTrusted || event.defaultPrevented || event.button !== 0) return;
      const button2 = event.target.closest?.("button");
      if (!event.ctrlKey && group && button2?.closest("[data-conversation-tabs]")) {
        const member = group.tabs.find((m) => findView(m.key)?.label === button2.textContent.trim());
        if (member) {
          event.preventDefault();
          event.stopImmediatePropagation();
          return switchMember(current, member.key);
        }
      }
      if (!event.ctrlKey && button2?.closest("[data-conversation-tabs]")) {
        navigation++;
        const id = current;
        if (id && permitted().size) {
          const entry2 = resolveEntry(ctx, button2);
          const view2 = entry2 && views.find((v) => v.id === entry2.id && v.module === entry2.module);
          if (view2 && grantsHere().has(view2.key) && project?.key !== view2.key) {
            event.preventDefault();
            event.stopImmediatePropagation();
            attempt(displayUse)(id, view2.key, false);
            return;
          }
        }
        if (panels.get(id)?.layout || draftPage()) requestAnimationFrame(() => {
          if (mainRoot(id)?.querySelector("[data-chat-aside]")) focus(id);
        });
      }
      if (pending && !event.ctrlKey && button2?.closest("[data-conversation-tabs]")) {
        const label = button2.textContent.trim();
        if (!pending.panel || !/^(对话|Chat)$/.test(label) && label !== (pending.item.entryLabel || pending.item.label)) clearDraft();
      }
      if (!event.ctrlKey || event.shiftKey || event.altKey || event.metaKey || pending?.sending) return;
      const childKey = button2?.dataset.ecsChildKey;
      if (childKey && group && group.sessionId === current && group.tabs.some((m) => m.child && m.key === childKey)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return attempt(openComponent)(childKey);
      }
      const entry = resolveEntry(ctx, event.target);
      if (!entry || entry.module === ID) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const view = views.find((v) => v.module === entry.module && v.id === entry.id && v.slot === entry.slot);
      const key = view?.key || marketKey(entry);
      const bound = byKey(key);
      if (bound && !bound.unsent) {
        bound.entryLabel = entry.label;
        return attempt(reopen)(bound);
      }
      if (entry.slot === "conversation.view" && !pageEntry(entry) && button2?.getAttribute("aria-selected") !== "true") button2.click();
      attempt(startDraft)(bound || { key, ...view, ...entry, entryLabel: entry.label });
    }
    async function refresh(id, signal = new AbortController().signal) {
      const item = opened(id);
      if (!item?.file || id !== current || disposed) return;
      const turn = ++sequence;
      try {
        const html = await readHtml(ctx, item, signal);
        if (signal.aborted || disposed || turn !== sequence || id !== current || !opened(id)) return;
        const prev = panels.get(id);
        if (html && html !== prev?.latest) {
          const icon = iconFromHtml(html);
          if (JSON.stringify(icon) !== JSON.stringify(item.icon || null)) {
            item.icon = icon;
            save(item);
          }
          publish(id, {
            version: (prev?.version || 0) + 1,
            html,
            latest: html,
            previous: prev?.latest,
            canRollback: Boolean(prev?.latest),
            past: false,
            error: ""
          });
          syncGroup();
          if (!prev?.latest) {
            syncView();
            if (item.autoName) {
              const title = /<title[^>]*>([^<]{1,64})<\/title>/i.exec(html)?.[1].trim();
              if (title) rename(item, title);
            }
            showPanel(item, false);
          }
        } else if (html === null && prev?.html) {
          publish(id, { error: "\u6CA1\u6709\u627E\u5230\u7EC4\u4EF6\u6587\u4EF6\uFF0C\u6682\u65F6\u4FDD\u7559\u4E0A\u4E00\u6B21\u9884\u89C8\u3002" });
        } else if (prev?.error) publish(id, { error: "" });
        if (html && catalogReady && !ctx.sessions.list.getSnapshot().byId[id]?.running) {
          attempt(distribute)(item, html);
        }
      } catch (e) {
        if (!signal.aborted && !disposed && turn === sequence && id === current) {
          const prev = panels.get(id);
          if (!prev?.html && prev?.error !== e.message) announce(e.message);
          publish(id, { error: e.message });
        }
      }
    }
    function watch(item) {
      const controller = new AbortController();
      const { signal } = controller;
      const { sessionId: id, file } = item;
      let timer;
      const later = (delay = 280) => {
        clearTimeout(timer);
        if (!signal.aborted) timer = setTimeout(() => refresh(id, signal), delay);
      };
      const run = async () => {
        try {
          const files = ctx.get("remote.workspaceFiles");
          for await (const frame of files.changes(id, file, signal)) {
            if (signal.aborted) return;
            if (frame.kind === "error") break;
            later();
          }
        } catch {
        }
      };
      later(80);
      run();
      return { id, later, stop() {
        clearTimeout(timer);
        controller.abort();
      } };
    }
    function updateLayout(id, patch) {
      const draft = draftPage();
      if (draft && draft.origin === id) {
        draft.panel = { ...draft.panel, ...patch };
        notify();
      } else if (project && project.sessionId === id) {
        project = { ...project, ...patch };
        notify();
      } else publish(id, patch);
    }
    const layoutItem = (id) => draftPage()?.panel || project?.sessionId === id && project || panels.get(id);
    const viewApi = {
      group: () => group,
      uses: () => group?.tabs || viewApi.grants(),
      grants: () => [...grantsHere()].map((key) => ({ key, label: labelFor(key), linked: fusionHint(key) })),
      use: attempt((id, key) => group?.tabs.some((m) => m.key === key) ? switchMember(id, key) : displayUse(id, key, false)),
      page: activePage,
      first: () => draftPage()?.panel || null,
      form: () => draftPage()?.Form,
      openChat(id) {
        updateLayout(id, { chat: true, layout: "side" });
        header.select(id, "chat");
        requestAnimationFrame(() => focus(id));
      },
      deletion: () => deletion,
      confirmDelete,
      cancelDelete: () => {
        if (!deletion?.busy) setDeletion(null);
      },
      selecting: () => selecting?.id || null,
      choose,
      standaloneVisible: (key) => Boolean(findView(key)?.generated),
      download: attempt(download),
      install: attempt((id) => distribute(byId(id), panels.get(id)?.latest, true)),
      subscribe: (f) => {
        subscribers.add(f);
        return () => subscribers.delete(f);
      },
      current: () => mainSession(ctx),
      snapshot(id) {
        if (project?.sessionId === id) return project;
        const panel = panels.get(id);
        return panel?.packageName && !managed(panel) ? null : panel || null;
      },
      releasePage(id) {
        const item = opened(id);
        if (item?.packageName && item.dedicated) return settingsApi.associate(item.key, false);
      },
      develop: attempt((id) => {
        if (project?.sessionId !== id) return;
        return openComponent(group?.active || project.key);
      }),
      removeUse: attempt(async (id, key) => {
        if (current !== id || !grantsHere().has(key)) return;
        grants = await request("grant", { sessionId: id, key, enabled: false });
        if (selection.get(id) === key) selection.delete(id);
        if (disposed || current !== id) return;
        if (project?.sessionId === id) {
          const remaining = grantsHere();
          if (!remaining.size) return dismissUse();
          const visible = group?.active || project.key;
          const next = remaining.has(visible) ? visible : remaining.has(project.key) ? project.key : [...remaining].at(-1);
          const root = mainRoot(id);
          const chat2 = !!root?.querySelector("[data-chat-aside],.ecs-host[data-draft=chat]");
          const panel = !!root?.querySelector(".ecs-marker,.ecs-host[data-draft=page]");
          return displayUse(id, next, chat2, chat2 || panel);
        }
        header.sync();
        notify();
      }),
      showing: (id) => Boolean(mainRoot(id)?.querySelector(".ecs-marker")),
      closeChat(id) {
        if (group?.sessionId === id) return switchMember(id, group.active);
        if (project && project.sessionId === id && !draftPage()) {
          updateLayout(id, { chat: false, layout: "side" });
          header.select(id, project.id);
          return;
        }
        const draft = draftPage();
        if (draft) {
          updateLayout(id, { chat: false, layout: "side" });
          header.select(id, draft.item.id);
          return;
        }
        const item = opened(id);
        if (!item || mainSession(ctx) !== id || !activePage() && !panels.get(id)?.html) return;
        showPanel(item, false);
      },
      shown(id) {
        if ((activePage() || opened(id)?.file || project) && layoutItem(id)?.layout !== "side") updateLayout(id, { layout: "side" });
      },
      expand: (id) => updateLayout(id, { layout: layoutItem(id)?.layout === "full" ? "side" : "full" }),
      flip: (id) => updateLayout(id, { side: layoutItem(id)?.side === "right" ? "left" : "right" }),
      resize: (id, width) => updateLayout(id, { width }),
      refresh(id) {
        return refresh(id);
      },
      convert: attempt(convert),
      open: attempt((id) => reopen(byId(id))),
      applyPlugin: attempt(async (id) => {
        const item = byId(id);
        if (!item?.packageName) return;
        if (activePage()) viewApi.openChat(id);
        await prepare(ctx, id, "@[" + item.packageName + "](dsh-plugin:" + item.packageName + ") \u8BF7\u68C0\u67E5\u5F00\u53D1\u526F\u672C\u7684\u5DEE\u5F02\u548C\u9A8C\u8BC1\u7ED3\u679C\uFF0C\u8BF4\u660E\u5982\u4F55\u5E94\u7528\u548C\u64A4\u9500\u3002\u7B49\u6211\u786E\u8BA4\u540E\u518D\u52A0\u8F7D\uFF0C\u4E0D\u91CD\u542F\u3002", "append");
        focus(id);
      }),
      rollback(id) {
        const value = panels.get(id);
        if (value?.previous) publish(id, { html: value.past ? value.latest : value.previous, past: !value.past });
        syncGroup();
        header.sync();
        notify();
      }
    };
    for (const item of library.items) publish(item.sessionId, {});
    const releaseActions = registerActions(ctx, React, MenuItemButton, viewApi);
    const releaseDeletion = registerDeletion(ctx, React, viewApi, primitives);
    const releaseSurface = registerSurface(ctx, React, viewApi, primitives);
    const projectEditors = /* @__PURE__ */ new Map();
    window[editorKey] = (id, name) => {
      const key = name.slice(10);
      if (id === current && name.startsWith("dsh-panel-") && (grantsHere().has(key) || group?.tabs.some((m) => m.key === key))) {
        if (!projectEditors.has(key)) projectEditors.set(key, { shown(sessionId) {
          if (group?.tabs.some((m) => m.key === key)) {
            if (group.active !== key) switchMember(sessionId, key);
            else viewApi.shown(sessionId);
          } else if (project?.sessionId === sessionId && project.key === key) viewApi.shown(sessionId);
          else if (!dropping && !pending) attempt(displayUse)(sessionId, key, false);
        } });
        return projectEditors.get(key);
      }
      const item = opened(id);
      return item?.file && panels.get(id)?.html && panelName(item.key) === name ? viewApi : null;
    };
    let running = false, viewUpdate;
    const hasPreview = (id) => Boolean(opened(id)?.file && panels.get(id)?.html);
    const needsView = (id) => hasPreview(id) && !findView(byId(id)?.key)?.generated;
    function syncView() {
      if (viewUpdate || disposed) return;
      viewUpdate = requestAnimationFrame(() => {
        viewUpdate = void 0;
        if (disposed) return;
        const needed = needsView(mainSession(ctx));
        if (needed && !releaseView) releaseView = registerView(ctx, React, viewApi);
        if (!needed && releaseView) {
          releaseView();
          releaseView = void 0;
        }
      });
    }
    function sync() {
      if (disposed) return;
      const previous = current;
      current = mainSession(ctx);
      const item = current && opened(current);
      if (current !== previous) {
        ++useVersion;
        project = null;
        syncGroup();
        header.sync();
        if (previous) {
          const at = trail.indexOf(previous);
          if (at !== -1) trail.splice(at, 1);
          trail.unshift(previous);
          trail.length = Math.min(trail.length, 24);
        }
        if (selecting && selecting.id !== current) choose(null);
        if (pending && current !== pending.origin) clearDraft();
        if (panels.get(previous)?.layout) publish(previous, { layout: void 0, firstChat: false });
        for (const f of subscribers) f();
        if (hasPreview(current) || activePage()) showPanel(item, false);
        if (!dropping && selection.has(current) && !byId(current)) resumeUse(current, selection.get(current));
        if (catalogReady && current) attempt(autoGrant)(current);
      }
      if (needsView(current) !== Boolean(releaseView)) syncView();
      const busy = Boolean(current && ctx.sessions.list.getSnapshot().byId[current]?.running);
      if (watcher && (!item?.file || watcher.id !== current)) {
        watcher.stop();
        watcher = void 0;
      }
      if (item?.file && !watcher) {
        watcher = watch(item);
        if (item.file !== "component.html") attempt(bindConversion)(ctx, item);
      }
      if (running && !busy && watcher) watcher.later();
      if (running && !busy && current && previous === current) attempt(autoGrant)(current);
      running = busy;
      restoreGrants();
      redraw();
      syncDirectory();
    }
    let queued = false;
    const stop = ctx.sessions.list.subscribe(() => {
      if (!queued) {
        queued = true;
        queueMicrotask(() => {
          queued = false;
          sync();
        });
      }
    });
    window.addEventListener("click", onClick, true);
    sync();
    void restoreCatalog();
    return () => {
      disposed = true;
      startup.abort();
      cancelAnimationFrame(viewUpdate);
      window.removeEventListener("click", onClick, true);
      stop();
      stopDirectory();
      stopNewSession();
      stopPickers();
      stopViews();
      header.dispose();
      releaseSettings();
      choose(null);
      delete window[editorKey];
      window.dispatchEvent(new Event("dsh-panel-editor-change"));
      watcher?.stop();
      clearDraft();
      releaseView?.();
      releaseSurface();
      releaseDeletion();
      releaseActions();
      composer.dispose();
      releaseActivity?.();
      sidebar.dispose();
      clearTimeout(toastTimer);
      status.remove();
      subscribers.clear();
    };
  }
  window.__ModuleLoader__.load({
    id: ID,
    factory(require2) {
      const React = require2("react");
      const primitives = require2("@deepseek-ai/dsh-client-ui-primitives/client");
      return {
        inject: ["slots", "sessions", "conversation", "uiWorkspace", "workspaces", "uiSession", "uiSession.sessionStatus", "connection", "remote", "locale"],
        apply(ctx) {
          ctx.effect(() => start(ctx, React, primitives), "component sessions");
        }
      };
    }
  });
})();
