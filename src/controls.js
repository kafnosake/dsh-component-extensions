// Serialized into the opaque, network-disabled preview. This has no closure
// over the DSH client. Only the parent can start a request, on a fresh port.
export function installControls(fused=false) {
  const actions = new Map()
  const ids = new WeakMap()
  const prefix = Math.random().toString(36).slice(2,6) + '-'
  let count = 0
  const text = (v,n=100) => String(v || '').replace(/\s+/g,' ').trim().slice(0,n)
  const selector = 'button,[role="button"],[role="switch"],input,select,textarea,[data-port],[data-act]'
  function controls() {
    return [...document.querySelectorAll(selector)].filter(el =>
      !el.matches('input[type="hidden"],input[type="password"],input[type="file"],[autocomplete*="password"]') &&
      !el.closest('[inert],[aria-hidden="true"],[data-private]') &&
      el.getClientRects().length && el.checkVisibility({visibilityProperty:true,opacityProperty:true}))
  }
  const id = el => {
    if (!ids.has(el)) ids.set(el,prefix + ++count)
    return ids.get(el)
  }
  function describe(el) {
    const group = el.closest('[data-node]')
    const node = group?.parentElement?.closest('[data-node]') || group
    const kind = el.dataset.port || el.getAttribute('role') || el.type || el.localName
    const label = text(el.getAttribute('aria-label') || el.title || el.labels?.[0]?.innerText ||
      el.placeholder || el.innerText || el.dataset.act || el.name || el.id || kind)
    const item = {id:id(el),kind,label}
    if (node) item.node = text(node.querySelector('.node-title,[data-node-title]')?.textContent || node.dataset.node)
    if (el.matches('input,textarea,select')) item.value = text(el.value,250)
    if (el.options) item.options = [...el.options].slice(0,24).map(o=>text(o.value))
    if (el.matches(':disabled,[aria-disabled="true"]')) item.disabled = true
    if (el.matches('[type=checkbox],[type=radio]')) item.checked = el.checked
    return item
  }
  const center = el => {
    const r = el.getBoundingClientRect()
    return {x:r.left+r.width/2,y:r.top+r.height/2}
  }
  // Match rendered SVG endpoints to ports in the same screen coordinates.
  function connections(els) {
    const ports = els.filter(el=>el.dataset.port).map(el=>({el,...center(el)}))
    if (!ports.length) return []
    const edges = []
    for (const path of [...document.querySelectorAll('path[data-edge]')].slice(0,100)) {
      const matrix = path.getScreenCTM()
      if (!matrix || !path.getAttribute('d')) continue
      const nearest = (at,side) => {
        const pt = path.getPointAtLength(at).matrixTransform(matrix)
        const port = ports.find(p=>p.el.dataset.port === side && Math.hypot(pt.x-p.x,pt.y-p.y)<8)
        return port && id(port.el)
      }
      const from = nearest(0,'out'), to = nearest(path.getTotalLength(),'in')
      if (from && to) edges.push({from,to})
    }
    return edges
  }
  function inspect(els) {
    const result = {title:text(document.title),text:text(document.body?.innerText,2100),
      actions:[...actions].map(([name,a])=>({name,description:a.description})),
      edges:connections(els),controls:[]}
    let size = JSON.stringify(result).length
    for (const el of els) {
      const entry = describe(el)
      size += JSON.stringify(entry).length+1
      if (size>29500) { result.truncated = true; break }
      result.controls.push(entry)
    }
    return result
  }
  function connect(from,to) {
    if (from.dataset.port!=='out' || to?.dataset.port!=='in') throw Error('请选择输出端口和输入端口。')
    const start = center(from), end = center(to)
    if (!to.contains(document.elementFromPoint(end.x,end.y))) throw Error('请先让目标端口进入视野，例如点击适应全部节点。')
    const fire = (el,type,p) => el.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,
      pointerId:1,isPrimary:true,pointerType:'mouse',buttons:type==='pointerup'?0:1,button:0,clientX:p.x,clientY:p.y}))
    fire(from,'pointerdown',start)
    fire(to,'pointermove',end)
    fire(to,'pointerup',end)
    return {dispatched:'connect',hint:'重新 inspect 核实连线。'}
  }
  function fill(el,value) {
    if (!el.matches('textarea,select,input:not([type=button],[type=submit],[type=reset],[type=image],[type=checkbox],[type=radio])') ||
      el.readOnly || typeof value!=='string') throw Error('此控件不可填写。')
    if (el.options && ![...el.options].some(o=>o.value===value && !o.disabled)) throw Error('选项不存在。')
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value')?.set
    if (!setter) throw Error('此控件不可填写。')
    setter.call(el,el.maxLength>=0 ? value.slice(0,el.maxLength) : value)
    el.dispatchEvent(new Event('input',{bubbles:true}))
    el.dispatchEvent(new Event('change',{bubbles:true}))
    return {value:text(el.value,250)}
  }
  async function run({action,target,value,to}) {
    if (action === 'peers') return []
    if (action === 'actions') return [...actions].map(([name,a])=>({name,description:a.description}))
    if (action === 'call') {
      const entry = actions.get(target)
      if (!entry) throw Error('没有这个操作。')
      return {result:await entry.fn(JSON.parse(value || '{}')) ?? null}
    }
    const els = controls()
    if (action === 'inspect') return inspect(els)
    const find = key=>els.find(el=>ids.get(el)===key)
    const el = find(target)
    if (!el || el.matches(':disabled,[aria-disabled="true"]')) throw Error('控件已变化或不可用，请重新 inspect。')
    if (action === 'fill') return fill(el,value)
    if (action === 'connect') return connect(el,find(to))
    if (action !== 'click' || el.dataset.port) throw Error('操作不适用。')
    el.click()
    return {dispatched:'click',label:describe(el).label}
  }
  function peerRequest(request) {
    if (!fused || parent===window) return request.method==='peers' ? Promise.resolve([]) : Promise.reject(Error('没有已融合的组件。'))
    return new Promise((resolve,reject)=>{
      const {port1,port2}=new MessageChannel()
      const timer=setTimeout(()=>{port1.close();reject(Error('未连接融合组件或操作超时。'))},10000)
      port1.onmessage=({data})=>{
        clearTimeout(timer)
        port1.close()
        if (data?.error) reject(Error(data.error))
        else resolve(data?.result)
      }
      parent.postMessage({type:'dsh-fusion-request',request},'*',[port2])
    })
  }
  window.dshComponent = Object.freeze({
    peers:()=>peerRequest({method:'peers'}),
    call:(key,name,args={})=>peerRequest({method:'call',key,name,args}),
    expose(name,description,fn) {
      if (!name || typeof name!=='string' || name.length>64 || typeof fn!=='function' || actions.size>=32) throw Error('无效组件操作')
      actions.set(name,{description:text(description,240),fn})
      return ()=>actions.delete(name)
    },
  })
  window.addEventListener('message',async event=>{
    const port = event.ports[0]
    if (event.source!==parent || !port || event.data?.type!=='component-ui') return
    try {
      const result = JSON.stringify(await run(event.data.input))
      if (result.length>32000) throw Error('结果过长。')
      port.postMessage(result)
    } catch (e) {
      port.postMessage(JSON.stringify({error:text(e?.message,350)}))
    } finally { port.close() }
  })
}

export function frameActions(frame,signal) {
  return function invoke(input) {
    return new Promise(resolve=>{
      const {port1,port2} = new MessageChannel()
      const cancel = ()=>finish('{"error":"组件未返回结果，请先核实状态。"}')
      const timer = setTimeout(cancel,8000)
      function finish(value) {
        clearTimeout(timer)
        signal.removeEventListener('abort',cancel)
        port1.close()
        resolve(value)
      }
      if (signal.aborted || !frame.contentWindow) return cancel()
      signal.addEventListener('abort',cancel,{once:true})
      port1.onmessage = e=>finish(typeof e.data==='string' && e.data.length<=32000 ? e.data : '{"error":"无效返回值"}')
      frame.contentWindow.postMessage({type:'component-ui',input},'*',[port2])
    })
  }
}

export function serveFrame(ctx,sessionId,frame,key) {
  const controller = new AbortController()
  const invoke=frameActions(frame,controller.signal)
  return serveSession(ctx,sessionId,key?{key}:null,controller,input=>frame.isConnected ? invoke(input) : '{"error":"组件已关闭"}')
}

export function serveSession(ctx,sessionId,activation,controller,invoke) {
  const {signal} = controller
  const token=activation ? crypto.randomUUID() : undefined
  const send = (name,data={}) => ctx.connection.rpc.call('/component-sessions',name,{sessionId,token,...data},signal)
  async function listen() {
    if (activation && !(await send('activate',activation)).ok) return
    while (!signal.aborted) {
      try {
        const r = await send('listen')
        if (signal.aborted) break
        if (!r.ok) throw Error()
        if (r.value) {
          const result = await invoke(r.value.input)
          if (!signal.aborted) await send('reply',{ticket:r.value.ticket,result})
        }
      } catch {
        if (!signal.aborted) await new Promise(resolve=>setTimeout(resolve,1500))
      }
    }
  }
  void listen().catch(()=>{})
  return ()=>{
    controller.abort()
    if (activation) ctx.connection.rpc.call('/component-sessions','release',{sessionId,token},AbortSignal.timeout(4000)).catch(()=>{})
  }
}
