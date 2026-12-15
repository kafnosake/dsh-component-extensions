import {isManaged} from './library.js'

// Both hosts use catalog version 2. Only a host with project support returns
// a grants array, even when empty. Check before minting a permanent session.
export async function sessionForDrop(sessions,target,grants) {
  if (!Array.isArray(grants)) throw Error('DSH 组件扩展的后台仍是旧版，请完全退出并重新打开 DSH 后再拖入。')
  return target.sessionId || sessions.create({workspaceId:target.workspaceId})
}

// Only a drag started on our own component row is actionable. No text/URI
// payload and no interpretation of drops from files or other applications.
export function dropTarget(key, spaces, sessions, hidden) {
  if (!key || hidden.includes(key)) return null
  if (key.startsWith('workspace:')) {
    const id=key.slice(10)
    const space=spaces.items.find(w=>w.workspaceId===id)
    return space?.path ? {workspaceId:id} : null
  }
  if (!key.startsWith('session:')) return null
  const id=key.slice(8)
  const row=sessions[id]
  return row && !row.archived && !spaces.archivedSessionIds?.includes(id) && row.origin!=='subagent'
    ? {sessionId:id} : null
}

export function componentDrag(root, canUse, resolve, onDrop) {
  let source,hover
  function highlight(row) {
    if (hover===row) return
    hover?.removeAttribute('data-ecs-drop')
    hover=row
    hover?.setAttribute('data-ecs-drop','')
  }
  function reset() { highlight(); source=undefined }
  function start(event) {
    const button=event.target.closest?.('[data-ecs-source]')
    if (!button || !root.contains(button)) return
    if (!canUse(button.dataset.ecsSource)) return event.preventDefault()
    source=button.dataset.ecsSource
    event.dataTransfer.effectAllowed='copy'
    event.dataTransfer.setData('application/x-dsh-component',source)
    event.stopPropagation()
  }
  function over(event) {
    if (!source) return
    const item=event.target.closest?.('.ecs-item[data-ecs-target]')
    const row=item || event.target.closest?.('[data-sidebar-list-area] [data-row-key]')
    const owner=item?.dataset.ecsTarget
    const target=owner ? (root.contains(item) && owner!==source && canUse(owner) ? {owner} : null)
      : row && resolve(row.dataset.rowKey)
    highlight(target ? row : null)
    if (!target) {
      if (event.type==='drop') reset()
      return
    }
    event.preventDefault()
    event.stopImmediatePropagation()
    event.dataTransfer.dropEffect='copy'
    if (event.type==='drop') {
      const key=source
      reset()
      if (canUse(key)) onDrop(key,target)
    }
  }
  function leave(event) {
    if (hover && (!(event.relatedTarget instanceof Node) || !hover.contains(event.relatedTarget))) highlight()
  }
  const handlers={dragstart:start,dragover:over,dragenter:over,dragleave:leave,drop:over,dragend:reset,blur:reset}
  for (const [name,fn] of Object.entries(handlers)) window.addEventListener(name,fn,name!=='blur')
  return ()=>{
    reset()
    for (const [name,fn] of Object.entries(handlers)) window.removeEventListener(name,fn,name!=='blur')
  }
}

// Keep the original directory picker, search, keyboard controls and create
// flow. Narrow only the snapshot this surface receives, never the registry.
export function projectSpaces(snapshot, hidden) {
  const items=snapshot.items.filter(w=>!hidden.has(w.workspaceId))
  return items.length===snapshot.items.length ? snapshot : {...snapshot,items}
}

// DSH's global New Session normally reuses the current workspace, including
// its blank. A component's editor directory should never be that default.
export function defaultProject(items, sessions, current, hidden, trail) {
  if (!hidden.size) return
  const origin=items.find(w=>w.sessionIds.includes(current))
  if (origin && !hidden.has(origin.workspaceId)) return
  const projects=items.filter(w=>w.path && !hidden.has(w.workspaceId))
  for (const id of trail) {
    const previous=projects.find(w=>w.sessionIds.includes(id))
    if (previous) return previous.workspaceId
  }
  let latest,selected
  for (const w of projects) {
    let time
    for (const id of w.sessionIds) {
      const updated=sessions[id]?.updatedAt
      if (updated!=null && (time==null || updated>time)) time=updated
    }
    time ??= Date.parse(w.createdAt) || 0
    if (!selected || time>latest) { selected=w.workspaceId;latest=time }
  }
  return selected
}

export function routeNewSession(service, fallback) {
  const original=service.startSession
  if (typeof original!=='function' || !Object.isExtensible(service)) return ()=>{}
  const own=Object.getOwnPropertyDescriptor(service,'startSession')
  function start(workspaceId,options) {
    return original.call(this,workspaceId ?? fallback(),options)
  }
  if (!Reflect.set(service,'startSession',start)) return ()=>{}
  return ()=>{
    if (Object.getOwnPropertyDescriptor(service,'startSession')?.value!==start) return
    if (own) Object.defineProperty(service,'startSession',own)
    else delete service.startSession
  }
}

export function filterPickers(ctx, React, subscribe, getHidden) {
  const {slots}=ctx
  function wrap(get,watch) {
    let entry,original,wrapper
    function release() {
      if (entry && entry.component===wrapper) entry.component=original
      entry=undefined
    }
    function sync() {
      const next=get()
      if (entry===next) return
      release()
      if (!next || typeof next.component!=='function' || Object.isFrozen(next)) return
      const Picker=next.component
      function ProjectPicker(props) {
        const hidden=React.useSyncExternalStore(subscribe,getHidden)
        React.useLayoutEffect(()=>{
          const anchor=props.anchorRef?.current
          if (!hidden.has(props.selectedId) || !anchor) return
          anchor.setAttribute('data-ecs-workspace','')
          return ()=>anchor.removeAttribute('data-ecs-workspace')
        },[hidden,props.selectedId,props.anchorRef])
        const snapshot=props.useWorkspaces(s=>s)
        const visible=React.useMemo(()=>projectSpaces(snapshot,hidden),[snapshot,hidden])
        const select=React.useCallback(selector=>selector(visible),[visible])
        return React.createElement(Picker,{...props,useWorkspaces:select})
      }
      // The native entries own child directory-flow slots. Re-registering
      // the parent would orphan those child slots, including "Add workspace".
      next.component=ProjectPicker
      entry=next
      original=Picker
      wrapper=ProjectPicker
    }
    sync()
    const stop=watch(sync)
    return ()=>{stop?.();release()}
  }
  const slot='conversation.hero.workspace'
  const stopHero=wrap(()=>slots.entries(slot).find(e=>e.module==='@deepseek-ai/dsh-client-ui-workspace'),
    fn=>slots.subscribe(slot,fn))
  const stopFactory=wrap(()=>slots.factory?.('workspace.picker'),fn=>slots.subscribeFactory?.('workspace.picker',fn))
  return ()=>{stopHero();stopFactory()}
}

export function projectView(view,owner,rules) {
  return !!view && !owner?.archived && !owner?.removed && rules[view.key]!=='archived' &&
    isManaged(owner || view,rules)
}
