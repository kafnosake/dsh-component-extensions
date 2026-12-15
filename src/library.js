import {marketKey} from './model.js'

// DSH selects a lightweight marker while the plugin page stays mounted next
// to the conversation. Only the real page label is ever shown to the user.
export const PAGE_VIEW='component-sessions.page'

export function panelName(key) {
  if (!/^[a-f0-9]{16}$/.test(key)) throw Error('组件编号无效。')
  return 'dsh-panel-' + key
}

export function discoverViews(entries) {
  const views = []
  for (const {module,options} of entries) {
    const id = options?.id
    if (!id || typeof module !== 'string' || !module || module.startsWith('@deepseek-ai/') ||
        module === 'dsh-component-sessions') continue
    let label
    try { label = typeof options.label === 'function' ? options.label() : options.label } catch { continue }
    const entry = {module,id,slot:'conversation.view',label:String(label || id)}
    const match = /^dsh-(library|panel)-([a-f0-9]{16})$/.exec(id)
    if (match && module === panelName(match[2])) {
      entry.key = match[2]
      entry.generated = true
      entry.automatic = match[1] === 'library'
    } else entry.key = marketKey(entry)
    views.push(entry)
  }
  return views
}

// A local choice overrides a package's default across reloads and updates.
export function isManaged(item, rules) {
  return rules[item.key] === 'archived' || (rules[item.key] ?? (item.sessionId ? !item.workspaceOnly : Boolean(item.automatic)))
}

export function withDeclarations(views,definitions) {
  return views.map(view=>{
    const meta = definitions.find(d=>d.module===view.module && d.view===view.id)
    return meta ? {...view,automatic:meta.library===true,...(meta.session==='dedicated'?{dedicated:true}:{}),icon:meta.icon,...(meta.tools?.length?{tools:meta.tools}:{})} : view
  })
}

function excludedViews(rows,ownerKey,granted) {
  const dedicated=rows.some(row=>row.key===ownerKey && row.managed && row.dedicated)
  return rows.filter(row=>(row.managed || dedicated) && row.key!==ownerKey && !granted.has(row.key) &&
    row.id!=='chat' && row.id!=='trajectory')
}

// DSH builds both the tabs and the More menu from this snapshot. Keep its
// original entries and order, including changes made by DSH during a reload.
// Do not touch pin preferences or unregister the underlying view providers.
export function viewRoster(source,registered) {
  let original=source.getSnapshot()
  let published=original
  let hidden=new Set()
  let active,pageId,paired
  function update() {
    const current=source.getSnapshot()
    if (current!==published) original=current
    const next=original.filter(tab=>tab.id!==PAGE_VIEW && !hidden.has(tab.id))
    if (paired && next[0]?.id==='chat') {
      let at=1
      for (const id of paired) {
        const i=next.findIndex(tab=>tab.id===id)
        if (i>0) next.splice(at++,0,...next.splice(i,1))
      }
    }
    const index=pageId ? next.findIndex(tab=>tab.id===pageId) : -1
    if (index>=0) next[index]={...next[index],id:PAGE_VIEW}
    // Give the current page the first available position after Chat.
    const position=index>=0 ? index : active && next.findIndex(tab=>tab.id===active)
    if (!paired && position>1 && next[0]?.id==='chat') next.splice(1,0,...next.splice(position,1))
    if (current.length===next.length && next.every((tab,i)=>tab.id===current[i].id && tab.label===current[i].label)) {
      published=current
      return
    }
    published=next
    source.set(next)
  }
  const stop=source.subscribe(()=>{
    if (source.getSnapshot()!==published) update()
  })
  function sync(rows,ownerKey,page,granted=new Set(),members) {
    paired=members
    // If the removed plugin was already invisible DSH may skip publishing
    // a new snapshot. Do not bring a removed view back on release.
    const live=registered()
    original=original.filter(tab=>live.has(tab.id))
    pageId=live.has(PAGE_VIEW) ? page : undefined
    active=ownerKey && rows.find(row=>row.managed && row.key===ownerKey)?.id
    hidden=new Set(excludedViews(rows,ownerKey,granted).map(row=>row.id))
    update()
  }
  return {sync,route:id=>pageId && pageId===id ? PAGE_VIEW : id,dispose(){stop();sync([])}}
}

// At very small widths DSH can still put the active tab into More. Use the
// native menu renderer with only non-library entries. The original slot and
// its navigation actions remain live and return on plugin disposal.
function filterMore(ctx,React,rows,grants,ownerKey) {
  const name='conversation.session.header.views.actions'
  const id='entry-customization'
  return ctx.slots.inject(name,()=>{
    let original,dispose
    function sync() {
      const native=ctx.slots.entries(name).find(entry=>entry.options.id===id &&
        entry.module==='@deepseek-ai/dsh-client-ui-entry-customization')
      if (native===original) return
      original=native
      dispose?.()
      dispose=undefined
      if (!native) return
      const priority=(native.options.priority ?? 0)-1
      if (ctx.slots.entries(name).some(e=>e.options.id===id && e.options.priority===priority)) return
      dispose=ctx.slots.register({name,id,priority,locale:native.locale,inject:native.inject},function Menu(props) {
        const visible=grants()
        const managed=new Set(excludedViews(rows(),ownerKey(),visible).map(row=>row.id))
        const entries=props.entries.filter(entry=>!managed.has(entry.id) && entry.id!=='ensoul-component' && entry.id!==PAGE_VIEW)
        return React.createElement(native.component,{...props,entries})
      })
    }
    sync()
    const stop=ctx.slots.subscribe(name,sync)
    return ()=>{stop();dispose?.()}
  })
}

export function connectHeader(ctx,React,rows,ownerKey,page,grants=()=>new Set(),members=()=>undefined) {
  const selectors = new Map()
  const releaseMenu=filterMore(ctx,React,rows,grants,ownerKey)
  let roster
  const release = ctx.slots.inject('conversation.session.header.actions',()=>{
    const header = ctx.slots.entriesOfSlot?.('conversation.session.header')?.[0]
    if (!header?.store || !header.inject || !header.module?.startsWith('@deepseek-ai/')) return
    const face = header.inject()
    const source=face?.hooks?.conversationViews
    if (!face?.selectView) return
    if (source?.getSnapshot && source.subscribe && source.set) {
      roster=viewRoster(source,()=>new Set(ctx.slots.entries('conversation.view').map(v=>v.options.id)))
      roster.sync(rows(),ownerKey(),page()?.options.id,grants(),members())
    }
    // Share the session's already mounted conversation store. No duplicate
    // header, additional controls, or global changes to DSH slot registrations.
    const unregister = ctx.slots.register({
      name:'conversation.session.header.actions',id:'component-sessions.view-selector',store:header.store,
    },function ViewSelector({sessionId,actions}) {
      React.useLayoutEffect(()=>{
        if (!actions?.setView) return
        const select = header.inject(sessionId,actions).selectView
        selectors.set(sessionId,select)
        return ()=>{ if (selectors.get(sessionId)===select) selectors.delete(sessionId) }
      },[sessionId,actions])
      return null
    })
    return ()=>{ roster?.dispose(); roster=undefined; selectors.clear(); unregister() }
  })
  return {
    sync(){ roster?.sync(rows(),ownerKey(),page()?.options.id,grants(),members()) },
    select(sessionId,id){
      const select = selectors.get(sessionId)
      if (!select || !id) return false
      select(roster?.route(id) || id)
      return true
    },
    dispose(){releaseMenu();release()},
  }
}
