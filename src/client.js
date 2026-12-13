import { resolveEntry } from './targets.js'
import { mountSidebar } from './sidebar.js'
import { componentRoot, pendingLabel, retireWorkspace, setComponentState, workspaceRows } from './catalog.js'
import { mountComposer } from './composer.js'
import { registerActions, registerView, registerSurface, registerDeletion } from './view.js'
import { connectHeader, discoverViews, isManaged, panelName, withDeclarations } from './library.js'
import { registerSettings } from './settings.js'
import { iconFromHtml } from './icons.js'
import {
  STORE, SESSION_USE, readLibrary, newKey, destination, marketKey, packageFor, createSession,
  nextLabel, bindConversion, prepare, submitFirst, mainSession, readHtml,
} from './model.js'

const ID = 'dsh-component-sessions'

function start(ctx, React, primitives) {
  const {MenuItemButton,Button} = primitives
  const sessionStatus = ctx.uiSession.sessionStatus
  const library = readLibrary(localStorage)
  const subscribers = new Set()
  const panels = new Map()
  const drafts = new Map()
  let selecting, deletion = null, views = [], rows = [], rules = {}, catalogReady = false
  const publishing = new Map()
  const settingsListeners = new Set()
  const managed = item=>isManaged(item,rules)
  const findView = key=>views.find(v=>v.key===key)
  const editorKey = Symbol.for('dsh.panel.editor.v1')
  const status = document.createElement('div')
  status.setAttribute('role', 'status')
  status.style.cssText = 'position:fixed;bottom:24px;left:50%;transform:translateX(-50%);font:14px system-ui;padding:10px 16px;border-radius:10px;background:#21232b;color:#fff;box-shadow:0 4px 22px #0003;z-index:100000;max-width:70vw;overflow-wrap:anywhere;pointer-events:none'
  let toastTimer, current, pending, watcher, releaseView, creating = false, disposed = false
  let sequence = 0, navigation = 0
  const byId = id => library.items.find(i => i.sessionId === id)
  const byKey = key => library.items.find(i => i.key === key)
  const opened = id => {
    const item = byId(id)
    return item && !item.closed && !item.archived ? item : undefined
  }
  let hostHome
  const getRoot = () => componentRoot(library.root, hostHome || ctx.connection.home)
  const trail = []
  function announce(text) {
    if (disposed) return
    clearTimeout(toastTimer)
    status.textContent = text
    document.body.append(status)
    toastTimer = setTimeout(() => status.remove(), 4600)
  }
  function attempt(fn) {
    return (...args) => Promise.resolve().then(() => fn(...args)).catch(e => announce(e.message || String(e)))
  }
  function publish(id, patch) {
    const item = byId(id)
    if (!item || disposed) return
    panels.set(id, { ...panels.get(id), ...item, ...patch })
    for (const f of subscribers) f()
    if (id===current) window.dispatchEvent(new Event('dsh-panel-editor-change'))
  }
  function redraw() {
    const available = catalogReady ? views.filter(v=>managed(v) && !byKey(v.key))
      .map(v=>({...v,closed:true,archived:rules[v.key]==='archived'})) : []
    const items = library.items.filter(managed).map(i=>i.icon ? i : {...i,icon:findView(i.key)?.icon})
    sidebar.update([...items,...available], current)
  }
  function syncDirectory() {
    if (!disposed) sidebar.setWorkspaceRows(workspaceRows(library.items.filter(managed), ctx.workspaces.list.getSnapshot().items,
      ctx.sessions.list.getSnapshot().byId))
  }
  async function request(method,data={},timeout=12000) {
    const result = await ctx.connection.rpc.call('/component-sessions',method,data,AbortSignal.timeout(timeout))
    if (!result.ok) throw Error(result.error.message)
    return result.value
  }
  const draftPage=()=>pending?.origin===current && pending?.panel ? pending : null
  function pageEntry(item) {
    if (item?.slot!=='conversation.view') return null
    return ctx.slots.entriesOfSlot?.('conversation.view').find(entry=>
      entry.module===item.module && entry.options.id===item.id && !entry.children) || null
  }
  function activePage() {
    const draft=draftPage()
    if (draft) return pageEntry(draft.item)
    const item=opened(current)
    return item?.packageName && managed(item) ? pageEntry(item) : null
  }
  function notify() {
    for (const f of subscribers) f()
  }
  const header = connectHeader(ctx,React,()=>rows,()=>
    pending && pending.origin===current ? pending.item.key : opened(current)?.key,activePage)
  function updateRows() {
    rows = views.map(v=>{
      const entry = byKey(v.key)
      return {...v,icon:entry?.icon || v.icon,managed:managed(entry || v)}
    })
    header.sync()
    notify()
    for (const f of settingsListeners) f()
  }
  function readViews() {
    if (disposed) return
    const previous = findView(byId(current)?.key)
    views = discoverViews(ctx.slots.entriesOfSlot?.('conversation.view') ?? ctx.slots.entries('conversation.view'))
    const snapshot = views
    if (views.length) request('declarations',{modules:views.map(v=>v.module)}).then(definitions=>{
      if (disposed || snapshot!==views) return
      views = withDeclarations(snapshot,definitions)
      updateRows()
      redraw()
    }).catch(()=>{}) // Explicit decisions and ordinary views still work without package metadata.
    updateRows()
    redraw()
    const item = opened(current)
    if (item?.file && panels.get(current)?.html && previous?.id!==findView(item.key)?.id) {
      syncView()
      if (!previous || mainRoot(current)?.querySelector('.ecs-marker')) showPanel(item,false)
    }
  }
  const releaseSettings = registerSettings(ctx,React,Button,{
    getRows:()=>rows,
    subscribe(f){ settingsListeners.add(f);return ()=>settingsListeners.delete(f) },
    associate:attempt(async(key,value)=>{
      rules = await request('associate',{key,value})
      const item = byKey(key)
      if (item?.file) {
        publishing.delete(item.sessionId)
        if (value && current===item.sessionId) watcher?.later()
      }
      updateRows()
      redraw()
      syncDirectory()
    }),
  })
  let syncWarning = false
  async function catalog(method, data) {
    try {
      const result = await ctx.connection.rpc.call('/component-sessions', method, data, AbortSignal.timeout(5000))
      if (!result.ok) throw Error(result.error.message)
      return result.value
    } catch {
      if (!disposed && !syncWarning) {
        syncWarning = true
        announce('组件目录暂时只保存在本机界面缓存中。')
      }
    }
  }
  async function restoreCatalog() {
    const snapshot = await catalog('snapshot',{})
    const entries = snapshot?.items
    if (!Array.isArray(entries) || disposed) return
    hostHome = snapshot.home
    rules = snapshot.associations || {}
    library.items = library.items.filter(item=>{
      if (!snapshot.deleted.some(([key,id])=>item.key===key && item.sessionId===id)) return true
      panels.delete(item.sessionId)
      return false
    })
    catalogReady = true
    for (const saved of entries) {
      const local = byId(saved.sessionId) || byKey(saved.key)
      if (local && (local.updatedAt || 0) >= saved.updatedAt) continue
      if (local) Object.assign(local, saved)
      else library.items.push(saved)
      publish(saved.sessionId, {})
    }
    const ids = new Map(entries.map(i => [i.sessionId, i.updatedAt]))
    for (const item of library.items) {
      if (!ids.has(item.sessionId) || ids.get(item.sessionId) < item.updatedAt) void catalog('put', item)
    }
    library.items.sort((a,b) => (b.createdAt || 0) - (a.createdAt || 0))
    save()
    updateRows()
    sync()
    watcher?.later()
  }
  function save(item) {
    if (disposed) return
    if (item) {
      item.updatedAt = Date.now()
      item.createdAt ||= item.updatedAt
      void catalog('put', item)
      if (findView(item.key)) updateRows()
    }
    try { localStorage.setItem(STORE, JSON.stringify(library)) }
    catch { announce('无法缓存组件索引。请检查浏览器存储空间。') }
    redraw()
    syncDirectory()
  }
  function attach(item) {
    if (!byKey(item.key)) library.items.unshift(item)
    setComponentState(item, 'open')
    publish(item.sessionId, {})
    save(item)
  }
  function rename(item, label) {
    const old = item.label
    item.label = label
    item.autoName = false
    publish(item.sessionId, {})
    save(item)
    // A converted conversation keeps its original name and workspace.
    // Only follow a component rename while our own default names are intact.
    if (!item.cwd || item.originCwd || old === label) return
    const session = ctx.sessions.list.getSnapshot().byId[item.sessionId]
    if (session?.title === old || (!session?.title && session?.displayTitle === old)) {
      ctx.sessions.using(item.sessionId, SESSION_USE, ref => ref.binding.session.rename(label))
        .catch(() => { /* The list alias still applies. */ })
    }
    const spaces = ctx.workspaces.list.getSnapshot().items
    const space = spaces.find(w => w.path === item.cwd && w.sessionIds.includes(item.sessionId))
    if (space?.title === '组件 · ' + old && space.sessionIds.length === 1) {
      ctx.workspaces.rename(space.workspaceId, '组件 · ' + label).catch(() => {})
    }
  }
  async function archivePanel(key,archived) {
    const item = byKey(key)
    if (pending?.item.key===key && pending.sending) throw Error('正在发送，请稍后再试。')
    if (pending?.item.key===key) clearDraft()
    if (!item) {
      rules = await request('associate',{key,value:archived?'archived':true})
      updateRows()
      redraw()
      return
    }
    const next = {...item,updatedAt:Date.now()}
    setComponentState(next,archived?'archived':'open')
    await request('put',next)
    Object.assign(item,next)
    header.sync()
    if (!item.cwd && archived) attempt(bindConversion)(ctx, item, 'unbind')
    publish(item.sessionId,{layout:undefined})
    save()
    if (archived) leavePanel(item)
    else sync()
  }
  function leavePanel(item) {
    if (current !== item.sessionId) return
    clearDraft()
    navigation++
    const sessions = ctx.sessions.list.getSnapshot().byId
    const back = trail.find(id => id !== current && sessions[id] && (!byId(id) || opened(id)))
    if (item.cwd && back) ctx.uiWorkspace.openSession(back)
    else {
      const tab = [...document.querySelectorAll('[data-conversation-tabs] [role=tab]')]
        .find(el => /^(对话|Chat)$/.test(el.textContent.trim()))
      tab?.click()
    }
    sync()
  }
  function setDeletion(value) {
    deletion = value
    for (const f of subscribers) f()
  }
  function askDelete(key) {
    const item = byKey(key) || findView(key)
    if (!item || deletion) return
    setDeletion({...item, busy:false, error:''})
  }
  async function confirmDelete() {
    if (!deletion || deletion.busy) return
    const target = deletion
    const {key,sessionId:id,updatedAt} = target
    setDeletion({...target,busy:true,error:''})
    try {
      if (!catalogReady) throw Error('组件目录还未连接，暂时不能删除。')
      if (pending?.item.key===key && pending.sending || panels.get(id)?.installing ||
          (id && sessionStatus.getSnapshot().get(id)?.running)) throw Error('请等当前任务结束后再删除。')
      const item = byKey(key)
      if (item?.sessionId!==id || item?.updatedAt!==updatedAt) throw Error('组件已更新，请重新确认。')
      const erase = ()=>request('delete',{key,confirmed:true,...(id?{sessionId:id,updatedAt}:{})},120000)
      rules = item?.file ? await ctx.sessions.using(id,SESSION_USE,erase) : await erase()
      if (disposed) return
      if (pending?.item.key===key) clearDraft()
      drafts.delete(key)
      if (item) {
        if (watcher?.id===id) { watcher.stop(); watcher=undefined }
        library.items = library.items.filter(i=>i!==item)
        panels.delete(id)
        publishing.delete(id)
        leavePanel(item)
        // Deletion is already durable. A workspace refresh failure must
        // never invite the user to repeat a destructive action.
        void retireWorkspace(ctx,item).catch(()=>announce('组件已删除，原会话仍可在 DSH 中查找。'))
      }
      save()
      updateRows()
      sync()
      setDeletion(null)
      window.dispatchEvent(new Event('dsh-panel-editor-change'))
    } catch (error) {
      if (!disposed) setDeletion({...target,busy:false,error:error.message || '删除失败，请重试。'})
    }
  }
  const sidebar = mountSidebar({
    sessionStatus,
    onNew: attempt(createPanel),
    onOpen: attempt(key => byKey(key) ? reopen(byKey(key)) : openEntry(findView(key))),
    onArchive: attempt(key=>archivePanel(key,true)),
    onRestore: attempt(async key=>{ await archivePanel(key,false); return true }),
    onDelete: askDelete,
    onRename(key, label) {
      const item = byKey(key)
      if (item) rename(item, label)
    },
  })
  const stopViews = ctx.slots.subscribe('conversation.view',readViews)
  readViews()
  const stopDirectory = ctx.workspaces.list.subscribe(syncDirectory)
  syncDirectory()
  const composer = mountComposer(ctx, React, {
    subscribe: f => { subscribers.add(f); return () => subscribers.delete(f) },
    getItem: id => opened(id) ? panels.get(id) : undefined, cancel: clearDraft, submit: sendMarket,
  })

  function focus(id) {
    if (disposed || mainSession(ctx) !== id) return
    if (draftPage()) return mainRoot(id)?.querySelector('.ecs-first textarea')?.focus({preventScroll:true})
    if (mainRoot(id)?.querySelector('.ecs-marker')) return
    const binding = ctx.sessions.binding(id)
    if (binding) ctx.conversation.input.for(binding.ctx).focus()
  }
  function clearDraft() {
    const draft = pending
    pending = undefined
    draft?.dispose?.()
    if (draft && !disposed) {
      header.sync()
      notify()
      if (draft.panel && current===draft.origin && !draft.sending) {
        const owner=opened(current)
        if (owner && (activePage() || panels.get(current)?.html)) showPanel(owner,false)
        else header.select(current,'chat')
      }
    }
    if (draft && !draft.sending && current === draft.origin) requestAnimationFrame(() => {
      if (!pending) focus(draft.origin)
    })
  }
  function mainRoot(id) {
    return document.querySelector('[data-conversation-variant="main"][data-conversation-session="' + CSS.escape(id) + '"]')
  }
  // Use the host's own tab action, and leave the selected tab alone if a
  // label is unavailable or ambiguous. The title in the list can be an alias.
  function showPanel(item, placeCursor = true) {
    const id = item.sessionId
    const tick = ++navigation
    const preview = item.file && panels.get(id)?.html
    const firstChat=panels.get(id)?.firstChat
    const needsInput = firstChat || pendingLabel(sessionStatus.getSnapshot().get(id))
    const target = needsInput ? '对话' : item.file ? (preview ? findView(item.key)?.label || '组件' : '对话') : item.slot === 'conversation.view' ?
      (item.entryLabel || item.label) : null
    function afterMount(left) {
      if (disposed || tick !== navigation || pending) return
      const root = mainSession(ctx) === id && mainRoot(id)
      if (!root) {
        if (left) requestAnimationFrame(() => afterMount(left - 1))
        return
      }
      if (firstChat && root.dataset.contentPhase==='hero' && left) {
        requestAnimationFrame(()=>afterMount(left-1))
        return
      }
      const viewId = needsInput ? 'chat' : (preview || item.slot==='conversation.view') && findView(item.key)?.id
      if (target && root.dataset.contentPhase !== 'hero' && !header.select(id,viewId)) {
        const tabs = [...document.querySelectorAll('[data-conversation-tabs] button[role=tab]')]
          .filter(el => (el.textContent.trim() === target || (target === '对话' && el.textContent.trim() === 'Chat')) && el.getClientRects().length)
        if (tabs.length === 1 && tabs[0].getAttribute('aria-selected') !== 'true') tabs[0].click()
        if (!tabs.length && left) return requestAnimationFrame(() => afterMount(left - 1))
      }
      if (firstChat && (preview || !item.file)) {
        publish(id,{firstChat:false})
        requestAnimationFrame(()=>focus(id))
      } else if (placeCursor && !preview && !needsInput && !activePage()) requestAnimationFrame(() => focus(id))
    }
    requestAnimationFrame(() => afterMount(24))
  }
  async function reopen(item) {
    if (!item || disposed) return
    clearDraft()
    if (item.unsent) return openEntry(item)
    await ctx.sessions.using(item.sessionId, SESSION_USE, () => {
      if (disposed) return
      ctx.uiWorkspace.openSession(item.sessionId)
      attach(item)
      sync()
      showPanel(item)
    })
  }
  async function provision(item) {
    const market = Boolean(item.module && !item.generated)
    if (market) item.packageName = await packageFor(ctx, item.module)
    if (item.generated) {
      const result = await ctx.connection.rpc.call('/'+panelName(item.key),'read',{},AbortSignal.timeout(5000))
      if (!result.ok || !result.value.html) throw Error('无法读取这个组件的源文件。')
      Object.assign(item,{file:'component.html',standalone:true,installed:true,imported:true,
        workspaceOnly:!item.automatic,icon:iconFromHtml(result.value.html)})
      const cwd = destination(getRoot(),item.label,item.key)
      const sessionId = await createSession(ctx,cwd,false)
      await request('seed',{sessionId,key:item.key,html:result.value.html})
      Object.assign(item,{cwd,sessionId,unsent:true})
      attach(item)
      return
    }
    const root = getRoot()
    const cwd = destination(root, item.label, market ? 'plugin-' + newKey() : item.key)
    if (disposed) throw Error('插件已重新加载。')
    const sessionId = await createSession(ctx, cwd, market)
    Object.assign(item, { cwd, root, sessionId, unsent: market })
    library.root = root
    attach(item)
    try {
      await ctx.sessions.using(sessionId, SESSION_USE, ref => ref.binding.session.rename(item.label))
    } catch { /* The list has its own label. Never create a second Session on retry. */ }
  }
  async function createPanel() {
    if (creating || disposed || pending?.sending) return
    creating = true
    clearDraft()
    const before = mainSession(ctx)
    try {
      const item = {key: newKey(), label: nextLabel(library.items), autoName:true, file:'component.html',standalone:true}
      await provision(item)
      if (disposed || before !== mainSession(ctx)) return
      ctx.uiWorkspace.openSession(item.sessionId)
      sync()
      showPanel(item)
    } finally { creating = false }
  }
  async function convert(id) {
    if (!id || mainSession(ctx) !== id || byId(id) || creating) return
    creating = true
    try {
      const choice = await new Promise(resolve=>{
        selecting = {id,resolve}
        for (const f of subscribers) f()
      })
      if (!choice || disposed || mainSession(ctx)!==id || byId(id)) return
      clearDraft()
      const row = ctx.sessions.list.getSnapshot().byId[id]
      const key = newKey()
      const label = row?.title || row?.displayTitle || nextLabel(library.items)
      const item = choice==='move' ? await request('move',{sessionId:id,key,label,root:getRoot()}) :
        {sessionId:id,key,label,autoName:true,workspaceOnly:true,standalone:true,file:'.dsh-components/' + key + '/index.html'}
      if (choice==='local') await bindConversion(ctx, item)
      if (disposed) return
      attach(item)
      sync()
      if (mainSession(ctx) === id) showPanel(item)
    } finally { creating = false }
  }
  function choose(choice) {
    const decision = selecting
    selecting = undefined
    decision?.resolve(choice)
    for (const f of subscribers) f()
  }
  async function openEntry(entry) {
    if (!entry) return
    let id=mainSession(ctx)
    if (!id || !mainRoot(id)) {
      // The settings screen detaches the main conversation. Return to its
      // existing seat. Opening a page must not provision a developer session.
      const sessions=ctx.sessions.list.getSnapshot().byId
      id=[id,current,...trail].find(key=>key && sessions[key]) ||
        Object.values(sessions).find(s=>s?.blank && !s.running && !byId(s.id))?.id
      if (!id) throw Error('请先打开一个会话。')
      const tick=++navigation
      ctx.uiWorkspace.openSession(id)
      for (let n=0;n<90 && (id!==mainSession(ctx) || !mainRoot(id));n++) {
        if (disposed || navigation!==tick) return
        await new Promise(resolve=>requestAnimationFrame(resolve))
      }
      if (id!==mainSession(ctx) || !mainRoot(id)) throw Error('暂时无法打开该会话。')
    }
    startDraft({...entry,key:entry.key || marketKey(entry),entryLabel:entry.label},false)
    if (mainRoot(id).dataset.contentPhase!=='hero' && !header.select(id,entry.id)) {
      const tabs = [...document.querySelectorAll('[data-conversation-tabs] [role=tab]')]
        .filter(el=>el.textContent.trim()===entry.label && el.getClientRects().length)
      if (tabs.length===1) tabs[0].click()
    }
  }
  function startDraft(item,edit=true) {
    const origin = mainSession(ctx)
    if (!origin || !mainRoot(origin)) return announce('请先打开一个会话。')
    if (pending?.item.key === item.key) {
      if (pending.panel) {
        if (edit) viewApi.openChat(origin)
        else viewApi.closeChat(origin)
      } else if (edit) document.querySelector('.ecs-first textarea')?.focus()
      return
    }
    clearDraft()
    const draft = {origin, item, sending:false, text:drafts.get(item.key)?.text || ''}
    if (pageEntry(item)) draft.panel={...item,sessionId:origin,layout:'side',chat:edit}
    drafts.set(item.key, draft)
    draft.dispose = composer.begin(origin,draft,mainRoot(origin).dataset.contentPhase==='hero')
    pending = draft
    header.sync()
    notify()
    if (draft.panel && edit) {
      header.select(origin,'chat')
      requestAnimationFrame(()=>focus(origin))
    }
  }
  async function sendMarket(draft, text) {
    if (draft !== pending || mainSession(ctx) !== draft.origin) throw Error('已切换会话，请重新打开入口。')
    const item = draft.item
    if (!item.sessionId) await provision(item)
    if (disposed) return
    await submitFirst(ctx, item, text)
    item.unsent = false
    drafts.delete(item.key)
    save(item)
    if (draft !== pending || disposed || mainSession(ctx) !== draft.origin) return
    // The first submission replaces the temporary editor with DSH's real
    // conversation. Keep the split the user was typing in for this handoff.
    if (draft.panel) {
      const {layout,side,width}=draft.panel
      publish(item.sessionId,{layout,side,width,firstChat:true})
    }
    clearDraft()
    ctx.uiWorkspace.openSession(item.sessionId)
    sync()
    showPanel(item)
  }
  async function distribute(item,html,force=false) {
    const id = item.sessionId
    const last = publishing.get(id)
    if (!html || disposed || (deletion?.busy && deletion.key===item.key) ||
        (!force && (last===html || !item.standalone || rules[item.key]===false))) return
    if (panels.get(id)?.installing) return
    publishing.set(id,html)
    publish(id,{installing:true})
    try {
      const install = !item.installed || (force && !item.imported)
      if (install) {
        item.standalone = true
        await request('put',item)
      }
      let result
      if (item.imported) {
        // Simply opening an installed component must not create an override.
        if (!panels.get(id)?.previous && !force) return
        const r = await ctx.connection.rpc.call('/'+panelName(item.key),'save',{html},AbortSignal.timeout(10000))
        if (!r.ok) throw Error('原插件不支持更新本地副本。')
      } else {
        result = await request('publish',{sessionId:id,key:item.key,html,install},120000)
      }
      if (disposed) return
      if (install) {
        item.installed = true
        save(item)
        if (result?.application==='restart-required') announce('插件已安装，下次打开 DSH 后显示独立入口。')
        if (result?.application==='disabled') announce('该插件已停用，可在插件页重新启用。')
      }
      window.dispatchEvent(new CustomEvent('dsh-panel-published',{detail:panelName(item.key)}))
    } finally {
      publish(id,{installing:false})
      const latest = panels.get(id)?.latest
      if (latest && latest!==html) attempt(distribute)(item,latest)
    }
  }
  async function download(id) {
    const item = byId(id)
    if (!item?.file) return
    const html = await readHtml(ctx,item,AbortSignal.timeout(8000))
    if (!html) throw Error('没有可导出的组件文件。')
    const data = await request('export',{key:item.key,sessionId:id,html})
    const bytes = Uint8Array.from(atob(data),c=>c.charCodeAt(0))
    const a = document.createElement('a')
    a.download = panelName(item.key)+'.tgz'
    a.href = URL.createObjectURL(new Blob([bytes],{type:'application/gzip'}))
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  }
  function onClick(event) {
    if (disposed || !event.isTrusted || event.defaultPrevented || event.button !== 0) return
    const button = event.target.closest?.('button')
    if (!event.ctrlKey && button?.closest('[data-conversation-tabs]')) {
      navigation++
      const id = current
      if (panels.get(id)?.layout || draftPage()) requestAnimationFrame(()=>{
        if (mainRoot(id)?.querySelector('[data-chat-aside]')) focus(id)
      })
    }
    if (pending && !event.ctrlKey && button?.closest('[data-conversation-tabs]')) {
      const label=button.textContent.trim()
      if (!pending.panel || (!/^(对话|Chat)$/.test(label) && label!==(pending.item.entryLabel || pending.item.label))) clearDraft()
    }
    if (!event.ctrlKey || event.shiftKey || event.altKey || event.metaKey || pending?.sending) return
    const entry = resolveEntry(ctx, event.target)
    if (!entry || entry.module === ID) return
    event.preventDefault()
    event.stopImmediatePropagation()
    const view = views.find(v=>v.module===entry.module && v.id===entry.id && v.slot===entry.slot)
    const key = view?.key || marketKey(entry)
    const bound = byKey(key)
    if (bound && !bound.unsent) {
      bound.entryLabel = entry.label
      return attempt(reopen)(bound)
    }
    if (entry.slot === 'conversation.view' && !pageEntry(entry) && button?.getAttribute('aria-selected') !== 'true') button.click()
    attempt(startDraft)(bound || {key, ...view, ...entry, entryLabel:entry.label})
  }

  async function refresh(id, signal = new AbortController().signal) {
    const item = opened(id)
    if (!item?.file || id !== current || disposed) return
    const turn = ++sequence
    try {
      const html = await readHtml(ctx, item, signal)
      if (signal.aborted || disposed || turn !== sequence || id !== current || !opened(id)) return
      const prev = panels.get(id)
      if (html && html !== prev?.latest) {
        const icon = iconFromHtml(html)
        if (JSON.stringify(icon)!==JSON.stringify(item.icon || null)) {
          item.icon = icon
          save(item)
        }
        publish(id, { version: (prev?.version || 0) + 1, html, latest: html, previous: prev?.latest,
          canRollback: Boolean(prev?.latest), past: false, error: '' })
        // On first render only. Do not take the user away from Chat on every edit.
        if (!prev?.latest) {
          syncView()
          if (item.autoName) {
            const title = /<title[^>]*>([^<]{1,64})<\/title>/i.exec(html)?.[1].trim()
            if (title) rename(item, title)
          }
          showPanel(item, false)
        }
      } else if (html === null && prev?.html) {
        publish(id, { error: '没有找到组件文件，暂时保留上一次预览。' })
      } else if (prev?.error) publish(id, { error: '' })
      if (html && catalogReady && !ctx.sessions.list.getSnapshot().byId[id]?.running) {
        attempt(distribute)(item,html)
      }
    } catch (e) {
      if (!signal.aborted && !disposed && turn === sequence && id === current) {
        const prev = panels.get(id)
        if (!prev?.html && prev?.error !== e.message) announce(e.message)
        publish(id, { error: e.message })
      }
    }
  }

  function watch(item) {
    const controller = new AbortController()
    const { signal } = controller
    const { sessionId: id, file } = item
    let timer
    const later = (delay = 280) => {
      clearTimeout(timer)
      if (!signal.aborted) timer = setTimeout(() => refresh(id, signal), delay)
    }
    const run = async () => {
      try {
        const files = ctx.get('remote.workspaceFiles')
        for await (const frame of files.changes(id, file, signal)) {
          if (signal.aborted) return
          if (frame.kind === 'error') break
          later()
        }
      } catch { /* Without a file watcher, refresh at the end of each turn. */ }
    }
    later(80)
    run()
    return { id, later, stop() { clearTimeout(timer); controller.abort() } }
  }
  function updateLayout(id,patch) {
    const draft=draftPage()
    if (draft && draft.origin===id) {
      draft.panel={...draft.panel,...patch}
      notify()
    } else publish(id,patch)
  }
  const layoutItem=id=>draftPage()?.panel || panels.get(id)
  const viewApi = {
    page:activePage,first:()=>draftPage()?.panel || null,form:()=>draftPage()?.Form,
    openChat(id) {
      updateLayout(id,{chat:true,layout:'side'})
      header.select(id,'chat')
      requestAnimationFrame(()=>focus(id))
    },
    deletion:()=>deletion,confirmDelete,
    cancelDelete:()=>{ if (!deletion?.busy) setDeletion(null) },
    selecting:()=>selecting?.id || null,choose,
    standaloneVisible:key=>Boolean(findView(key)?.generated),
    download:attempt(download),
    install:attempt(id=>distribute(byId(id),panels.get(id)?.latest,true)),
    subscribe: f => { subscribers.add(f); return () => subscribers.delete(f) },
    current: () => mainSession(ctx),
    snapshot: id => panels.get(id) || null,
    showing: id => Boolean(mainRoot(id)?.querySelector('.ecs-marker')),
    closeChat(id) {
      const draft=draftPage()
      if (draft) {
        updateLayout(id,{chat:false,layout:'side'})
        header.select(id,draft.item.id)
        return
      }
      const item = opened(id)
      if (!item || mainSession(ctx)!==id || (!activePage() && !panels.get(id)?.html)) return
      showPanel(item,false)
    },
    shown(id) {
      if ((activePage() || opened(id)?.file) && layoutItem(id)?.layout!=='side') updateLayout(id,{layout:'side'})
    },
    expand: id => updateLayout(id,{layout:layoutItem(id)?.layout === 'full' ? 'side' : 'full'}),
    flip: id => updateLayout(id,{side:layoutItem(id)?.side === 'right' ? 'left' : 'right'}),
    resize: (id,width) => updateLayout(id,{width}),
    refresh(id) { return refresh(id) },
    convert: attempt(convert),
    open: attempt(id => reopen(byId(id))),
    applyPlugin: attempt(async id => {
      const item = byId(id)
      if (!item?.packageName) return
      if (activePage()) viewApi.openChat(id)
      await prepare(ctx, id, '@[' + item.packageName + '](dsh-plugin:' + item.packageName
        + ') 请检查开发副本的差异和验证结果，说明如何应用和撤销。等我确认后再加载，不重启。', 'append')
      focus(id)
    }),
    rollback(id) {
      const value = panels.get(id)
      if (value?.previous) publish(id, { html: value.past ? value.latest : value.previous, past: !value.past })
    },
  }
  for (const item of library.items) publish(item.sessionId, {})
  const releaseActions = registerActions(ctx, React, MenuItemButton, viewApi)
  const releaseDeletion = registerDeletion(ctx,React,viewApi,primitives)
  const releaseSurface = registerSurface(ctx, React, viewApi, primitives)
  window[editorKey] = (id,name)=>{
    const item = opened(id)
    return item?.file && panels.get(id)?.html && panelName(item.key)===name ? viewApi : null
  }
  let running = false, viewUpdate
  const hasPreview = id => Boolean(opened(id)?.file && panels.get(id)?.html)
  const needsView = id => hasPreview(id) && !findView(byId(id)?.key)?.generated
  function syncView() {
    if (viewUpdate || disposed) return
    // A slot update restores all live DSH views. Wait for DSH to finish
    // releasing the previous binding before asking it to restore them.
    viewUpdate = requestAnimationFrame(() => {
      viewUpdate = undefined
      if (disposed) return
      const needed = needsView(mainSession(ctx))
      if (needed && !releaseView) releaseView = registerView(ctx, React, viewApi)
      if (!needed && releaseView) { releaseView(); releaseView = undefined }
    })
  }
  function sync() {
    if (disposed) return
    const previous = current
    current = mainSession(ctx)
    const item = current && opened(current)
    if (current !== previous) {
      header.sync()
      if (previous) {
        const at = trail.indexOf(previous)
        if (at !== -1) trail.splice(at, 1)
        trail.unshift(previous)
        trail.length = Math.min(trail.length, 24)
      }
      if (selecting && selecting.id!==current) choose(null)
      if (pending && current !== pending.origin) clearDraft()
      if (panels.get(previous)?.layout) publish(previous,{layout:undefined,firstChat:false})
      for (const f of subscribers) f()
      if (hasPreview(current) || activePage()) showPanel(item,false)
    }
    if (needsView(current) !== Boolean(releaseView)) syncView()
    const busy = Boolean(current && ctx.sessions.list.getSnapshot().byId[current]?.running)
    if (watcher && (!item?.file || watcher.id !== current)) { watcher.stop(); watcher = undefined }
    if (item?.file && !watcher) {
      watcher = watch(item)
      if (item.file !== 'component.html') attempt(bindConversion)(ctx, item)
    }
    if (running && !busy && watcher) watcher.later()
    running = busy
    redraw()
    syncDirectory()
  }

  let queued = false
  const stop = ctx.sessions.list.subscribe(() => {
    if (!queued) {
      queued = true
      queueMicrotask(() => { queued = false; sync() })
    }
  })
  window.addEventListener('click', onClick, true)
  sync()
  void restoreCatalog()
  return () => {
    disposed = true
    cancelAnimationFrame(viewUpdate)
    window.removeEventListener('click', onClick, true)
    stop()
    stopDirectory()
    stopViews()
    header.dispose()
    releaseSettings()
    choose(null)
    delete window[editorKey]
    window.dispatchEvent(new Event('dsh-panel-editor-change'))
    watcher?.stop()
    clearDraft()
    releaseView?.()
    releaseSurface()
    releaseDeletion()
    releaseActions()
    composer.dispose()
    sidebar.dispose()
    clearTimeout(toastTimer)
    status.remove()
    subscribers.clear()
  }
}

window.__ModuleLoader__.load({
  id: ID,
  factory(require) {
    const React = require('react')
    const primitives = require('@deepseek-ai/dsh-client-ui-primitives/client')
    return {
      inject: ['slots', 'sessions', 'conversation', 'uiWorkspace', 'workspaces', 'uiSession', 'uiSession.sessionStatus', 'connection', 'remote', 'locale'],
      apply(ctx) {
        ctx.effect(() => start(ctx, React, primitives), 'component sessions')
      },
    }
  },
})
