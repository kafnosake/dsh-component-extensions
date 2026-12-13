// Loopback-only deterministic Messages fixture for isolated DSH testing.
// No outbound connections. It only writes via DSH's regular write tool in a
// disposable test session whose input contains the explicit test marker.
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'

// Exercise the actual model -> DSH -> preview -> model path on the fixture
// counter or a disposable copy of a canvas. Never used by the plugin itself.
function liveStep(messages) {
  const start = messages.findLastIndex(m=>m.role==='user' && JSON.stringify(m.content).includes('ECS-LIVE'))
  if (start < 0) return null
  const blocks = messages.slice(start).flatMap(m=>m.content)
  const actions = blocks.filter(b=>b.type==='tool_use' && b.name==='component_ui').length
  const last = blocks.findLast(b=>b.type==='tool_result')?.content
  let snapshot
  try { snapshot = JSON.parse(typeof last==='string' ? last : last?.[0]?.text) } catch {}
  if (JSON.stringify(messages[start]).includes('ECS-LIVE-CANVAS')) {
    const cs = snapshot?.controls || []
    const from = cs.find(c=>c.kind==='out' && c.node?.includes('霓虹城市'))?.id
    const to = cs.find(c=>c.kind==='in' && c.node?.includes('主视觉'))?.id
    if ([0,2,4,6].includes(actions)) return {args:{action:'inspect'}}
    if (actions === 1) return {args:{action:'click',target:cs.find(c=>c.label.includes('适应全部'))?.id}}
    if (actions === 3 && from && to) return {args:{action:'connect',target:from,to}}
    const linked = snapshot?.edges?.some(e=>e.from===from && e.to===to)
    if (actions === 5 && linked) return {args:{action:'click',target:cs.find(c=>c.label.includes('按连线依赖'))?.id}}
    return {text:linked && /取消生成|生成中/.test(snapshot.text)
      ? '已把「霓虹城市」接到「主视觉」，并启动了画布的演示流程。' : '未验证画布运行状态'}
  }
  if (actions === 0 || actions === 2) return {args:{action:'inspect'}}
  if (actions === 1) {
    const target = snapshot?.controls?.find(c=>c.label==='加一')?.id
    if (target) return {args:{action:'click',target}}
  }
  return {text:snapshot?.text ? '读到组件内容 · '+snapshot.text : '未读到计数器'}
}

const server = createServer(async (req, res) => {
  if (req.method === 'GET') {
    res.setHeader('Content-Type', 'application/json')
    return res.end(JSON.stringify({data: [{id:'deepseek-flash',object:'model'}]}))
  }
  try {
    let body = ''
    for await (const chunk of req) body += chunk
    const input = JSON.parse(body)
    const transcript = JSON.stringify(input.messages)
    const test = transcript.includes('ECS-DEMO')
    const calls = transcript.match(/ecs_fixture_[a-f0-9-]+/g)
    const second = transcript.includes('ECS-DEMO-2')
    const ready = test && (second ? new Set(calls).size < 2 : !calls)
    const permits = input.tools?.some(tool => tool.name === 'write')
    const live = liveStep(input.messages)
    const available = input.tools?.some(tool=>tool.name==='component_ui')
    const question = input.messages.findLastIndex(m=>m.role==='user' && JSON.stringify(m.content).includes('ECS-WAIT'))
    const ask = question>=0 && !input.messages.slice(question).some(m=>JSON.stringify(m.content).includes('"name":"ask_user_question"'))
    const use = question>=0 ? ask : live ? Boolean(available && live.args) : ready && permits
    console.log('Test request', req.url, 'write', !!permits, 'demo', test, 'component_ui', !!available, 'call', live?.args?.action || !!use)
    const id = 'msg_' + randomUUID()
    const html = '<!doctype html><meta charset="utf-8"><style>body{margin:32px;font-family:system-ui;color:#16423d;background:#f3f6f5}button{color:white;background:#197060;padding:10px 18px;border:0;border-radius:10px;font:inherit;cursor:pointer}output{font-size:40px;display:block;margin-bottom:24px}</style><h2>计数器</h2><output>0</output><button>加一</button><script>let n=document.querySelector("output");document.querySelector("button").onclick=()=>n.value++</script>' + (second ? '<button onclick="n.value=0">重置</button>' : '')
    // DSH also sends changes to a previously admitted system section as
    // in-transcript updates, after the cached initial system instructions.
    const sections = JSON.stringify(input.system ?? '') + transcript
    const file = sections.match(/\.dsh-components\/[0-9a-f]{16}\/index\.html/g)?.at(-1) || 'component.html'
    const title = transcript.includes('ECS-DEMO-ICON')
      ? '<title>节拍记录</title><meta name="dsh-icon" content="music">' : '<title>随手计数</title>'
    const args = ask ? {questions:[{id:'sample',question:'是否继续计数？',options:[
      {label:'继续计数',description:'保持现有数字。'},{label:'暂停计数',description:'停止本次演示。'},
    ]}]} : live?.args || {file_path:file, content:html.replace('<style>', title+'<style>')}
    const tool = {type:'tool_use',id:'ecs_fixture_'+randomUUID(),name:ask?'ask_user_question':live?'component_ui':'write'}
    const text = live ? live.text || '缺少组件工具' : test ? '测试完成，请检查组件预览。' : '测试会话'
    const message = {id,model:input.model,role:'assistant',type:'message',content:[],usage:{input_tokens:32,output_tokens:12},stop_reason:use?'tool_use':'end_turn',stop_sequence:null}
    if (!input.stream) {
      res.setHeader('Content-Type','application/json')
      return res.end(JSON.stringify({...message,content:[{type:'text',text}]}))
    }
    res.writeHead(200, {'Content-Type':'text/event-stream','Cache-Control':'no-cache'})
    const emit = (type,fields={}) => res.write('event: '+type+'\ndata: '+JSON.stringify({type,...fields})+'\n\n')
    emit('message_start',{message:{...message,stop_reason:null}})
    emit('content_block_start',{index:0,content_block:use?{...tool,input:{}}:{type:'text',text:''}})
    emit('content_block_delta',{index:0,delta:use?{type:'input_json_delta',partial_json:JSON.stringify(args)}:{type:'text_delta',text}})
    emit('content_block_stop',{index:0})
    emit('message_delta',{delta:{stop_reason:message.stop_reason,stop_sequence:null},usage:{output_tokens:12}})
    emit('message_stop')
    res.end()
  } catch { res.writeHead(400); res.end() }
})
server.listen(18368,'127.0.0.1',()=>console.log('Test model ready'))
