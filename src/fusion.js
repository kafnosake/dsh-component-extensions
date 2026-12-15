import {frameActions} from './controls.js'

export function companions(links,owner) {
  return links.filter(([a])=>a===owner).map(([,b])=>b)
}

function bounded(value,limit=16000) {
  const str=JSON.stringify(value ?? null)
  if (str.length>limit) throw Error('数据过长，请返回摘要或资源标识。')
  return JSON.parse(str)
}

// One bridge per mounted group. Peer identity comes from the supplying frame
// or injected closure, never from a caller-provided session or source id.
export function fusionBridge(items,plan) {
  const peers=new Map(items.map(({key,label})=>[key,{key,label,methods:new Map()}]))
  const direct=new Set(plan?.direct || [items[0].key])
  const tabs=new Set(plan?.tabs || peers.keys())
  const linked=new Map()
  if (plan) {
    for (const [parent,child] of plan.links) {
      if (!linked.has(parent)) linked.set(parent,new Set())
      linked.get(parent).add(child)
    }
  } else linked.set(items[0].key,new Set(peers.keys()))
  let disposed=false
  const adjacent=(a,b)=>!disposed && a!==b && peers.has(a) && peers.has(b) &&
    ((direct.has(a) && direct.has(b)) || linked.get(a)?.has(b) || linked.get(b)?.has(a))
  const active=new Set()
  async function describe(peer) {
    const actions=peer.invoke ? await peer.invoke({action:'actions'}) :
      [...peer.methods].map(([name,{description}])=>({name,description}))
    return {key:peer.key,label:peer.label,actions:Array.isArray(actions)?actions:[]}
  }
  async function call(key,name,args) {
    const peer=peers.get(key)
    if (!peer || disposed || typeof name!=='string' || !name || name.length>64) throw Error('未找到融合接口。')
    const input=bounded(args)
    if (active.has(key)) throw Error('该组件正在执行另一项操作。')
    active.add(key)
    let timer
    try {
      const run=async()=>{
        if (peer.invoke) {
          const reply=await peer.invoke({action:'call',target:name,value:JSON.stringify(input)})
          return reply.result
        }
        const method=peer.methods.get(name)
        if (!method) throw Error('组件未暴露此接口。')
        return method.fn(input)
      }
      const value=await Promise.race([run(),new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(Error('调用超时，请先核对执行状态。')),8500)
      })])
      if (disposed) throw Error('已解除融合。')
      return bounded(value,30000)
    } finally {clearTimeout(timer);active.delete(key)}
  }
  for (const peer of peers.values()) {
    peer.api=Object.freeze({
      expose(name,description,fn) {
        if (disposed || !name || typeof name!=='string' || name.length>64 || typeof fn!=='function' || peer.methods.size>=32)
          throw Error('无效组件操作。')
        const method={description:String(description).slice(0,240),fn}
        peer.methods.set(name,method)
        return ()=>{if(peer.methods.get(name)===method) peer.methods.delete(name)}
      },
      async peers() {
        if (disposed) return []
        const rows=await Promise.all([...peers.values()].filter(p=>adjacent(peer.key,p.key)).map(describe))
        return disposed ? [] : bounded(rows,31000)
      },
      async call(key,name,args={}) {
        if (!adjacent(peer.key,key)) throw Error('组件之间没有直接融合。')
        return call(key,name,args)
      },
    })
    peer.serve=(_ctx,_id,frame)=>{
      const controller=new AbortController()
      const invoke=frameActions(frame,controller.signal)
      const send=async input=>{
        const reply=JSON.parse(await invoke(input))
        if (reply?.error) throw Error(reply.error)
        return reply
      }
      peer.invoke=send
      const receive=async event=>{
        const port=event.ports[0]
        if (!port || !event.source || event.source!==frame.contentWindow || event.data?.type!=='dsh-fusion-request') return
        const req=event.data.request
        try {
          if (disposed || !frame.isConnected || !['peers','call'].includes(req?.method)) throw Error('组件请求无效。')
          const result=req.method==='peers' ? await peer.api.peers() : await peer.api.call(req.key,req.name,req.args)
          if (!controller.signal.aborted) port.postMessage({result})
        } catch(e) {port.postMessage({error:String(e.message).slice(0,350)})}
        finally {port.close()}
      }
      window.addEventListener('message',receive)
      return ()=>{
        window.removeEventListener('message',receive)
        controller.abort()
        if (peer.invoke===send) delete peer.invoke
      }
    }
  }
  return {
    api:key=>peers.get(key)?.api,
    serve:key=>peers.get(key)?.serve,
    async execute(input,visible) {
      try {
        const key=input.component || visible
        const peer=peers.get(key)
        let value
        if (disposed || !peer) throw Error('组件已切换。')
        // The session controls its tabs. Only a directly linked component
        // can relay a request to a background dependency.
        if (!tabs.has(key)) throw Error('请通过上级组件调用该接口。')
        if (input.action==='peers') value=await Promise.all([...peers.values()].filter(p=>tabs.has(p.key)).map(describe))
        else if (input.action==='call') value={result:await call(key,input.target,JSON.parse(input.value || '{}'))}
        else if (key!==visible) throw Error('请先切换到此组件。')
        else if (peer.invoke) value=await peer.invoke(input)
        else if (input.action==='inspect') value=await describe(peer)
        else throw Error('请使用组件暴露的具名接口。')
        return JSON.stringify(bounded(value,32000))
      } catch(e) {return JSON.stringify({error:String(e.message).slice(0,350)})}
    },
    dispose(){disposed=true;peers.clear()},
  }
}
