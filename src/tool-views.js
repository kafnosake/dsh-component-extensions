// Match committed tool results by call ID, never by prompt text, output,
// or an inferred relationship between a tool name and a localized label.
export function toolActivity() {
  const sessions=new WeakMap()
  function observe(session,event) {
    if (session.header?.origin==='subagent' || !['tool/call','tool/result'].includes(event.type)) return
    let state=sessions.get(session)
    if (!state) {
      state={calls:new Map(),completed:new Map()}
      sessions.set(session,state)
    }
    const {calls,completed}=state
    if (event.type==='tool/call') {
      if (calls.size>=512) calls.delete(calls.keys().next().value)
      calls.set(event.data.callId,event.data.name)
      return
    }
    const {message}=event.data
    const call=message.source?.callId
    const name=calls.get(call)
    calls.delete(call)
    if (!name || message.isError) return
    completed.set(name,call)
  }
  function read(session,acknowledged=[]) {
    const completed=sessions.get(session)?.completed
    if (!completed) return []
    for (const [name,call] of acknowledged) {
      if (completed.get(name)===call) completed.delete(name)
    }
    return [...completed]
  }
  return {observe,read}
}

const galleryTools=['generate_image','generate_images','edit_image','decompose_image_layers']
export function viewForTool(views,name) {
  const matches=views.filter(v=>
    (v.module==='dsh-image-gen' && v.id==='gallery' && galleryTools.includes(name)) ||
    v.tools?.includes(name))
  return matches.length===1 ? matches[0] : undefined
}
