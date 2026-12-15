// DSH keeps the normal input (including attachments and the Lexical draft)
// mounted under a temporary composer. A first message has no Session yet.
const css = `
/* A third-party page may set display:none directly on DSH's composer.
   Only reveal it while its own chat is actually in use. */
[data-conversation-variant="main"] .ecs-host[data-page]:has([data-chat-aside]) [data-conversation-scroll] > [data-composer-seat],
[data-conversation-variant="main"] [data-conversation-scroll] > [data-composer-seat]:has(.ecs-first) {
  display: block !important;
}
/* Before the first message DSH has no chat aside. Keep the native hero
   composer visible even if the page plugin hid its seat with inline CSS. */
[data-conversation-variant="main"] .ecs-host[data-project][data-page][data-draft=chat]
  .ecs-conversation [data-conversation-scroll] > [data-composer-seat] {
  display: flex !important;
}
.ecs-first {
  padding: 0 var(--dsh-composer-side-clearance, 20px) 18px;
  font-size: var(--dsh-content-font-size, 14px);
}
.ecs-first form {
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l2);
  box-sizing: border-box; margin: 0 auto; width: 100%; max-width: var(--dsh-composer-card-max-width, 760px);
  background: var(--dsw-specific-input-major, Canvas); color: var(--dsw-alias-label-primary, CanvasText);
  border-radius: var(--dsw-radius-panel, 20px); box-shadow: var(--dsw-elevation-soft, 0 0 0 1px #8883, 0 3px 14px #0001);
  padding: 10px 10px 8px 16px;
}
.ecs-first textarea {
  display: block; width: 100%; background: none; border: 0; padding: 0; margin: 0 0 10px;
  font: inherit; line-height: calc(24px + var(--dsh-content-font-delta, 0px)); color: inherit;
  max-height: min(30dvh, 210px); resize: none; outline: none; field-sizing: content; min-height: 24px;
}
.ecs-first textarea::placeholder { color: var(--dsw-alias-label-tertiary, GrayText); }
.ecs-first footer { display: flex; gap: 8px; align-items: center; font-size: 13px; color: var(--dsw-alias-label-secondary, GrayText); }
.ecs-first .ecs-target { display: flex; flex: 1; gap: 6px; align-items: center; min-width: 0; }
.ecs-first .ecs-target span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ecs-first button {
  font: inherit; color: inherit; background: none; padding: 4px 8px; border: 0; border-radius: var(--dsw-radius-sm, 6px); cursor: pointer;
}
.ecs-first button:hover { background: var(--dsw-alias-interactive-bg-hover, #8882); }
.ecs-first button[type=submit] {
  display: grid; place-items: center; border-radius: 50%; padding: 0; width: 30px; height: 30px;
  color: white; background: var(--dsw-alias-state-business-primary, #4777ee);
}
.ecs-first button:disabled { opacity: .42; cursor: default; }
.ecs-first [role=alert] { color: var(--dsw-alias-state-danger-primary, #cf5348); font-size: 13px; margin-bottom: 6px; }
[data-conversation-content][data-conversation-variant=main][data-content-phase=hero][data-conversation-session]
  [data-conversation-scroll] > [data-composer-seat]:has(.ecs-first-view) {
  display:flex !important; box-sizing:border-box; position:absolute !important; inset:0 !important;
  height:100%; min-height:0; flex-direction:column; margin:0; padding-top:0;
}
.ecs-first-view { flex:1 1 0; min-height:0; overflow:auto; display:flex; flex-direction:column; }
.ecs-first-view + .ecs-first { flex:none; padding-top:10px; }
`

export function mountComposer(ctx, React, api) {
  const h = React.createElement
  const style = document.createElement('style')
  style.textContent = css
  document.head.append(style)
  const placeholder = ctx.slots.inject('conversation.input.placeholder', () => ctx.slots.register({
    name: 'conversation.input.placeholder', priority: -10,
    select: ({sessionId}) => api.getItem(sessionId) ? { id:sessionId } : null,
  }, ({sessionId}) => {
    const item = React.useSyncExternalStore(api.subscribe, () => api.getItem(sessionId))
    if (item?.dedicated) return '与「' + item.label + '」对话…'
    if (item?.packageName) return '想怎么改「' + item.label + '」？'
    return item?.html ? '让 AI 操作或修改组件…' : '描述你想要的组件…'
  }))

  class PreviewBoundary extends React.Component {
    state={failed:false}
    static getDerivedStateFromError() { return {failed:true} }
    render() {
      return this.state.failed ? h('div',{role:'status'},'这个页面需要在有消息的会话中打开。') : this.props.children
    }
  }
  function begin(origin, draft, blank) {
    // Side previews already host the page, including in an empty session.
    const view=!draft.panel && blank && draft.item.slot==='conversation.view' &&
      ctx.slots.entriesOfSlot?.('conversation.view').find(v=>v.module===draft.item.module && v.options.id===draft.item.id)
    function FirstMessage(props) {
      const [text, setText] = React.useState(draft.text)
      const [error, setError] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const input = React.useRef(null)
      React.useLayoutEffect(() => { if (!draft.panel) input.current?.focus({preventScroll:true}) }, [])
      const cancel = () => { if (!draft.sending) api.cancel() }
      async function send(e) {
        e.preventDefault()
        if (!text.trim() || draft.sending) return
        draft.sending = true
        setBusy(true)
        setError('')
        try { await api.submit(draft, text.trim()) }
        catch (cause) {
          setError(cause?.message || String(cause))
          setBusy(false)
          requestAnimationFrame(() => input.current?.focus())
        } finally { draft.sending = false }
      }
      const label = draft.item.label
      const svg = d => h('svg', { width:16, height:16, viewBox:'0 0 16 16', fill:'none', stroke:'currentColor',
        strokeWidth:1.45, strokeLinecap:'round', strokeLinejoin:'round','aria-hidden':true },h('path',{d}))
      const form=h('div', {className:'ecs-first'},
        h('form', {onSubmit:send, 'aria-label':'修改' + label, 'aria-busy':busy},
          h('textarea', { ref:input, rows:1, value:text, readOnly:busy, 'aria-label':'修改需求',
            placeholder:'想怎么改「' + label + '」？',
            onChange(e) { draft.text = e.target.value; setText(draft.text) },
            onKeyDown(e) {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); cancel() }
              if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
                e.preventDefault()
                e.stopPropagation()
                e.currentTarget.form.requestSubmit()
              }
            },
          }),
          error && h('div', {role:'alert'},error),
          h('footer', null,
            h('div', {className:'ecs-target', title:'首次发送时创建独立工作区，保留原插件和当前会话草稿'},
              svg('M10.5 3.5 12 2l2 2-1.5 1.5m-2-2-8 8-.5 2.5 2.5-.5 8-8m-2-2 2 2'),
              h('span', null, label + ' · 独立会话')),
            h('button', {type:'button', title:'Esc', onClick:cancel, disabled:busy}, '取消'),
            h('button', {type:'submit', disabled:busy || !text.trim(), 'aria-label':'发送修改需求', title:'发送'},
              svg('M8 14V2M3 7l5-5 5 5')))))
      if (!view) return form
      return h(React.Fragment,null,h('div',{className:'ecs-first-view'},
        h(PreviewBoundary,null,h(view.component,props))),form)
    }
    if (draft.panel) {
      draft.Form=FirstMessage
      return
    }
    return ctx.slots.inject('conversation.composer', () => ctx.slots.register({
      name: 'conversation.composer', priority: -20,
      ...(view && {store:view.store,inject:view.inject,locale:view.locale}),
      select: ({sessionId, pendingInteraction}) => sessionId === origin && !pendingInteraction ? { active:true } : null,
    }, FirstMessage))
  }
  return { begin, dispose(){ placeholder(); style.remove() } }
}
