import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { safeIcon } from './icons.js'
import {checkFusion} from './fusion-plan.js'

// Only directory metadata belongs in the index. Neither drafts nor HTML,
// transcripts or credentials cross this boundary. File names are fixed.
export function catalogEntry(raw) {
  const item = {}
  for (const field of ['sessionId','key','label','entryLabel','module','slot','id','packageName','cwd','file','originCwd']) {
    const value = raw?.[field]
    if (typeof value === 'string' && value.length <= 4096) item[field] = value
  }
  if (!item.sessionId || !item.key || !item.label) throw Error('组件缺少标识。')
  if (item.packageName) {
    if (!/^(?:@[\w.-]+\/)?[\w-][\w.-]*$/.test(item.packageName) || !item.module || !item.slot || !item.id ||
        item.key !== JSON.stringify([item.module,item.slot,item.id]) || item.file) throw Error('插件入口无效。')
  } else if (!/^[0-9a-f]{16}$/.test(item.key) ||
      (item.file !== 'component.html' && item.file !== '.dsh-components/' + item.key + '/index.html')) {
    throw Error('组件文件标识无效。')
  }
  for (const name of ['closed','autoName','unsent','workspaceOnly','standalone','installed','imported']) item[name] = raw[name] === true
  if ((item.packageName || item.imported) && raw.dedicated===true) item.dedicated=true
  item.archived = raw.archived === true || raw.removed === true
  if (item.archived) item.closed = true
  item.icon = safeIcon(raw.icon)
  item.updatedAt = Number.isSafeInteger(raw.updatedAt) ? raw.updatedAt : 0
  item.createdAt = Number.isSafeInteger(raw.createdAt) ? raw.createdAt : 0
  return item
}

export function createCatalog(folder) {
  const file = join(folder, 'index.json')
  let pending = Promise.resolve()
  async function json(path,fallback) {
    try { return JSON.parse(await readFile(path,'utf8')) }
    catch (e) { if (e.code==='ENOENT') return fallback; throw e }
  }
  async function read() {
    const saved = await json(file,{items:[]})
    const associations = saved.associations ?? await json(join(folder,'associations.json'),{})
    // Sidebar visibility is independent of membership, grants and links.
    // Migrate both old archive formats when opening an existing profile.
    const hidden=new Set(Array.isArray(saved.hidden) ? saved.hidden.filter(validKey) : [])
    const items=saved.items.map(catalogEntry)
    for (const item of items) if (item.archived) {
      hidden.add(item.key)
      item.archived=item.closed=false
    }
    for (const [key,value] of Object.entries(associations)) if (value==='archived') {
      hidden.add(key)
      associations[key]=true
    }
    return {version:2,items,hidden:[...hidden],deleted:saved.deleted || [],associations,
      links:Array.isArray(saved.links) ? saved.links.filter(v=>Array.isArray(v) && v.length===2 &&
        validKey(v[0]) && validKey(v[1]) && v[0]!==v[1]) : [],
      fusionNotices:Array.isArray(saved.fusionNotices) ? saved.fusionNotices.filter(n=>
        typeof n?.id==='string' && validKey(n.key) && (validKey(n.owner) || typeof n.sessionId==='string')) : [],
      grants:Array.isArray(saved.grants) ? saved.grants : []}
  }
  function change(work) {
    const job = pending.then(async()=>{
      const state = await read()
      const result = await work(state)
      // Archiving, converting or releasing a component can also end a pair.
      state.fusionNotices=state.fusionNotices.filter(n=>!n.sessionId ||
        (state.grants.some(([id,k])=>id===n.sessionId && k===n.key) &&
         state.grants.some(([id,k])=>id===n.sessionId && k!==n.key)))
      await mkdir(folder,{recursive:true})
      const temp = join(folder,randomUUID()+'.tmp')
      await writeFile(temp,JSON.stringify(state),{flag:'wx',mode:0o600})
      await rename(temp,file)
      return result
    })
    pending = job.catch(()=>{})
    return job
  }

  function put(raw) {
    const item = catalogEntry(raw)
    return change(state => {
      // An old browser cache or a late write must never restore a deleted
      // binding. The same session can later create a different component.
      if (state.deleted.some(([key,id])=>item.key===key && item.sessionId===id)) return
      const entries = state.items
      const other = row => row.sessionId !== item.sessionId && row.key !== item.key
      if (entries.some(row => !other(row) && row.updatedAt > item.updatedAt)) return
      state.grants = state.grants.filter(([id])=>id!==item.sessionId)
      state.items = [item, ...entries.filter(other)].sort((a,b) => b.createdAt - a.createdAt)
    })
  }
  function validKey(key) {
    return typeof key==='string' && key.length<=4096 && /^(?:[a-f0-9]{16}|\[".*"\])$/.test(key)
  }
  function setHidden(key,hidden) {
    if (!validKey(key) || typeof hidden!=='boolean') throw Error('组件显示设置无效。')
    return change(state=>{
      if (!hidden) state.hidden=state.hidden.filter(k=>k!==key)
      else if (!state.hidden.includes(key)) state.hidden.push(key)
      return state.hidden
    })
  }
  function unlink(state,key) {
    state.hidden=state.hidden.filter(k=>k!==key)
    state.links=state.links.filter(pair=>!pair.includes(key))
    state.fusionNotices=state.fusionNotices.filter(n=>n.owner!==key && n.key!==key)
  }
  function fuse(owner,key,enabled,label) {
    if (!validKey(owner) || !validKey(key) || owner===key || typeof enabled!=='boolean') throw Error('无效的组件融合。')
    return change(state=>{
      if (enabled && [owner,key].some(k=>[false,'archived'].includes(state.associations[k]) ||
        state.items.some(i=>i.key===k && i.archived))) throw Error('请先恢复这两个组件。')
      const exists=state.links.some(([a,b])=>a===owner && b===key)
      if (enabled && !exists) {
        checkFusion(state.links,owner,key)
        state.links.push([owner,key])
        // A new link, even between the same two panels, owns a fresh receipt.
        state.fusionNotices.push({owner,key,id:randomUUID(),label:typeof label==='string'?label.slice(0,80):''})
      }
      if (!enabled) {
        state.links=state.links.filter(([a,b])=>a!==owner || b!==key)
        state.fusionNotices=state.fusionNotices.filter(n=>n.owner!==owner || n.key!==key)
      }
      return state.links
    })
  }
  function confirmFusion(sessionId,ids) {
    return change(state=>{
      const owner=state.items.find(item=>item.sessionId===sessionId)?.key
      state.fusionNotices=state.fusionNotices.filter(n=>!ids.includes(n.id) ||
        (n.sessionId ? n.sessionId!==sessionId : n.owner!==owner))
    })
  }
  function associate(key,value) {
    if (!validKey(key) || ![true,false,'archived'].includes(value)) throw Error('组件关联无效。')
    return change(state=>{
      state.associations[key]=value
      if (value===false) {
        unlink(state,key)
        state.grants=state.grants.filter(([,k])=>k!==key)
      }
      return state.associations
    })
  }
  // A use reference never moves the conversation or creates a developer binding.
  function grant(sessionId,key,enabled,label) {
    if (!validKey(key) || typeof sessionId!=='string' || !sessionId || typeof enabled!=='boolean') throw Error('会话或组件无效。')
    return change(state=>{
      const item=state.items.find(i=>i.key===key)
      if (enabled && (state.items.some(i=>i.sessionId===sessionId) || item?.archived ||
          state.associations[key]==='archived' || state.associations[key]===false)) throw Error('不能在这个会话中使用该组件。')
      const here=state.grants.filter(([id])=>id===sessionId)
      if (enabled && here.length && !here.some(([,k])=>k===key)) {
        state.fusionNotices.push({sessionId,key,id:randomUUID(),label:typeof label==='string'?label.slice(0,80):''})
      }
      state.grants=state.grants.filter(([id,k])=>id!==sessionId || k!==key)
      if (enabled) state.grants.push([sessionId,key])
      return state.grants
    })
  }
  function erase({key,sessionId,updatedAt},cleanup) {
    return change(async state=>{
      const row = state.items.find(i=>i.key===key)
      if (!validKey(key) || row?.sessionId!==sessionId || (row && row.updatedAt!==updatedAt)) {
        throw Error('组件信息已变化，请重新打开列表后再删除。')
      }
      // A managed plugin may have no editing session until the first message.
      await cleanup(row || {key,generated:/^[a-f0-9]{16}$/.test(key)})
      unlink(state,key)
      state.grants=state.grants.filter(([,k])=>k!==key)
      if (row) {
        state.items = state.items.filter(i=>i!==row)
        state.deleted.push([key,sessionId])
      }
      if (row?.file) delete state.associations[key]
      else state.associations[key]=false
      return state.associations
    })
  }
  const snapshot = ()=>pending.then(read)
  return {put,erase,snapshot,associate,setHidden,grant,fuse,confirmFusion,list:async()=>(await snapshot()).items,
    associations:async()=>(await snapshot()).associations}
}
