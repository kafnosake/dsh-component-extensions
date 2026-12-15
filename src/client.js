import { resolveEntry } from './targets.js'
import { mountSidebar } from './sidebar.js'
import { componentRoot, editorSpaces, pendingLabel, requestSnapshot, retireWorkspace, setComponentState, sidebarVisibility, workspaceRows } from './catalog.js'
import { mountComposer } from './composer.js'
import { registerActions, registerView, registerSurface, registerDeletion } from './view.js'
import { connectHeader, discoverViews, isManaged, panelName, withDeclarations } from './library.js'
import { registerSettings } from './settings.js'
import { iconFromHtml } from './icons.js'
import { defaultProject, dropTarget, filterPickers, projectView, routeNewSession, sessionForDrop } from './project-use.js'
import { viewForTool } from './tool-views.js'
import { checkFusion, fusionPlan } from './fusion-plan.js'
import {
  STORE, SESSION_USE, readLibrary, newKey, destination, marketKey, packageFor, createSession,
  nextLabel, bindConversion, prepare, submitFirst, mainSession, readHtml,
} from './model.js'

const ID = 'dsh-component-sessions'
const COMPONENT_ACTIVITY = ID + '.active'

function start(ctx, React, primitives) {
  const {MenuItemButton,Button} = primitives
  const sessionStatus = ctx.uiSession.sessionStatus
  // An open component is real view activity, even before the first prompt.
  // Register a non-tab target; activate it only where the panel is opened.
  // DSH keeps its blank bit, transcript, and the normal New Session flow.
  const conversation=ctx.get('uiConversation')
  const releaseActivity=conversation?.views?.register?.({
    target:COMPONENT_ACTIVITY,
    create:()=>({empty:false,replace:()=>true,apply:()=>true}),
    isActive:visible=>visible===true,
  })
  function activatePanel(id) {
    if (!releaseActivity || !ctx.sessions.list.getSnapshot().byId[id]?.blank) return false
    const binding=ctx.sessions.binding(id)
    if (!binding) return false
    conversation.binding(binding).activate(COMPONENT_ACTIVITY)
    return true
  }
  const library = readLibrary(localStorage)
  const visibility=sidebarVisibility(library,save,async(key,hidden)=>{
    try { await request('setHidden',{key,hidden}) }
    catch { throw Error('显示设置已保存在本机，稍后会再尝试同步。') }
  })
  const subscribers = new Set()
  const panels = new Map()
  const drafts = new Map()
  let selecting, deletion = null, views = [], rows = [], rules = {}, catalogReady = false
  const publishing = new Map()
  const settingsListeners = new Set()
  const managed = item=>isManaged(item,rules)
  const findView = key=>views.find(v=>v.key===key)
  let grants,project=null,hiddenRows=[],hiddenSpaces=new Set(),useVersion=0
  let links=[],group=null,groupVersion=0,groupSignature=''
  const selection=new Map()
  const observing=new Set()
  const pickerListeners=new Set()
  const stopPickers=filterPickers(ctx,React,fn=>{pickerListeners.add(fn);return ()=>pickerListeners.delete(fn)},()=>hiddenSpaces)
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
    return item && !item.closed && !item.archived && (!item.packageName || managed(item)) ? item : undefined
  }
  let hostHome
  const getRoot = () => componentRoot(library.root, hostHome || ctx.connection.home)
  const trail = []
  const stopNewSession=routeNewSession(ctx.uiWorkspace,()=>defaultProject(
    ctx.workspaces.list.getSnapshot().items,ctx.sessions.list.getSnapshot().byId,mainSession(ctx),hiddenSpaces,trail))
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
    sidebar.update([...items,...available], current,new Set(library.hidden))
  }
  function syncDirectory() {
    if (disposed) return
    const items=library.items.filter(managed)
    const spaces=ctx.workspaces.list.getSnapshot().items
    hiddenRows=workspaceRows(items,spaces,ctx.sessions.list.getSnapshot().byId)
    sidebar.setWorkspaceRows(hiddenRows)
    const ids=editorSpaces(items,spaces)
    if (hiddenSpaces.size!==ids.length || ids.some(id=>!hiddenSpaces.has(id))) {
      hiddenSpaces=new Set(ids)
      for (const f of pickerListeners) f()
    }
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
    if (project && project.sessionId===current && !project.html) return pageEntry(project)
    const item=opened(current)
    return item?.packageName && managed(item) ? pageEntry(item) : null
  }
  function notify() {
    for (const f of subscribers) f()
  }
  const header = connectHeader(ctx,React,()=>rows,()=>
    pending && pending.origin===current ? pending.item.key : project?.key || opened(current)?.key,
    ()=>group ? {options:{id:group.tabs.find(m=>m.key===group.active).id}} : activePage(),permitted,
    ()=>group?.tabs.map(m=>m.id))
  function canUse(key) {
    const view=findView(key)
    return projectView(view,byKey(key),rules) && (view.generated || !!pageEntry(view))
  }
  function grantsHere() {
    return new Set((grants || []).filter(([id,key])=>id===current && !byId(id) && canUse(key)).map(([,key])=>key))
  }
  const labelFor=key=>byKey(key)?.label || findView(key)?.label
  function fusionHint(key) {
    const names=links.filter(([owner])=>owner===key).map(([,guest])=>labelFor(guest)).filter(Boolean)
    return names.length ? '已融合「'+names.join('」、「')+'」' : undefined
  }
  const grantUse=(sessionId,key)=>request('grant',{sessionId,key,enabled:true,label:labelFor(key)})
  function permitted() {
    const allowed=grantsHere()
    if (group && group.sessionId===current) for (const m of group.tabs) allowed.add(m.key)
    return allowed
  }
  function connections(owner) {
    return links.filter(([target])=>target===owner).map(([,key])=>({
      owner,key,label:labelFor(key) || '已停用的组件',
    }))
  }
  // Older hosts also return version 2 and grants, but have no workspace
  // scoping or fusion RPC. Never grant an unscoped view or mint a partial
  // project session. Recheck after a host-only reload on the next gesture.
  function loadAccess(snapshot) {
    links=Array.isArray(snapshot.links) ? snapshot.links : []
    grants=Array.isArray(snapshot.links) && Array.isArray(snapshot.grants) ? snapshot.grants : undefined
  }
  async function requireAccess() {
    if (grants) return
    loadAccess(await request('snapshot'))
    if (!grants) throw Error('组件扩展后台仍是旧版。请完全退出并重新打开 DSH，再拖入组件。')
  }
  async function fuse(owner,key,enabled) {
    if (enabled && (!canUse(owner) || !canUse(key) || owner===key)) return
    await requireAccess()
    if (disposed) return
    if (enabled) checkFusion(links,owner,key)
    const label=byKey(key)?.label || findView(key)?.label
    links=await request('fusion',{owner,key,enabled,label})
    if (disposed) return
    syncGroup()
    header.sync()
    notify()
    if (enabled) await openComponent(owner)
  }
  function syncGroup() {
    const base=!pending && (project || (opened(current) && panels.get(current)))
    const direct=base?.project ? grantsHere() : undefined
    const plan=base && !base.past && canUse(base.key) && (base.html || !base.file) && (!direct || direct.has(base.key))
      ? fusionPlan(links,base.key,direct,canUse) : null
    const signature=plan?.keys.length>1 ? JSON.stringify([current,!!base.project,plan,plan.direct.map(fusionHint)]) : ''
    if (signature===groupSignature) return
    groupSignature=signature
    const tick=++groupVersion
    const previous=group?.sessionId===current && group.owner===base?.key && group.active
    group=null
    if (!signature) return
    const id=current
    const active=plan.tabs.includes(previous) ? previous : base.key
    const load=async key=>{
      const view=findView(key)
      const parents=plan.links.filter(([owner,guest])=>guest===key && plan.direct.includes(owner)).map(([owner])=>labelFor(owner))
      const member={key,id:view.id,label:labelFor(key),tabLabel:view.label,
        linked:plan.direct.includes(key) ? fusionHint(key) : undefined,
        child:parents.length ? '来自「'+parents.join('」、「')+'」 · Ctrl + 单击打开独立会话' : undefined,
        entry:view.generated?null:pageEntry(view)}
      if (view.generated && key!==base.key) {
        const r=await ctx.connection.rpc.call('/'+panelName(key),'read',{},AbortSignal.timeout(6500))
        if (!r.ok || !r.value?.html) throw Error('无法读取「'+member.label+'」。')
        member.html=r.value.html
      }
      return member
    }
    Promise.all(plan.keys.map(load)).then(members=>{
      if (disposed || tick!==groupVersion || mainSession(ctx)!==id) return
      const tabs=members.filter(member=>plan.tabs.includes(member.key))
      group={sessionId:id,owner:base.key,active,members,tabs,plan}
      header.sync()
      notify()
      if (mainRoot(id)?.querySelector('.ecs-marker')) header.select(id,tabs.find(m=>m.key===active).id)
    }).catch(error=>{
      if (tick!==groupVersion) return
      groupSignature=''
      announce(error.message)
    })
  }
  function switchMember(id,key) {
    const member=group?.tabs.find(m=>m.key===key)
    if (!member || current!==id || group.sessionId!==id) return
    ++navigation
    group={...group,active:key}
    if (project && grantsHere().has(key)) selection.set(id,key)
    header.sync()
    updateLayout(id,{chat:false,layout:'side'})
    header.select(id,member.id)
  }
  function forget(key) {
    visibility.forget(key)
    links=links.filter(pair=>!pair.includes(key))
    if (pending?.item.key===key) clearDraft()
    const item=byKey(key)
    if (item && !managed(item) && item.sessionId===current) {
      publish(current,{layout:undefined,chat:false})
      header.select(current,'chat')
    }
    grants=grants?.filter(([,k])=>k!==key)
    for (const [id,k] of selection) if (k===key) selection.delete(id)
    if (project?.key===key) dismissUse()
    syncGroup()
  }
  function dismissUse() {
    ++useVersion
    project=null
    syncGroup()
    header.sync()
    notify()
    if (current) header.select(current,'chat')
  }
  async function displayUse(id,key,chat=true,select=true) {
    if (disposed || current!==id || !grantsHere().has(key) || pending?.sending) return
    clearDraft()
    const tick=++useVersion
    const view=findView(key)
    let html
    if (view.generated) {
      const result=await ctx.connection.rpc.call('/'+panelName(key),'read',{},AbortSignal.timeout(6000))
      if (!result.ok || !result.value?.html) throw Error('不能打开组件，请检查插件是否已启用。')
      html=result.value.html
    }
    const scope=await request('scope',{sessionId:id,key,project:true})
    if (disposed || tick!==useVersion || current!==id || !grantsHere().has(key)) return
    selection.set(id,key)
    const space=ctx.workspaces.list.getSnapshot().items.find(w=>w.sessionIds.includes(id))
    const previous=project?.sessionId===id ? project : null
    project={...view,label:labelFor(key),sessionId:id,project:true,layout:previous?.layout || 'side',chat,html,
      side:previous?.side,width:previous?.width,
      scope,workspaceLabel:space?.title || space?.path?.split(/[\\/]/).pop()}
    syncGroup()
    header.sync()
    activatePanel(id)
    notify()
    window.dispatchEvent(new Event('dsh-panel-editor-change'))
    if (!select) return
    requestAnimationFrame(()=>{
      if (tick!==useVersion || disposed || mainSession(ctx)!==id) return
      header.select(id,chat?'chat':view.id)
    })
  }
  function resolveDrop(row) {
    const target=dropTarget(row,ctx.workspaces.list.getSnapshot(),ctx.sessions.list.getSnapshot().byId,hiddenRows)
    if (target?.workspaceId && hiddenSpaces.has(target.workspaceId)) return null
    return target?.sessionId && byId(target.sessionId) ? null : target
  }
  let dropping=false
  async function dropComponent(key,target) {
    if (dropping || pending?.sending || !canUse(key)) return
    dropping=true
    try {
      if (target.owner) return await fuse(target.owner,key,true)
      await requireAccess()
      if (disposed || !canUse(key)) return
      const id=await sessionForDrop(ctx.sessions,target,grants)
      if (disposed || !id || byId(id) || !canUse(key)) return
      await ctx.sessions.using(id,SESSION_USE,async()=>{
        grants=await grantUse(id,key)
        if (disposed) return
        clearDraft()
        ctx.uiWorkspace.openSession(id)
        for(let i=0;i<90 && !disposed && (mainSession(ctx)!==id || !mainRoot(id));i++)
          await new Promise(resolve=>requestAnimationFrame(resolve))
        if (disposed || mainSession(ctx)!==id) return
        sync()
        await displayUse(id,key)
      })
    } finally { dropping=false }
  }
  // No activation or focus change for an implicit, successful tool use.
  async function autoGrant(id) {
    if (!catalogReady || !grants || !id || byId(id) || disposed) return
    const activity=await request('activity',{sessionId:id})
    const ack=[]
    for (const [tool,call] of activity) {
      const view=viewForTool(views,tool)
      if (!view || !canUse(view.key) || disposed || current!==id || byId(id)) continue
      const marker=JSON.stringify([id,call])
      if (observing.has(marker)) continue
      observing.add(marker)
      try {
        if (!grantsHere().has(view.key)) {
          grants=await grantUse(id,view.key)
          if (!disposed && current===id) {
            syncGroup()
            header.sync()
            restoreGrants()
            notify()
          }
        }
        ack.push([tool,call])
      } finally { observing.delete(marker) }
    }
    // A page refresh must not undo a later "Remove from this session".
    if (ack.length) await request('activity',{sessionId:id,ack})
  }
  // mainView retention is published before DSH finishes opening the
  // conversation. Wait for that binding before requesting its workspace.
  const resumeUse=attempt((id,key,select=true)=>{
    if (disposed || current!==id) return
    const tick=useVersion
    return ctx.sessions.using(id,SESSION_USE,()=>{
      if (tick===useVersion && !pending && !project) return displayUse(id,key,true,select)
    })
  })
  function restoreGrants() {
    if (!catalogReady || !current || dropping || pending || project || selection.has(current)) return
    const blank=ctx.sessions.list.getSnapshot().byId[current]?.blank
    const keys=[...grantsHere()]
    if (!keys.length || (!blank && keys.length<2)) return
    const key=keys.at(-1)
    selection.set(current,key)
    // Recover an existing group without switching away from the user's view.
    resumeUse(current,key,!!blank)
  }
  function updateRows() {
    rows = views.map(v=>{
      const entry = byKey(v.key)
      return {...v,dedicated:entry?.dedicated || v.dedicated,icon:entry?.icon || v.icon,managed:managed(entry || v)}
    })
    if (project && !canUse(project.key)) dismissUse()
    syncGroup()
    header.sync()
    restoreGrants()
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
      if (catalogReady && current) attempt(autoGrant)(current)
    }).catch(()=>{}) // Explicit decisions and ordinary views still work without package metadata.
    updateRows()
    redraw()
    const item = opened(current)
    if (item?.file && panels.get(current)?.html && previous?.id!==findView(item.key)?.id) {
      syncView()
      if (!previous || mainRoot(current)?.querySelector('.ecs-marker')) showPanel(item,false)
    }
  }
  const settingsApi = {
    getRows:()=>rows,
    subscribe(f){ settingsListeners.add(f);return ()=>settingsListeners.delete(f) },
    associate:attempt(async(key,value)=>{
      rules = await request('associate',{key,value})
      if (!value) forget(key)
      const item = byKey(key)
      if (item?.file) {
        publishing.delete(item.sessionId)
        if (value && current===item.sessionId) watcher?.later()
      }
      updateRows()
      redraw()
      syncDirectory()
    }),
  }
  const releaseSettings = registerSettings(ctx,React,Button,settingsApi)
  const startup = new AbortController()
  let syncWarning = false
  async function catalog(method, data) {
    try {
      const result = method === 'snapshot'
        ? await requestSnapshot(ctx.connection.rpc, startup.signal)
        : await ctx.connection.rpc.call('/component-sessions', method, data, AbortSignal.timeout(5000))
      if (!result.ok) throw Error(result.error.message)
      return result.value
    } catch {
      if (!disposed && !syncWarning) {
        syncWarning = true
        announce(method === 'snapshot'
          ? '组件目录未能同步，暂时显示本机缓存。后台就绪后请刷新页面。'
          : '组件目录暂时只保存在本机界面缓存中。')
      }
    }
  }
  async function restoreCatalog() {
    const snapshot = await catalog('snapshot',{})
    const entries = snapshot?.items
    if (!Array.isArray(entries) || disposed) return
    hostHome = snapshot.home
    rules = snapshot.associations || {}
    loadAccess(snapshot)
    visibility.restore(snapshot).catch(error=>announce(error.message))
    library.items = library.items.filter(item=>{
      if (!snapshot.deleted.some(([key,id])=>item.key===key && item.sessionId===id)) return true
      panels.delete(item.sessionId)
      return false
    })
    catalogReady = true
    for (const item of library.items) if (item.archived) {
      if (!entries.some(row=>row.key===item.key) && !library.hidden.includes(item.key)) {
        visibility.set(item.key,true).catch(error=>announce(error.message))
      }
      setComponentState(item,'open')
      publish(item.sessionId,{})
    }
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
    attempt(autoGrant)(current)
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
    if (project?.sessionId===item.sessionId) dismissUse()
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
      forget(key)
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
    canUse,resolveDrop,onDrop:attempt(dropComponent),
    onNew: attempt(createPanel),
    onOpen: attempt(openComponent),connections,onDetach:attempt((owner,key)=>fuse(owner,key,false)),
    onVisibility: attempt(visibility.set),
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
      syncGroup()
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
    syncGroup()
    if (group && group.active!==item.key && group.owner===item.key) {
      group={...group,active:item.key}
      header.sync()
      notify()
    }
    if (item.dedicated) publish(id,{layout:'side',chat:false})
    const tick = ++navigation
    const preview = item.file && panels.get(id)?.html
    const activated = (preview || (item.dedicated && pageEntry(item))) && activatePanel(id)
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
      if ((firstChat || activated) && root.dataset.contentPhase==='hero' && left) {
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
    if (item.unsent) return openComponent(item.key)
    const intent=openIntent
    // The component cache can paint before DSH has its first session list.
    // Join the controller's in-flight refresh before retaining the existing id.
    if (!ctx.sessions.list.getSnapshot().byId[item.sessionId]) {
      await ctx.sessions.refresh()
      if (disposed || intent!==openIntent || byKey(item.key)!==item) return
      if (!ctx.sessions.list.getSnapshot().byId[item.sessionId]) {
        throw Error('未能加载「'+item.label+'」的原会话，请检查 DSH 会话列表后重试。')
      }
    }
    await ctx.sessions.using(item.sessionId, SESSION_USE, async () => {
      if (disposed) return
      if (intent!==openIntent) return
      ctx.uiWorkspace.openSession(item.sessionId)
      for (let n=0;n<120 && (mainSession(ctx)!==item.sessionId || !mainRoot(item.sessionId));n++) {
        if (disposed || intent!==openIntent) return
        await new Promise(resolve=>requestAnimationFrame(resolve))
      }
      if (intent!==openIntent || disposed) return
      if (mainSession(ctx)!==item.sessionId || !mainRoot(item.sessionId)) throw Error('未能切换到组件会话，请重新打开。')
      attach(item)
      sync()
      showPanel(item)
    })
  }
  async function provision(item, dedicated=false) {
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
      Object.assign(item,{cwd,sessionId,unsent:!dedicated})
      attach(item)
      return
    }
    const root = getRoot()
    const cwd = destination(root, item.label, market ? 'plugin-' + newKey() : item.key)
    if (disposed) throw Error('插件已重新加载。')
    const sessionId = await createSession(ctx, cwd, market && !dedicated)
    Object.assign(item, { cwd, root, sessionId, unsent: market && !dedicated })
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
  // Selecting a library entry owns a conversation. Ctrl+click on a raw
  // plugin entry can still prepare a draft without creating anything.
  const launching = new Map()
  let openIntent=0
  async function openComponent(key) {
    if (pending?.sending) throw Error('请等当前消息发送完成。')
    const intent=++openIntent
    clearDraft()
    let item=byKey(key)
    if (!item) {
      const entry=findView(key)
      if (!entry || !canUse(key)) throw Error('组件还未加载，请检查对应插件是否已启用。')
      if (!launching.has(key)) {
        const next={...entry,entryLabel:entry.label,dedicated:true}
        launching.set(key,provision(next,true).then(()=>next).finally(()=>launching.delete(key)))
      }
      item=await launching.get(key)
    }
    if (intent!==openIntent || disposed || !item || !managed(item)) return
    if (item.packageName || item.imported) {
      item.dedicated=true
      item.unsent=false
    }
    await reopen(item)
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
    if (project) dismissUse()
    clearDraft()
    const draft = {origin, item, sending:false, text:drafts.get(item.key)?.text || ''}
    if (pageEntry(item)) draft.panel={...item,sessionId:origin,layout:'side',chat:edit}
    drafts.set(item.key, draft)
    draft.dispose = composer.begin(origin,draft,mainRoot(origin).dataset.contentPhase==='hero')
    pending = draft
    syncGroup()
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
    if (!event.ctrlKey && group && button?.closest('[data-conversation-tabs]')) {
      const member=group.tabs.find(m=>findView(m.key)?.label===button.textContent.trim())
      if (member) {
        event.preventDefault()
        event.stopImmediatePropagation()
        return switchMember(current,member.key)
      }
    }
    if (!event.ctrlKey && button?.closest('[data-conversation-tabs]')) {
      navigation++
      const id = current
      if (id && permitted().size) {
        const entry=resolveEntry(ctx,button)
        const view=entry && views.find(v=>v.id===entry.id && v.module===entry.module)
        if (view && grantsHere().has(view.key) && project?.key!==view.key) {
          event.preventDefault()
          event.stopImmediatePropagation()
          attempt(displayUse)(id,view.key,false)
          return
        }
      }
      if (panels.get(id)?.layout || draftPage()) requestAnimationFrame(()=>{
        if (mainRoot(id)?.querySelector('[data-chat-aside]')) focus(id)
      })
    }
    if (pending && !event.ctrlKey && button?.closest('[data-conversation-tabs]')) {
      const label=button.textContent.trim()
      if (!pending.panel || (!/^(对话|Chat)$/.test(label) && label!==(pending.item.entryLabel || pending.item.label))) clearDraft()
    }
    if (!event.ctrlKey || event.shiftKey || event.altKey || event.metaKey || pending?.sending) return
    const childKey=button?.dataset.ecsChildKey
    if (childKey && group && group.sessionId===current && group.tabs.some(m=>m.child && m.key===childKey)) {
      event.preventDefault()
      event.stopImmediatePropagation()
      return attempt(openComponent)(childKey)
    }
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
        syncGroup()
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
    } else if (project && project.sessionId===id) {
      project={...project,...patch}
      notify()
    } else publish(id,patch)
  }
  const layoutItem=id=>draftPage()?.panel || (project?.sessionId===id && project) || panels.get(id)
  const viewApi = {
    group:()=>group,
    uses:()=>group?.tabs || viewApi.grants(),
    grants:()=>[...grantsHere()].map(key=>({key,label:labelFor(key),linked:fusionHint(key)})),
    use:attempt((id,key)=>group?.tabs.some(m=>m.key===key)?switchMember(id,key):displayUse(id,key,false)),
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
    snapshot(id) {
      if (project?.sessionId===id) return project
      const panel=panels.get(id)
      return panel?.packageName && !managed(panel) ? null : panel || null
    },
    releasePage(id) {
      const item=opened(id)
      if (item?.packageName && item.dedicated) return settingsApi.associate(item.key,false)
    },
    develop: attempt(id=>{
      if (project?.sessionId!==id) return
      return openComponent(group?.active || project.key)
    }),
    removeUse: attempt(async (id,key)=>{
      if (current!==id || !grantsHere().has(key)) return
      grants=await request('grant',{sessionId:id,key,enabled:false})
      if (selection.get(id)===key) selection.delete(id)
      if (disposed || current!==id) return
      if (project?.sessionId===id) {
        const remaining=grantsHere()
        if (!remaining.size) return dismissUse()
        const visible=group?.active || project.key
        const next=remaining.has(visible) ? visible : remaining.has(project.key) ? project.key : [...remaining].at(-1)
        const root=mainRoot(id)
        const chat=!!root?.querySelector('[data-chat-aside],.ecs-host[data-draft=chat]')
        const panel=!!root?.querySelector('.ecs-marker,.ecs-host[data-draft=page]')
        return displayUse(id,next,chat,chat || panel)
      }
      header.sync()
      notify()
    }),
    showing: id => Boolean(mainRoot(id)?.querySelector('.ecs-marker')),
    closeChat(id) {
      if (group?.sessionId===id) return switchMember(id,group.active)
      if (project && project.sessionId===id && !draftPage()) {
        updateLayout(id,{chat:false,layout:'side'})
        header.select(id,project.id)
        return
      }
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
      if ((activePage() || opened(id)?.file || project) && layoutItem(id)?.layout!=='side') updateLayout(id,{layout:'side'})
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
      syncGroup()
      header.sync()
      notify()
    },
  }
  for (const item of library.items) publish(item.sessionId, {})
  const releaseActions = registerActions(ctx, React, MenuItemButton, viewApi)
  const releaseDeletion = registerDeletion(ctx,React,viewApi,primitives)
  const releaseSurface = registerSurface(ctx, React, viewApi, primitives)
  // Native navigation can also select a view without a click (for example,
  // a restored tab). Never fall through to the standalone editor's storage.
  const projectEditors=new Map()
  window[editorKey] = (id,name)=>{
    const key=name.slice(10)
    if (id===current && name.startsWith('dsh-panel-') && (grantsHere().has(key) || group?.tabs.some(m=>m.key===key))) {
      if (!projectEditors.has(key)) projectEditors.set(key,{shown(sessionId) {
        if (group?.tabs.some(m=>m.key===key)) {
          if (group.active!==key) switchMember(sessionId,key)
          else viewApi.shown(sessionId)
        } else if (project?.sessionId===sessionId && project.key===key) viewApi.shown(sessionId)
        else if (!dropping && !pending) attempt(displayUse)(sessionId,key,false)
      }})
      return projectEditors.get(key)
    }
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
      ++useVersion
      project=null
      syncGroup()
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
      if (!dropping && selection.has(current) && !byId(current)) resumeUse(current,selection.get(current))
      if (catalogReady && current) attempt(autoGrant)(current)
    }
    if (needsView(current) !== Boolean(releaseView)) syncView()
    const busy = Boolean(current && ctx.sessions.list.getSnapshot().byId[current]?.running)
    if (watcher && (!item?.file || watcher.id !== current)) { watcher.stop(); watcher = undefined }
    if (item?.file && !watcher) {
      watcher = watch(item)
      if (item.file !== 'component.html') attempt(bindConversion)(ctx, item)
    }
    if (running && !busy && watcher) watcher.later()
    if (running && !busy && current && previous===current) attempt(autoGrant)(current)
    running = busy
    restoreGrants()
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
    startup.abort()
    cancelAnimationFrame(viewUpdate)
    window.removeEventListener('click', onClick, true)
    stop()
    stopDirectory()
    stopNewSession()
    stopPickers()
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
    releaseActivity?.()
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
