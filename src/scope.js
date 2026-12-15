import {createHash} from 'node:crypto'
import {fusionPlan} from './fusion-plan.js'

// DSH's workingDirectory service also tracks a session moved after creation.
// Never accept a directory or a storage id supplied by a panel.
export function workspaceScope(id,cwd) {
  let path=String(cwd || '').replaceAll('\\','/').replace(/\/+$/,'') || (cwd ? '/' : '')
  if (/^[A-Za-z]:/.test(path)) path=path.toLowerCase()
  return createHash('sha256').update(JSON.stringify(path?['workspace',path]:['session',id])).digest('hex').slice(0,32)
}

export function mountPlan(state,id,owner,project) {
  const usable=k=>typeof k==='string' && state.associations[k]!==false && state.associations[k]!=='archived' &&
    !state.items.some(item=>item.key===k && item.archived)
  if (!usable(owner)) return
  const editor=state.items.find(i=>i.sessionId===id)
  const grants=project ? state.grants.filter(([sid,k])=>sid===id && usable(k)).map(([,k])=>k) : []
  if (project ? (editor || !grants.includes(owner)) : editor?.key!==owner) return
  return fusionPlan(state.links,owner,grants,usable)
}

export function canMount(state,id,owner,key,project) {
  return !!mountPlan(state,id,owner,project)?.keys.includes(key)
}
