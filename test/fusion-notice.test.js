import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {apply} from '../src/host.js'

const owner='0123456789abcdea', canvas='0123456789abcdeb', gallery='0123456789abcdec'
const user={role:'user',source:{kind:'user'},content:[{type:'text',text:'接着写下一幕。'}]}

async function fixture(t) {
  const folder=await mkdtemp(join(tmpdir(),'fusion-notice-'))
  t.after(()=>rm(folder,{recursive:true,force:true}))
  const events=[]
  const editor={id:'story',header:{cwd:'/demo/story.ecs-'+owner},snapshotEvents:()=>events}
  const project={id:'elsewhere',header:{cwd:'/demo/project'}}
  function start(){
    const listeners={}
    let handler,section,tools
    apply({
      inject(keys,init){init({
        get:name=>name==='dshPath' ? ()=>folder : undefined,
        on(name,fn){(listeners[name]??=[]).push(fn)},
        connection:{rpc:{handle(path,fn){handler=fn}}},
        sessions:{get:id=>[editor,project].find(s=>s.id===id)},
        tools:{include(provider){tools=provider}},
      })},
      on(){},systemPrompt:{getSectionOrder:()=>1,section(s){section=s.text}},
    })
    const call=async(method,data={})=>{
      const result=await handler(method,data,new AbortController().signal,{principal:{kind:'owner'}})
      assert.equal(result.ok,true,method+' '+(result.error?.message || ''))
      return result.value
    }
    return {
      call,section:()=>section({session:editor}),
      hasTool:()=>!!tools.get('component_ui',{session:editor}),
      fuse:(key=canvas,enabled=true,label='无限画布')=>call('fusion',{owner,key,enabled,label}),
      mount:(members=[owner,canvas],session=editor)=>call('activate',{
        sessionId:session.id,key:owner,members,token:'mount',project:session===project,
      }),
      async step({session=editor,messages=[user],rejected=false,aborted=false}={}){
        const signal=aborted?AbortSignal.abort():new AbortController().signal
        const next=async()=>rejected?{kind:'reject'}:{kind:'enter',messages}
        const [hook]=listeners['agent/pre-step']||[]
        const decision=hook?await hook({agent:{session},messages,signal},next):await next()
        if(rejected){assert.equal(decision.kind,'reject');return []}
        assert.deepEqual(decision.messages.slice(0,messages.length),messages)
        return decision.messages.slice(messages.length)
      },
      async commit(message,session=editor) {
        const event={type:'user/message',data:message}
        if (session===editor) events.push(event)
        for(const fn of listeners['session/event']) await fn(session,event)
        await call('snapshot')
      },
    }
  }
  const app=start()
  await app.call('put',{sessionId:editor.id,key:owner,label:'剧场',file:'component.html'})
  return {app,start,project}
}

test('mounting a nested plugin does not consume the child session notice',async t=>{
  const {app,project}=await fixture(t)
  await app.call('fusion',{owner:canvas,key:gallery,enabled:true,label:'生图组件'})
  await app.fuse()
  await app.mount([owner,canvas,gallery])
  const [note]=await app.step()
  assert.match(note.content[0].text,/无限画布/)
  assert.doesNotMatch(note.content[0].text,/生图组件/)
  await app.commit(note)
  await app.call('put',{sessionId:project.id,key:canvas,label:'画布',file:'component.html'})
  await app.call('activate',{sessionId:project.id,key:canvas,members:[canvas,gallery],token:'child',project:false})
  const [child]=await app.step({session:project})
  assert.match(child.content[0].text,/生图组件/)
  await app.call('fusion',{owner:canvas,key:gallery,enabled:false})
  await assert.rejects(app.mount([owner,canvas,gallery]),/无法绑定/)
  await app.mount([owner,canvas])
  assert.deepEqual(await app.step(),[])
})

test('one fusion notice follows the next accepted human message, never a prompt preview or a tool step',async t=>{
  const {app,project,start}=await fixture(t)
  await app.fuse()
  await app.mount()
  assert.doesNotMatch(app.section(),/当前已融合组件|component_ui 的 peers/)
  assert.deepEqual(await app.step({messages:[]}),[])
  assert.deepEqual(await app.step({messages:[{source:{kind:'schedule'}}]}),[])
  assert.deepEqual(await app.step({rejected:true}),[])
  assert.deepEqual(await app.step({aborted:true}),[])
  await app.call('grant',{sessionId:project.id,key:owner,enabled:true})
  await app.mount([owner,canvas],project)
  assert.deepEqual(await app.step({session:project}),[])
  const restored=start()
  await restored.mount()
  const notes=await restored.step()
  assert.equal(notes.length,1)
  assert.notEqual(notes[0].source.kind,'user')
  assert.match(notes[0].content[0].text,/无限画布/)
  assert.match(notes[0].content[0].text,/component_ui.*peers/)
  assert.match(notes[0].content[0].text,/window\.dshComponent\.peers\(\).*call\(/)
  await restored.commit(notes[0])
  assert.deepEqual(await restored.step(),[])
  assert.equal(restored.hasTool(),true)
  await restored.fuse()
  const later=start()
  await later.mount()
  assert.deepEqual(await later.step(),[])
})

test('a new grant joins its session once and cannot consume the editor notification',async t=>{
  const {app,project,start}=await fixture(t)
  const grant=(key,enabled=true)=>app.call('grant',{sessionId:project.id,key,enabled,label:'画布'})
  await grant(owner)
  await grant(canvas)
  await grant(canvas)
  assert.deepEqual((await app.call('snapshot')).links,[])
  await app.mount([owner,canvas],project)
  const notes=await app.step({session:project})
  assert.equal(notes.length,1)
  assert.match(notes[0].content[0].text,/画布/)
  await app.fuse()
  await app.mount()
  await app.commit(notes[0],project)
  assert.equal((await app.step()).length,1)
  await grant(canvas)
  const restored=start()
  await restored.mount([owner,canvas],project)
  assert.deepEqual(await restored.step({session:project}),[])
  await grant(canvas,false)
  await grant(gallery)
  await grant(gallery,false)
  await app.mount([owner,canvas],project)
  assert.deepEqual(await app.step({session:project}),[])
})

test('uncommitted, canceled and re-established fusions stay separate; pending links share one notice',async t=>{
  const {app}=await fixture(t)
  await app.fuse()
  await app.mount()
  const [stale]=await app.step()
  assert.ok(stale)
  await app.fuse(canvas,false)
  assert.deepEqual(await app.step(),[])
  await app.fuse()
  await app.fuse(gallery,true,'画廊')
  await app.mount([owner,canvas,gallery])
  await app.commit(stale)
  const notes=await app.step()
  assert.equal(notes.length,1)
  assert.match(notes[0].content[0].text,/画廊/)
  assert.match(notes[0].content[0].text,/无限画布/)
  await app.commit(notes[0])
  await app.fuse(canvas,false)
  await app.fuse()
  await app.mount([owner,canvas,gallery])
  const [again]=await app.step()
  assert.match(again.content[0].text,/无限画布/)
  assert.doesNotMatch(again.content[0].text,/画廊/)
  await app.commit(again)
  assert.deepEqual(await app.step(),[])
})
