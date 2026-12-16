import {installControls,serveFrame,serveSession} from './controls.js'
import {fusionBridge} from './fusion.js'
import {apiOrigins,createFrame} from './frame.js'
import {PAGE_VIEW} from './library.js'
import {deletionCopy} from './catalog.js'
export {apiOrigins}

// The same policy precedes authored HTML in previews and exported packages.
export const sandboxHead = `<!doctype html><meta charset="utf-8">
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
</script>`

export function previewDocument(html,fused=false) {
  return sandboxHead + '<script>;(' + installControls.toString() + ')(' + (fused?'true':'') + ')</script>' + html
}

// DSH keeps its one scrollport, transcript and input. The preview lives
// beside that scrollport, so switching views never detaches the iframe.
// The native Chat tab mounts its aside seat even when no session info is
// open. Follow the active view without replacing tabs or matching captions.
const chat = '.ecs-host:is(:has([data-chat-aside]),[data-draft=chat])'
const split = chat + '[data-side]'
const edge = 24
const chain='M6.5 9.5l3-3M5.4 6.6l-2.5 2.5a2.83 2.83 0 0 0 4 4l2.5-2.5M6.6 5.4l2.5-2.5a2.83 2.83 0 0 1 4 4l-2.5 2.5'
const halfChain='M1 8h5.5M7 11a3 3 0 0 1 0-6h4.5a3 3 0 0 1 0 6Z'
const linkMask=path=>`url("data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'><path d='${path}' fill='none' stroke='black' stroke-width='1.5' stroke-linecap='round'/></svg>") center/contain no-repeat`
const css = `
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
button[data-ecs-workspace] > span::before {content:'组件工作区';font-size:14px}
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
`

const icons = {
  refresh: 'M13.5 2v4H9.5M13.2 6a5.6 5.6 0 1 0 0 4',
  rollback: 'M2 7V3m0 4h4M2 7a6 6 0 1 1 1.5 5M8 5v3l2 1',
}

export function registerDeletion(ctx,React,api,{Modal,Button}) {
  const h = React.createElement
  function ConfirmDeletion() {
    const item = React.useSyncExternalStore(api.subscribe,api.deletion)
    if (!item) return null
    const copy = deletionCopy(item)
    return h(Modal,{open:true,tone:'warning',title:copy.title,
      description:copy.message,closeLabel:'关闭',onClose:api.cancelDelete,
      footer:h(React.Fragment,null,
        h(Button,{variant:'outline','data-modal-autofocus':'',disabled:item.busy,onClick:api.cancelDelete},'取消'),
        h(Button,{variant:'primary',style:{background:'#c73539',color:'white'},disabled:item.busy,onClick:api.confirmDelete},
          item.busy?copy.busy:copy.confirm)),
    },item.error && h('div',{role:'alert',style:{fontSize:13,color:'var(--dsw-alias-label-error, #df5656)'}},item.error))
  }
  return ctx.slots.inject('shell.overlay',()=>ctx.slots.register({
    name:'shell.overlay',id:'component-sessions.confirm-deletion',
  },ConfirmDeletion))
}

function removalItems(api,h) {
  return api.grants().map(({key,label,linked})=>({
    id:'remove:'+key,key,
    label:linked ? h('span',{title:linked},'从本会话移除「',
      h('span',{className:'ecs-fused-name','data-ecs-linked':linked,title:linked},label),'」')
      : '从本会话移除「'+label+'」',
  }))
}

// The native tab API accepts plain text only. Keep labels intact for
// keyboard navigation, Ctrl+click and the host's own view matching.
function markLinkedTabs(members) {
  const strip=document.querySelector('[data-conversation-tabs]')
  const linked=new Map(members.filter(m=>m.linked || m.child).map(m=>[m.tabLabel,m]))
  if (!strip || !linked.size) return
  function sync() {
    for (const tab of strip.querySelectorAll('[role=tab]')) {
      const member=linked.get(tab.textContent.trim())
      const previous=tab.dataset.ecsLinked || tab.dataset.ecsChild
      if (previous && tab.title===previous) tab.removeAttribute('title')
      delete tab.dataset.ecsLinked
      delete tab.dataset.ecsChild
      delete tab.dataset.ecsChildKey
      if (member?.child) tab.dataset.ecsChildKey=member.key
      if (member?.linked) tab.dataset.ecsLinked=tab.title=member.linked
      else if (member?.child) tab.dataset.ecsChild=tab.title=member.child
    }
  }
  sync()
  const observer=new MutationObserver(sync)
  observer.observe(strip,{childList:true,subtree:true,characterData:true})
  return ()=>{observer.disconnect();linked.clear();sync()}
}

// Add actions to the host's own "…" menu. No permanent component tab
// is needed for unrelated sessions.
export function registerActions(ctx, React, MenuItemButton, api) {
  const h = React.createElement
  function Rows({onDismiss}) {
    const id = api.current()
    if (!id) return null
    const item = api.snapshot(id)
    function action(name, label, path = 'M2 2h12v12H2zM2 6h12M6 6v8', key) {
      return h(MenuItemButton, {
        key:key || name,
        onSelect() { onDismiss(); api[name](id,key) },
        icon:h('svg', {viewBox:'0 0 16 16', width:16, height:16, fill:'none', stroke:'currentColor',
          strokeWidth:1.25, strokeLinejoin:'round',strokeLinecap:'round','aria-hidden':true}, h('path',{d:path})),
      }, label)
    }
    if (!item || item.project) return h(React.Fragment,null,
      item ? action('develop','开发组件') : action('convert','将此会话变成组件'),
      removalItems(api,h).map(row=>action('removeUse',row.label,undefined,row.key)))
    if (item.closed || item.archived) return action('open','重新打开组件')
    if (item.packageName && item.dedicated) return action('releasePage','解除管理「'+item.label+'」')
    if (item.packageName) return action('applyPlugin', '检查并准备应用')
    return h(React.Fragment, null,
      item.html && !api.showing(id) && action('open', '打开组件'),
      item.html && !item.imported && !item.installing && !api.standaloneVisible(item.key) && action('install','安装为独立插件'),
      item.html && action('download','导出插件包','M8 1v9m-4-4 4 4 4-4M2 10v4h12v-4'),
      action('refresh', '刷新组件', icons.refresh),
      item.canRollback && action('rollback', item.past ? '返回当前版本' : '预览上一版', icons.rollback))
  }
  return ctx.slots.inject('conversation.session.header.views.actions', () => ctx.slots.register({
    name:'conversation.session.header.views.actions', id:'component-session', order:10,
  }, Rows))
}

export function registerView(ctx, React, api, id='ensoul-component') {
  // Only a marker in the active slot. The stable surrounding frame owns the
  // actual component even while another DSH view is selected.
  return ctx.slots.inject('conversation.view', () => ctx.slots.register({
    name: 'conversation.view', id, order: 5, label: '组件',
  }, function ComponentView({sessionId}) {
    // On first open DSH briefly renders Chat while registering this tab.
    // Enable the side layout only after the user has reached the component.
    React.useLayoutEffect(()=>{ api.shown(sessionId) },[sessionId])
    return React.createElement('span',{className:'ecs-marker',hidden:true})
  }))
}

export function registerSurface(ctx, React, api, {Modal,Button,Menu}) {
  const h = React.createElement
  const subscribe = listener => api.subscribe(listener)
  const useItem = id => React.useSyncExternalStore(subscribe, () => api.snapshot(id))
  const style = document.createElement('style')
  style.textContent = css
  document.head.append(style)
  function ProjectMenu({item}) {
    const anchorRef=React.useRef(null)
    const [open,setOpen]=React.useState(false)
    const removals=removalItems(api,h)
    return h(React.Fragment,null,
      h('button',{type:'button',style:{flex:'none'},ref:anchorRef,'aria-label':'组件操作',
        'aria-haspopup':'menu','aria-expanded':open,onClick:()=>setOpen(!open)},'…'),
      h(Menu,{anchor:null,anchorRef,open,portal:true,side:'bottom',onClose:()=>setOpen(false),
        items:[{id:'develop',label:'开发组件'},...removals],
        onSelect:id=>{
          setOpen(false)
          if (id==='develop') api.develop(item.sessionId)
          else api.removeUse(item.sessionId,removals.find(row=>row.id===id)?.key)
        }}))
  }
  function Toolbar({item}) {
    const {sessionId,side} = item
    const fullChat = item.layout === 'full'
    function button(label,path,onClick,caption) {
      return h('button',{className:'ecs-chat-action',type:'button',title:label,'aria-label':label,
        onClick},h('svg',{viewBox:'0 0 20 20',width:16,height:16,
          strokeWidth:1.5,stroke:'currentColor',fill:'none',strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},
          h('path',{d:path})),caption)
    }
    return h('div',{className:'ecs-chat-tools',role:'group','aria-label':'对话布局'},
      button(fullChat?'还原侧边对话':'铺满对话',
        fullChat ? 'M3 7h4V3m6 0v4h4M3 13h4v4m6 0v-4h4' : 'M3 7V3h4m6 0h4v4M3 13v4h4m6 0h4v-4',
        ()=>api.expand(sessionId),fullChat?'还原侧边对话':'铺满'),
      !fullChat && button(side==='right'?'将对话移到左侧':'将对话移到右侧',
        'M3 7h14l-3-3M17 13H3l3 3',()=>api.flip(sessionId)),
      button('收起侧边对话',side==='right'?'M12 4l6 6-6 6M6 4v12':'M8 4l-6 6 6 6M14 4v12',
        ()=>api.closeChat(sessionId)))
  }
  function Handle({item}) {
    const left = item.side!=='right'
    const drag = React.useRef(null)
    const handle = React.useRef(null)
    function snap(width,total) {
      return width<=edge ? 0 : width>=total-edge ? total : Math.round(width)
    }
    function commit(width,total) {
      const next = snap(width,total)
      if (next===0) api.closeChat(item.sessionId)
      else if (next===total) api.expand(item.sessionId)
      else api.resize(item.sessionId,next)
    }
    // Preview the drag in CSS. Only a release in the middle replaces the
    // preferred split width, so either edge can restore the previous split.
    function clear() {
      const state = drag.current
      if (!state) return
      drag.current = null
      state.host.style.removeProperty('--ecs-drag-width')
      delete state.el.dataset.active
    }
    function move(e,finish) {
      const state = drag.current
      if (!state || state.pointer!==e.pointerId) return
      const {host,rect,start,width} = state
      const next = width + (left?1:-1)*(e.clientX-start)
      if (!finish) {
        host.style.setProperty('--ecs-drag-width',snap(next,rect.width)+'px')
      } else {
        clear()
        if (Math.abs(e.clientX-start)>1) commit(next,rect.width)
      }
    }
    React.useLayoutEffect(()=>{
      const el = handle.current
      const host = el.closest('.ecs-host')
      const pane = host.querySelector('.ecs-conversation')
      const observer = new ResizeObserver(()=>{
        el.setAttribute('aria-valuemax',String(host.clientWidth))
        el.setAttribute('aria-valuenow',String(pane.clientWidth))
        el.setAttribute('aria-valuetext',pane.clientWidth+' px')
      })
      observer.observe(pane)
      observer.observe(host)
      return ()=>{observer.disconnect();clear()}
    },[left])
    return h('div',{ref:handle,className:'ecs-separator',role:'separator',tabIndex:0,
      'aria-label':'调整对话宽度','aria-orientation':'vertical','aria-valuemin':0,
      title:'拖到两端铺满或收起对话，双击恢复默认宽度',
      onPointerDown(e) {
        if (e.button!==0 || drag.current) return
        const el = e.currentTarget
        const host = el.closest('.ecs-host')
        drag.current = {el,host,rect:host.getBoundingClientRect(),pointer:e.pointerId,
          start:e.clientX,width:host.querySelector('.ecs-conversation').getBoundingClientRect().width}
        el.setPointerCapture(e.pointerId)
        el.dataset.active=''
        e.preventDefault()
      },
      onLostPointerCapture:clear,
      onPointerCancel:clear,
      onPointerMove:e=>move(e,false),
      onPointerUp:e=>move(e,true),
      onDoubleClick:()=>api.resize(item.sessionId,420),
      onKeyDown(e) {
        if (!['ArrowRight','ArrowLeft','Home','End'].includes(e.key)) return
        e.preventDefault()
        const host = e.currentTarget.closest('.ecs-host')
        const width = host.querySelector('.ecs-conversation').clientWidth
        const delta = (e.key==='ArrowRight'?20:-20)*(left?1:-1)
        commit(e.key==='Home'?0:e.key==='End'?host.clientWidth:width+delta,host.clientWidth)
      },
    })
  }
  const Frame=createFrame(React,ctx,previewDocument(''),apiOrigins)
  const PairedFrame=createFrame(React,ctx,previewDocument('',true),apiOrigins)
  function Preview({item}) {
    return h('section',{className:'ecs-component','aria-label':'组件'},
      item.past && h('button',{type:'button',className:'ecs-past',onClick:()=>api.rollback(item.sessionId)},
        '正在预览上一版 · 返回当前版本'),
      item.error && h('div',{role:'alert'},item.error),
      h(Frame,{title:item.label || '组件预览',panelKey:item.key,sessionId:item.sessionId,html:item.html,
        route:'/component-sessions',serve:serveFrame,readOnly:item.past,project:item.project}),
      item.layout==='side' && h(Handle,{item}))
  }
  // Render the original page once using DSH's session scope and the
  // provider's injection, store and locale. Layout changes never remount it.
  const slot='component-sessions.active-page'
  function PluginPage({entry,renderSlot,componentScope,dshComponent}) {
    const root=React.useRef(null)
    const gallery=entry.module==='dsh-image-gen' && entry.options.id==='gallery'
    React.useLayoutEffect(()=>{
      if (!gallery) return
      // The gallery persists one checkbox across every instance. Set the
      // native filter on each mount and restore its preference on exit.
      const key='dsh-ig-only-current-workspace'
      let initial,changed=false
      try {initial=localStorage.getItem(key)} catch {}
      const project=componentScope.mode==='workspace'
      let previous
      const apply=()=>{
        const box=root.current?.querySelector('input.dsh-ig-workspace-checkbox')
        if (!box || previous===box) return
        previous=box
        if (box.checked!==project) { box.click(); changed=true }
        if (project) box.disabled=true
      }
      const observer=new MutationObserver(apply)
      observer.observe(root.current,{childList:true,subtree:true})
      apply()
      return ()=>{
        observer.disconnect()
        if (!changed || initial===undefined) return
        try {
          if (localStorage.getItem(key)!==String(project)) return
          if (initial===null) localStorage.removeItem(key)
          else localStorage.setItem(key,initial)
        } catch {}
      }
    },[gallery,componentScope])
    React.useLayoutEffect(()=>ctx.slots.register({
      name:slot,id:entry.options.id,store:entry.store,inject:entry.inject,locale:entry.locale,
    },function ScopedView(props) {
      return h(entry.component,{...props,componentScope,dshComponent,
        ...(gallery && !props.useWorkspaces ? {useWorkspaces:selector=>selector(ctx.workspaces.list.getSnapshot())} : {})})
    }),[entry,componentScope,dshComponent])
    return h('div',{className:'ecs-plugin-page',ref:root},renderSlot(slot,{}, {only:entry.options.id}))
  }
  function Fusion({group,item,renderSlot,scope}) {
    const bridge=React.useMemo(()=>fusionBridge(group.members,group.plan),[group.members,group.plan])
    const active=React.useRef(group.active)
    active.current=group.active
    React.useEffect(()=>{
      const controller=new AbortController()
      const activation={key:group.owner,members:group.members.map(m=>m.key),project:!!item.project}
      const stop=serveSession(ctx,item.sessionId,activation,controller,input=>bridge.execute(input,active.current))
      return ()=>{stop();bridge.dispose()}
    },[bridge,item.sessionId])
    return group.members.map(m=>{
      const hidden=m.key!==group.active
      const own=m.key===group.owner
      return h('section',{className:'ecs-component',key:m.key,'aria-label':m.label,
        'data-inactive':hidden?'':undefined,'aria-hidden':hidden || undefined,inert:hidden || undefined},
        m.entry ? h(PluginPage,{entry:m.entry,renderSlot,componentScope:scope,dshComponent:bridge.api(m.key)})
          : h(PairedFrame,{key:own ? item.version : m.key,title:m.label,panelKey:m.key,owner:group.owner,
              sessionId:item.sessionId,html:own?item.html:m.html,route:'/component-sessions',
              serve:bridge.serve(m.key),project:!!item.project}),
        !hidden && item.layout==='side' && h(Handle,{item}))
    })
  }
  function Surface({children,hero,renderSlot}) {
    const host = React.useRef(null)
    const [main,setMain] = React.useState(false)
    React.useLayoutEffect(()=>{
      setMain(host.current.closest('[data-conversation-variant]')?.dataset.conversationVariant==='main')
    },[])
    const sessionId = React.useSyncExternalStore(subscribe,api.current)
    const selecting = React.useSyncExternalStore(subscribe,api.selecting)
    const saved = useItem(sessionId)
    const entry = React.useSyncExternalStore(subscribe,api.page)
    const first = React.useSyncExternalStore(subscribe,api.first)
    const item = first || saved
    const currentGroup=React.useSyncExternalStore(subscribe,api.group)
    const group=!first && currentGroup?.sessionId===sessionId && currentGroup?.owner===item?.key ? currentGroup : null
    React.useLayoutEffect(()=>main && group && !hero ? markLinkedTabs(group.tabs) : undefined,[main,group?.tabs,hero])
    const scope=React.useMemo(()=>item?.project ? {mode:'workspace',id:item.scope,label:item.workspaceLabel} :
      {mode:'library'},[item?.project,item?.scope,item?.workspaceLabel])
    const ready = main && item && (entry || item.html) && !item.archived && !item.closed
    const initial = ready && first && entry
    const blank = ready && hero && (initial || item.project || item.dedicated)
    const side = ready && item.layout==='side' ? item.side || 'left' : undefined
    return h(React.Fragment,null,
      blank && h('div',{className:'ecs-page-tabs',role:'tablist'},
        h('button',{type:'button',role:'tab','aria-selected':!!item.chat,onClick:()=>api.openChat(sessionId)},'对话'),
        item.project || group ? api.uses().map(tab=>h('button',{key:tab.key,type:'button',role:'tab',
          'data-ecs-linked':tab.linked,'data-ecs-child':tab.child,title:tab.linked || tab.child,
          'data-ecs-child-key':tab.child ? tab.key : undefined,
          'aria-selected':!item.chat && tab.key===(group?.active || item.key),
          onClick:()=>tab.key===(group?.active || item.key)?api.closeChat(sessionId):api.use(sessionId,tab.key,false)},tab.label))
          : h('button',{type:'button',role:'tab','aria-selected':!item.chat,onClick:()=>api.closeChat(sessionId)},item.label),
        item.project && h(ProjectMenu,{item})),
      h('div',{className:'ecs-host',ref:host,'data-side':side,'data-ready':ready?'':undefined,
      'data-page':main && entry?'':undefined,'data-first':initial?'':undefined,'data-draft':blank?(item.chat?'chat':'page'):undefined,
      'data-project':ready && (item.project || item.dedicated)?'':undefined,
      style:{'--ecs-width':(item?.width||420)+'px'}},
      h('div',{className:'ecs-conversation'},ready && item.layout && h(Toolbar,{item}), children,
        initial && h(api.form())),
      ready && (group ? h(Fusion,{group,item,renderSlot,scope,key:sessionId+':'+item.key})
        : entry ? h('section',{className:'ecs-component','aria-label':'组件',key:sessionId+':'+item.key},
        h(PluginPage,{entry,renderSlot,componentScope:scope}),item.layout==='side' && h(Handle,{item}))
        : h(Preview,{key:sessionId+':'+item.key+':'+item.version+':'+Boolean(item.past),item})),
      main && selecting && selecting===sessionId && h(Modal,{
        open:true,title:'将这个会话移入组件列表？',closeLabel:'取消',onClose:()=>api.choose(null),
        description:'移入后，后续修改会写入独立目录。留在原工作区，组件文件会保存在当前项目。两种方式都会保留对话历史和原项目文件。',
        footer:h(React.Fragment,null,
          h(Button,{'data-modal-autofocus':'',onClick:()=>api.choose(null)},'取消'),
          h(Button,{variant:'outline',onClick:()=>api.choose('local')},'留在原工作区'),
          h(Button,{variant:'primary',onClick:()=>api.choose('move')},'移入组件列表')),
      })))
  }
  const disposePage=registerView(ctx,React,api,PAGE_VIEW)
  const disposeSurface = ctx.slots.inject('conversation.hero.frame',()=>ctx.slots.register({
    name:'conversation.hero.frame',id:'component-surface',
    children:{[slot]:{kind:'list',scope:'session'}},
  },Surface))
  return ()=>{disposeSurface(); disposePage(); style.remove()}
}
