import { componentState, deletionCopy, pendingLabel } from './catalog.js'
import { iconFor } from './icons.js'
import { componentDrag } from './project-use.js'

// DSH 0.3's expanded scrollport places navigation in row 2 and workspaces
// in row 4. Let the intervening spacer grow only while our section is present.
const css = `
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
`

const paths = {
  expand: 'm4 6 4 4 4-4',
  add: 'M8 2.5v11M2.5 8h11',
  layers: 'M8 1.6 1.5 5 8 8.4 14.5 5 8 1.6ZM1.5 8 8 11.4 14.5 8M1.5 11 8 14.4 14.5 11',
  more: 'M3 8h.15M8 8h.15M13 8h.15',
  rename: 'M10.5 3.5 12 2l2 2-1.5 1.5m-2-2-8 8-.5 2.5 2.5-.5 8-8m-2-2 2 2',
  eye: 'M1 8s2.4-4.6 7-4.6S15 8 15 8s-2.4 4.6-7 4.6S1 8 1 8ZM10 8a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  eyeOff: 'M2 2l12 12M6.7 3.5 8 3.4C12.6 3.4 15 8 15 8s-.6 1.2-2 2.4M3.5 5.1A10 10 0 0 0 1 8s2.4 4.6 7 4.6c1.2 0 2.2-.3 3.1-.7M6.5 6.5a2.1 2.1 0 0 0 3 3',
  unlink: 'M5 7 3 9a2.83 2.83 0 0 0 4 4l2-2M7 5l2-2a2.83 2.83 0 0 1 4 4l-2 2M2 4h2V2m8 12v-2h2',
  delete: 'M2 4h12M6 4V2h4v2m-7 0 1 10h8l1-10M6.5 7v4M9.5 7v4',
  panel: 'M3.5 2.5h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1ZM2.5 6h11M6 6v7.5',
}

function node(tag, className) {
  const el = document.createElement(tag)
  if (className) el.className = className
  return el
}

function button(icon, title, action, className = '', label = '') {
  const el = node('button', className)
  el.type = 'button'
  el.title = title
  el.setAttribute('aria-label', title)
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', paths[icon])
  for (const [key, value] of Object.entries({
    'aria-hidden': 'true', width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none',
    stroke: 'currentColor', 'stroke-width': icon === 'more' ? '2' : '1.4', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
  })) svg.setAttribute(key, value)
  svg.append(path)
  if (label) {
    const text = node('span')
    text.textContent = label
    el.append(text)
  }
  if (icon === 'expand') el.append(svg)
  else el.prepend(svg)
  el.addEventListener('click', action)
  return el
}

export function mountSidebar({ sessionStatus, onNew, onOpen, onVisibility, onDelete, onRename, canUse, resolveDrop, onDrop, connections, onDetach }) {
  const style = node('style')
  style.textContent = css
  document.head.append(style)
  const root = node('section', 'ecs-nav')
  const stopDrag = componentDrag(root,canUse,resolveDrop,onDrop)
  root.setAttribute('aria-label', '组件')
  const head = node('div', 'ecs-line ecs-head')
  const list = node('div', 'ecs-directory')
  const secondary=node('div','ecs-secondary')
  const caption=node('div','ecs-secondary-label')
  const hiddenList=node('div','ecs-directory')
  caption.textContent='已隐藏'
  secondary.setAttribute('role','group')
  secondary.setAttribute('aria-label',caption.textContent)
  secondary.append(caption,hiddenList)
  let folded = false
  let showHidden = false
  let disposed = false
  let last = ''
  let lastRows = ''
  let dismissMenu

  function sync() {
    list.hidden = folded
    reveal.hidden = !hiddenList.childElementCount
    if (reveal.hidden) showHidden=false
    secondary.hidden=!showHidden
    reveal.setAttribute('aria-expanded',String(showHidden))
    reveal.title=showHidden ? '收起隐藏组件' : '显示隐藏组件'
    reveal.setAttribute('aria-label',reveal.title)
    title.setAttribute('aria-expanded', String(!folded))
  }

  const title = button('expand', '组件', () => {
    folded = !folded
    showHidden = false
    sync()
  }, 'ecs-main ecs-title', '组件')
  const reveal = button('layers', '显示隐藏组件', () => {
    folded=false
    showHidden=!showHidden
    sync()
  }, 'ecs-reveal')
  const add = button('add', '新建组件', () => {
    showHidden = folded = false
    sync()
    onNew()
  })
  head.append(title, reveal, add)
  root.append(head, secondary, list)
  sync()

  function editName(row, key, label) {
    const input = node('input', 'ecs-name')
    input.setAttribute('aria-label', '组件名称')
    input.value = label
    input.maxLength = 64
    const original = [...row.children]
    let done = false
    function finish(cancel) {
      if (done) return
      done = true
      const name = input.value.trim()
      row.replaceChildren(...original)
      if (!cancel && name && name !== label) onRename(key, name)
    }
    input.addEventListener('keydown', event => {
      if (event.isComposing) return
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        finish(event.key === 'Escape')
      }
    })
    input.addEventListener('blur', () => finish(false))
    row.replaceChildren(input)
    input.select()
  }

  function options(row, item) {
    const {key,label} = item
    const more = button('more', label + ' 的更多操作', () => {
      dismissMenu?.()
      const menu = node('div', 'ecs-options')
      menu.popover = 'auto'
      menu.setAttribute('role', 'menu')
      menu.setAttribute('aria-label', label)
      const close = () => {
        if (!menu.isConnected) return
        window.removeEventListener('resize', close)
        root.parentElement?.removeEventListener('scroll', close)
        more.setAttribute('aria-expanded', 'false')
        menu.remove()
        if (dismissMenu === close) dismissMenu = undefined
      }
      dismissMenu = close
      const action = (icon, text, run) => {
        const el = button(icon, text, () => { close(); more.focus(); run() }, icon==='delete'?'ecs-delete':'', text)
        el.setAttribute('role', 'menuitem')
        menu.append(el)
        return el
      }
      if (item.sessionId) action('rename', '重命名', () => editName(row, key, label))
      for (const link of connections(key)) {
        const entry=action('unlink','解除融合',()=>onDetach(link.owner,link.key))
        const peer=node('span','ecs-peer')
        peer.textContent=link.label
        entry.title='解除与「'+link.label+'」的融合'
        entry.setAttribute('aria-label',entry.title)
        entry.append(peer)
      }
      action('delete',deletionCopy(item).action,()=>onDelete(key))
      menu.addEventListener('toggle', e => { if (e.newState === 'closed') close() })
      menu.addEventListener('keydown', e => {
        if (e.key === 'Escape' || e.key === 'Tab') {
          close()
          more.focus()
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          const items = [...menu.children]
          const next = items.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1)
          items[(next + items.length) % items.length].focus()
        }
      })
      document.body.append(menu)
      more.setAttribute('aria-expanded', 'true')
      menu.showPopover()
      const box = more.getBoundingClientRect()
      menu.style.left = Math.max(6, Math.min(box.left, innerWidth - menu.offsetWidth - 6)) + 'px'
      menu.style.top = Math.max(6, box.bottom + menu.offsetHeight + 8 > innerHeight
        ? box.top - menu.offsetHeight - 4 : box.bottom + 4) + 'px'
      window.addEventListener('resize', close)
      root.parentElement?.addEventListener('scroll', close)
      menu.firstElementChild.focus({ preventScroll: true })
    }, 'ecs-more')
    more.setAttribute('aria-haspopup', 'menu')
    more.setAttribute('aria-expanded', 'false')
    return more
  }

  // Update existing buttons in place so a background request cannot dismiss
  // a menu, interrupt a rename or move keyboard focus.
  const buttons = new Map()
  function syncPending() {
    const statuses = sessionStatus.getSnapshot()
    for (const [id,button] of buttons) {
      const label = pendingLabel(statuses.get(id))
      if ((button.dataset.pending || '') === label) continue
      const title = button.getAttribute('aria-label')
      if (label) {
        button.dataset.pending = label
        button.setAttribute('aria-description',label)
        button.title = title + ' · ' + label
      } else {
        delete button.dataset.pending
        button.removeAttribute('aria-description')
        button.title = title
      }
    }
  }
  const stopStatus = sessionStatus.subscribe(syncPending)

  function update(items, activeId, hiddenKeys) {
    if (disposed) return
    const signature = JSON.stringify(items.map(i => [i.key, i.label, i.icon, componentState(i, activeId), i.sessionId, canUse(i.key), hiddenKeys.has(i.key)]))
    if (signature === last) return
    last = signature
    dismissMenu?.()
    buttons.clear()
    list.replaceChildren()
    hiddenList.replaceChildren()
    for (const item of items) {
      const { key, label } = item
      const state = componentState(item, activeId)
      const row = node('div', 'ecs-line ecs-item')
      row.dataset.state = state
      const concealed=hiddenKeys.has(key)
      row.toggleAttribute('data-concealed',concealed)
      const open=button('panel',label,()=>onOpen(key),'ecs-main',label)
      if (canUse(key)) {
        open.draggable = true
        row.dataset.ecsTarget = key
        open.dataset.ecsSource = key
        open.setAttribute('aria-description','拖到另一个组件上融合，拖到会话中使用，或拖到工作区新建会话')
      }
      const glyph = iconFor(item)
      const svg = open.querySelector('svg')
      svg.setAttribute('viewBox','0 0 24 24')
      svg.setAttribute('stroke-width','2')
      if (!concealed) svg.style.cssText = 'color:white;padding:2px;box-sizing:border-box;width:17px;height:17px;border-radius:5px;background:'+glyph.color
      svg.firstChild.setAttribute('d',glyph.path)
      if (state === 'current') open.setAttribute('aria-current', 'page')
      if (item.sessionId) buttons.set(item.sessionId,open)
      const eye=button(concealed?'eyeOff':'eye',(concealed?'取消隐藏':'隐藏')+'「'+label+'」',
        ()=>onVisibility(key,!concealed),'ecs-eye')
      row.append(open,eye,options(row,item))
      const directory=concealed ? hiddenList : list
      directory.append(row)
    }
    syncPending()
    sync()
  }

  // The host may remount the shell or switch to its narrow rail. No writes
  // when already positioned, including notifications from our own insert.
  function attach() {
    const port = document.querySelector('[data-sidebar-scrollport]')
    if (!port) {
      root.remove()
      return
    }
    const nav = port.querySelector(':scope > nav')
    const before = nav ? nav.nextElementSibling : port.firstElementChild
    if (before !== root) port.insertBefore(root, before)
  }
  const observer = new MutationObserver(() => {
    if (root.isConnected && root.parentElement?.hasAttribute('data-sidebar-scrollport')
      && root.previousElementSibling?.localName === 'nav') return
    attach()
  })
  observer.observe(document.documentElement, { childList: true, subtree: true, attributeFilter: ['data-sidebar-scrollport'] })
  attach()

  return {
    update,
    setWorkspaceRows(keys) {
      const signature = JSON.stringify(keys)
      if (signature === lastRows) return
      lastRows = signature
      // The chooser filters its own view of the registry separately.
      // Match concrete row IDs so translations, ordering and renames are safe.
      const rules = keys.map(key => {
        const row = '[data-row-key="' + CSS.escape(key) + '"]'
        const area = '[data-sidebar-scrollport] [data-sidebar-list-area] '
        const group = key.startsWith('workspace:') ? ', ' + area +
          '[style*="--dsh-workspace-indent"]:has(> span > ' + row + '):not(:has([style*="--dsh-workspace-indent"]))' : ''
        return area + row + group + ' { display:none !important; }'
      })
      const next = css + rules.join('\n')
      if (style.textContent !== next) style.textContent = next
    },
    dispose() {
      disposed = true
      stopStatus()
      stopDrag()
      buttons.clear()
      dismissMenu?.()
      observer.disconnect()
      root.remove()
      style.remove()
    },
  }
}
