// Both functions are embedded verbatim in standalone DSH packages.
export function apiOrigins(value,host) {
  const allowed=new Set()
  for (const word of value.trim().split(/\s+/).slice(0,16)) {
    if (!/^https?:\/\/[a-z0-9.\[\]:-]+\/?$/i.test(word)) continue
    try {
      const url=new URL(word)
      if (url.origin!==host && !url.hostname.endsWith('.localhost')) allowed.add(url.origin)
    } catch { /* An invalid declaration grants nothing. */ }
  }
  return [...allowed]
}

export function createFrame(React,ctx,head,origins) {
  const h=React.createElement
  return function Frame({route,panelKey,sessionId,html,title,style,serve,readOnly,project,owner}) {
    const [address,setAddress]=React.useState(null)
    const [ready,setReady]=React.useState(false)
    const frame=React.useRef(null)
    const source=React.useMemo(()=>{
      // Template contents are inert. Do not parse component markup into the
      // live DSH document or copy raw metadata into a policy.
      const template=document.createElement('template')
      template.innerHTML=html
      const meta=template.content.querySelector('meta[name="dsh-connect"]')
      const sources=meta && !readOnly ? origins(meta.content,location.origin).join(' ') : ''
      if (!sources) return head+html
      const policy='img-src data: blob: '+sources+'; media-src data: blob: '+sources+'; connect-src '+sources
      return head.replace('img-src data: blob:',policy)+html
    },[html,readOnly])
    React.useEffect(()=>{
      if (readOnly) return
      const controller=new AbortController()
      const timer=setTimeout(()=>controller.abort(),6500)
      let cancelled=false
      const start=async()=>{
        try {
          if (!['localhost','127.0.0.1','[::1]'].includes(location.hostname)) throw Error()
          const result=await ctx.connection.rpc.call(route,'frame',{key:panelKey,sessionId,parent:location.origin,project,owner},controller.signal)
          if (cancelled) return
          if (!result.ok || typeof result.value!=='string' ||
              !/^http:\/\/ecs-[0-9a-f]{36}\.localhost:\d{1,5}\/[a-f0-9]{48}$/.test(result.value)) throw Error()
          const url=new URL(result.value)
          if (url.origin===location.origin) throw Error()
          setAddress(url)
        } catch { if (!cancelled) setAddress(false) }
        finally {clearTimeout(timer)}
      }
      void start()
      return ()=>{cancelled=true;clearTimeout(timer);controller.abort()}
    },[route,panelKey,sessionId,readOnly,project,owner])
    React.useLayoutEffect(()=>{
      if (!address || readOnly) return
      // An iframe load event also fires on a network error. Wait for the
      // actual bootstrap before delivering the document, and deliver once.
      const receive=e=>{
        if (e.data!=='dsh-panel-ready' || e.origin!==address.origin ||
            !e.source || e.source!==frame.current?.contentWindow) return
        clear()
        e.source.postMessage({type:'dsh-panel-document',source},address.origin)
        setReady(true)
      }
      const timer=setTimeout(()=>{clear();setAddress(false)},3000)
      function clear() {
        clearTimeout(timer)
        window.removeEventListener('message',receive)
      }
      window.addEventListener('message',receive)
      return clear
    },[address,source,readOnly])
    React.useEffect(()=>{
      if (ready && serve && !readOnly) return serve(ctx,sessionId,frame.current,project?panelKey:undefined)
    },[ready,serve,sessionId,readOnly,project,panelKey])
    const props={ref:frame,title,style,referrerPolicy:'no-referrer'}
    // Never use allow-same-origin on srcDoc. A snapshot cannot overwrite the
    // saved state of the running version.
    if (readOnly || address===false) return h(React.Fragment,null,
      !readOnly && h('div',{role:'status'},'组件存储暂不可用，当前为临时预览。'),
      h('iframe',{...props,key:'temporary',sandbox:'allow-scripts',srcDoc:source,onLoad:()=>setReady(true)}))
    if (!address) return null
    return h('iframe',{...props,key:address.href,src:address.href,sandbox:'allow-scripts allow-same-origin'})
  }
}
