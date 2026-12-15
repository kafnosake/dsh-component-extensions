import {createHash} from 'node:crypto'

// DSH's workingDirectory service also tracks a session moved after creation.
// Never accept a directory or a storage id supplied by a panel.
export function workspaceScope(id,cwd) {
  let path=String(cwd || '').replaceAll('\\','/').replace(/\/+$/,'') || (cwd ? '/' : '')
  if (/^[A-Za-z]:/.test(path)) path=path.toLowerCase()
  return createHash('sha256').update(JSON.stringify(path?['workspace',path]:['session',id])).digest('hex').slice(0,32)
}

export function canMount(state,id,owner,key,project) {
  const usable=k=>typeof k==='string' && state.associations[k]!==false && state.associations[k]!=='archived' &&
    !state.items.some(item=>item.key===k && item.archived)
  if (!usable(owner) || !usable(key)) return false
  const editor=state.items.find(i=>i.sessionId===id)
  if (project ? (editor || !state.grants.some(([sid,k])=>sid===id && k===owner)) : editor?.key!==owner) return false
  return key===owner || state.links.some(([a,b])=>a===owner && b===key)
}
