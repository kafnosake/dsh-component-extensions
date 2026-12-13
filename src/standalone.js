// This function is serialized into each independent package. Its only runtime
// dependencies are React, DSH's connection and the conversation view slot.
export function standaloneClient(name, viewId, label, head,createFrame,apiOrigins) {
  window.__ModuleLoader__.load({
    id:name,
    factory(require) {
      const React = require('react')
      const h = React.createElement
      return {
        inject:['slots','connection'],
        apply(ctx) {
          const Frame=createFrame(React,ctx,head,apiOrigins)
          const subscribe = update => {
            window.addEventListener('dsh-panel-editor-change',update)
            return ()=>window.removeEventListener('dsh-panel-editor-change',update)
          }
          function Panel({sessionId}) {
            const editor = React.useSyncExternalStore(subscribe,()=>
              window[Symbol.for('dsh.panel.editor.v1')]?.(sessionId,name) || null)
            const [data,setData] = React.useState(null)
            React.useLayoutEffect(()=>{
              if (editor) editor.shown(sessionId)
            },[sessionId,editor])
            React.useEffect(()=>{
              if (editor) return
              const controller = new AbortController()
              const {signal} = controller
              const refresh = () => ctx.connection.rpc.call('/'+name,'read',{},signal)
                .then(r=>{ if (!signal.aborted) setData(r.ok ? r.value : {error:true}) })
                .catch(()=>{ if (!signal.aborted) setData({error:true}) })
              void refresh()
              const changed = e=>{ if (e.detail === name) void refresh() }
              window.addEventListener('dsh-panel-published',changed)
              return ()=>{controller.abort();window.removeEventListener('dsh-panel-published',changed)}
            },[editor])
            if (editor) return h('span',{className:'ecs-marker',hidden:true})
            if (!data) return null
            if (data.error) return h('p',{role:'alert'},'未能加载组件文件。')
            return h(Frame,{key:data.html,title:label,route:'/'+name,panelKey:name.slice(10),html:data.html,
              style:{display:'block',border:0,width:'100%',height:'100%',minHeight:'min(420px,60vh)',flex:'1 1 auto'}})
          }
          ctx.slots.inject('conversation.view',()=>ctx.slots.register({
            name:'conversation.view',id:viewId,order:6,label,
          },Panel))
        },
      }
    },
  })
}
