import {iconFor} from './icons.js'

export function registerSettings(ctx,React,Button,api) {
  const h = React.createElement
  function Settings() {
    const entries = React.useSyncExternalStore(api.subscribe, api.getRows)
    const [pending,setPending] = React.useState('')
    return h('section',{'aria-label':'DSH 组件扩展',style:{paddingBlock:14}},
      h('h3',{style:{fontSize:16,fontWeight:600,margin:0}},'DSH 组件扩展'),
      h('p',{style:{fontSize:13,lineHeight:1.6,margin:'6px 0 14px',color:'var(--dsw-alias-label-secondary)'}},
        '加入后，入口会移到左侧「组件」。拖到会话里即可使用，解除管理后恢复原入口。'),
      !entries.length && h('p',null,'暂无可接入的顶部插件。'),
      entries.map(row=>{
        const {color,path} = iconFor(row)
        const label = row.managed ? '解除管理' : '加入组件列表'
        return h('div',{key:row.key,style:{display:'flex',alignItems:'center',gap:11,paddingBlock:12,
          borderTop:'1px solid var(--dsw-alias-border-l3, #8883)'}},
          h('svg',{viewBox:'0 0 24 24',width:24,height:24,fill:'none',stroke:'white',strokeWidth:1.8,
            strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true,style:{padding:3,borderRadius:7,background:color,flex:'none'}},
            h('path',{d:path})),
          h('div',{style:{flex:1,minWidth:0,overflowWrap:'anywhere'}},
            h('div',{style:{fontSize:14,fontWeight:500}},row.label),
            h('div',{style:{fontSize:12,marginTop:3,color:'var(--dsw-alias-label-tertiary)'}},row.module)),
          h(Button,{size:'sm',variant:row.managed?'ghost':'outline','aria-label':label+' · '+row.label,disabled:!!pending,
            async onClick(){
              setPending(row.key)
              try { await api.associate(row.key,!row.managed) } finally { setPending('') }
            }},label))
      }))
  }
  return ctx.slots.inject('plugins.bundle.config',()=>ctx.slots.register({
    name:'plugins.bundle.config',key:'dsh-component-sessions',
  },Settings))
}
