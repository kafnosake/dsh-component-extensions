export const VIEW = 'ensoul-component'
export const STORE = 'dsh-component-sessions.v1'
export const SESSION_USE = { source: 'componentSessions', facets: { conversation: true } }

export function readLibrary(storage) {
  try {
    const data = JSON.parse(storage.getItem(STORE) || 'null')
    if (Array.isArray(data?.items)) {
      for (const item of data.items) {
        delete item.hideInput
        if (item.removed) { item.archived=true; item.closed=true }
        delete item.removed
      }
      return data
    }
  } catch { /* A damaged browser cache must not block the host directory. */ }
  return {items:[]}
}

export function newKey() {
  return crypto.randomUUID().replaceAll('-', '').slice(0, 16)
}

export function destination(root, label, uid) {
  if (!/^(?:plugin-)?[a-f0-9]{16}$/.test(uid)) throw Error('无法生成组件目录。')
  const dir = root.trim()
  if (!/^(?:[A-Za-z]:[\\/]|\/(?!\/))/.test(dir) || /[\x00-\x1f<>"|?*]/.test(dir)
      || dir.split(/[\\/]/).includes('..') || /:/.test(dir.slice(2))) {
    throw Error('请填写宿主机的绝对目录路径。')
  }
  const slug = label.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim()
    .slice(0, 44).replace(/[\uD800-\uDBFF]$/, '').replace(/[. ]+$/, '')
  if (!slug || /^(?:con|nul|aux|prn|com\d|lpt\d)(?:\.|$)/i.test(slug)) {
    throw Error('请换一个可用作文件夹名称的组件名。')
  }
  return dir.replace(/[\\/]+$/, '') + (dir.startsWith('/') ? '/' : '\\') + slug + '.ecs-' + uid
}

export function marketKey(target) {
  return JSON.stringify([target.module, target.slot, target.id])
}

export async function packageFor(ctx, module) {
  let name = module
  const manager = ctx.get('remote.pluginManager')
  if (manager) {
    const result = await manager.listBundles({})
    if (result.ok) {
      const bundles = result.value.filter(b => b.availability !== 'missing')
      const owners = bundles.filter(b => b.rows?.some(r => r.moduleName === module))
      if (owners.length === 1) name = owners[0].name
      if (owners.length > 1 && !owners.some(b => b.name === module)) throw Error('无法唯一确定入口所属的插件包。')
    }
  }
  if (!/^(?:@[\w.-]+\/)?[\w-][\w.-]*$/u.test(name)) throw Error('无法识别插件包名。')
  return name
}

// Keep the user's message readable. File conventions and development-copy
// policy belong to the host, not to the user's draft or transcript.
export function introduction(item, text) {
  const pkg = item.packageName
  return '@[' + pkg + '](dsh-plugin:' + pkg + ') 「' + (item.entryLabel || item.label) + '」' + text
}

export async function bindConversion(ctx, item, method = 'bind') {
  if (item.file !== '.dsh-components/' + item.key + '/index.html') return
  const result = await ctx.connection.rpc.call('/component-sessions', method,
    {sessionId: item.sessionId, key: item.key}, AbortSignal.timeout(4000))
  if (!result.ok) throw Error(result.error.message || '未能连接组件服务。')
}

export function nextLabel(items) {
  const names = new Set(items.map(item => item.label))
  if (!names.has('新组件')) return '新组件'
  let index = 2
  while (names.has('新组件 ' + index)) index++
  return '新组件 ' + index
}

export async function prepare(ctx, id, prompt, mode = 'keep') {
  return ctx.sessions.using(id, SESSION_USE, ({ binding }) => {
    const state = ctx.conversation.input.requestDraftInitialization(binding,
      { prompt, whenDraftExists: mode })
    if (state === 'blocked') throw Error('会话正在提交，请稍后重试。')
    return state
  })
}

export async function submitFirst(ctx, item, text) {
  if (!text.trim()) throw Error('请输入修改需求。')
  return ctx.sessions.using(item.sessionId, SESSION_USE, async ({ binding }) => {
    const r = await binding.session.prompt([{ type: 'text', text: item.file ? text : introduction(item, text) }], 'queue')
    if (!r.ok) throw Error(r.error?.message || '会话未接受消息，请重试。')
  })
}

export async function createSession(ctx, cwd, creator) {
  const options = { cwd }
  if (creator) {
    const presets = ctx.get('remote.agentPresets')
    if (presets) {
      const list = await presets.list()
      if (list.ok && list.value.presets.some(p => p.id === 'cordis')) options.agentPreset = 'cordis'
    }
  }
  return ctx.sessions.create(options)
}

export function mainSession(ctx) {
  const state = ctx.sessions.list.getSnapshot()
  return Object.values(state.byId).find(row => row?.retainedBy?.mainView > 0)?.id
}

export async function readHtml(ctx, item, signal) {
  const files = ctx.get('remote.workspaceFiles')
  if (!files) throw Error('DSH 工作区文件服务尚未连接。')
  const limit = 1024 * 1024
  const result = await files.readBytes(item.sessionId, item.file, {range: { offset: 0, length: limit }}, signal)
  if (!result.ok) {
    if (/not-found|missing|not-file/.test(result.error.code)) return null
    throw Error(result.error.message || result.error.code)
  }
  if (!result.value.eof || result.value.data.length > limit) throw Error('组件文件不能超过 1 MiB。')
  const html = new TextDecoder('utf-8', {fatal: true}).decode(result.value.data)
  if (!html.trim()) return null
  return html
}
