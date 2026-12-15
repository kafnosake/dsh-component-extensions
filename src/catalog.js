// During a host reload the client can mount before /component-sessions
// is registered. Retry only this initial read. Never replay a write or a
// response from the catalog itself (including permission or storage errors).
export async function requestSnapshot(rpc, signal) {
  const delays = [250, 750, 1500]
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted()
    try {
      return await rpc.call('/component-sessions','snapshot',{},
        AbortSignal.any([signal,AbortSignal.timeout(5000)]))
    } catch (error) {
      const transient = error?.name === 'TimeoutError' ||
        /^transport failure for \/component-sessions\/snapshot: HTTP (404|405|408|502|503|504)$/.test(error?.message)
      if (!transient || signal.aborted || attempt >= delays.length) throw error
      await new Promise(resolve => {
        const timer = setTimeout(done,delays[attempt])
        function done() {
          clearTimeout(timer)
          signal.removeEventListener('abort',done)
          resolve()
        }
        signal.addEventListener('abort',done,{once:true})
      })
    }
  }
}

// The web bundle can refresh while Desktop still runs an older host.
// Visibility is local first. Only replay keys edited on this client.
export function sidebarVisibility(library,save,send) {
  const pending=library.pendingHidden ??= {}
  let supported=false
  function toggle(keys,key,hidden) {
    if (hidden) keys.add(key)
    else keys.delete(key)
  }
  async function sync(key,hidden) {
    if (!supported) return
    await send(key,hidden)
    if (pending[key]===hidden) {
      delete pending[key]
      save()
    }
  }
  return {
    restore(snapshot) {
      supported=Array.isArray(snapshot.hidden)
      const keys=new Set(supported ? snapshot.hidden : library.hidden)
      const changes=Object.entries(pending)
      for (const [key,hidden] of changes) toggle(keys,key,hidden)
      library.hidden=[...keys]
      return Promise.all(changes.map(([key,hidden])=>sync(key,hidden)))
    },
    set(key,hidden) {
      const keys=new Set(library.hidden)
      toggle(keys,key,hidden)
      library.hidden=[...keys]
      pending[key]=hidden
      save()
      return sync(key,hidden)
    },
    forget(key) {
      delete pending[key]
      library.hidden=library.hidden?.filter(k=>k!==key)
    },
  }
}

// DSH keeps the actual workspaces and session lifetimes. Only the sidebar
// presentation moves to the component directory, keyed by both path and id.
function canonical(path) {
  const name = path?.replaceAll('\\', '/').replace(/\/+$/, '') || ''
  return /^[A-Za-z]:\//.test(name) ? name.toLowerCase() : name
}

export function componentRoot(preference, home) {
  if (preference && canonical(preference) !== 'd:/dsh-plugins/workspaces') return preference
  if (!home) throw Error('尚未取得 DSH 主目录，请稍后重试。')
  const suffix = /^[a-z]:/i.test(home) ? '\\dsh-plugins\\components' : '/dsh-plugins/components'
  return home.replace(/[\\/]+$/, '') + suffix
}

export function workspaceRows(items, spaces, sessions = {}) {
  const managed = new Map()
  const rows = []
  for (const item of items) {
    if (!item.cwd || !item.sessionId) continue
    if (item.originCwd) {
      if (!item.archived && !item.removed) rows.push('session:' + item.sessionId)
      continue
    }
    const path = canonical(item.cwd)
    if (/\.ecs-(?:plugin-)?[0-9a-f]{16}$/.test(path)) managed.set(item.sessionId, path)
  }
  for (const space of spaces) {
    const path = canonical(space.path)
    const ids = space.sessionIds.filter(id => managed.has(id) && managed.get(id) === path)
    if (!ids.length) continue
    // Restoring a DSH window sometimes provisions an extra blank Session in
    // the most recent workspace. It must not make the whole directory appear
    // twice. A named, running, unknown or nonblank sibling keeps its heading.
    const empty = space.sessionIds.filter(id => !managed.has(id) && sessions[id]?.blank === true &&
      !sessions[id].running && !sessions[id].title)
    if (ids.length + empty.length === space.sessionIds.length) {
      rows.push('workspace:' + space.workspaceId)
      ids.push(...empty)
    }
    for (const id of ids) rows.push('session:' + id)
  }
  return rows
}

// The chooser targets directories. A named sibling can keep a directory
// visible in the tree, but does not turn an editor directory into a project.
export function editorSpaces(items,spaces) {
  const paths=new Map(items.filter(i=>i.cwd && i.sessionId && !i.originCwd &&
    /\.ecs-(?:plugin-)?[0-9a-f]{16}$/.test(canonical(i.cwd))).map(i=>[i.sessionId,canonical(i.cwd)]))
  return spaces.filter(w=>w.path && w.sessionIds.some(id=>paths.get(id)===canonical(w.path))).map(w=>w.workspaceId)
}

export function componentState(item, selectedId) {
  if (item.archived || item.removed) return 'archived'
  return selectedId && item.sessionId === selectedId ? 'current' : 'listed'
}

// Match the host's deletion boundary. A plugin page can have its own chat
// without ever owning a component file or an independently installed panel.
export function deletionCopy(item) {
  const name = '「' + item.label + '」'
  if (!item.file && !item.generated) {
    const plugin = item.packageName || item.module
    return {
      action:'移出组件列表',title:'将' + name + '移出组件列表？',confirm:'移出组件列表',busy:'正在移出…',
      message:'这是插件「' + plugin + '」提供的页面。只删除管理记录，恢复原入口。插件、开发副本和对话记录都会保留。',
    }
  }
  const project = item.file && (item.originCwd || item.file !== 'component.html')
  const history = project ? '原会话和其他项目文件保留。' : item.file ? '专属对话将归档，其他文件保留。' : ''
  if (item.imported || !item.file) {
    return {
      action:'卸载独立组件',title:'卸载独立组件' + name + '？',confirm:'确认卸载',busy:'正在卸载…',
      message:'这是独立安装的组件。将卸载对应插件，删除管理记录和本机的组件文件。' + history + '已导出的安装包保留。',
    }
  }
  const source = project ? '这是由已有会话创建的组件。' : '这个组件由 DSH 组件扩展创建。'
  const plugin = item.installed ? '，并卸载对应的独立插件' : item.standalone ? '，如已安装对应的独立插件，也会一并卸载' : ''
  return {
    action:'删除组件',title:'永久删除组件' + name + '？',confirm:'永久删除',busy:'正在删除…',
    message:source + '将删除管理记录和组件文件' + plugin + '。' + history + '删除后无法撤销。',
  }
}

// A generated panel's own chat stays in DSH's archive. Drop only our
// workspace registration and never unlink a project or a sibling chat.
export async function retireWorkspace(ctx,item) {
  if (item.file!=='component.html' || !item.cwd || item.originCwd) return
  const space = () => ctx.workspaces.list.getSnapshot().items.find(w =>
    w.title?.startsWith('组件 · ') && w.sessionIds.includes(item.sessionId) &&
    canonical(w.path)===canonical(item.cwd) && /\.ecs-[0-9a-f]{16}$/.test(canonical(w.path)))
  const before = space()
  if (!before) return
  await ctx.workspaces.archiveSession(item.sessionId)
  const after = space()
  if (after?.workspaceId!==before.workspaceId) return
  const rows = workspaceRows([item],[after],ctx.sessions.list.getSnapshot().byId)
  if (rows.includes('workspace:'+after.workspaceId)) await ctx.workspaces.delete(after.workspaceId)
}

// Use the same pending interaction kinds as DSH's workspace tree. Running
// and unread completion are separate facts and never require a decision.
export function pendingLabel(status) {
  switch (status?.pendingInteraction?.kind) {
    case 'approval': return '等待审批'
    case 'plan-review': return '计划待审'
    case 'question': return '等待回答'
    default: return ''
  }
}

export function setComponentState(item, state) {
  item.archived = state === 'archived'
  item.closed = item.archived || state === 'closed'
}
