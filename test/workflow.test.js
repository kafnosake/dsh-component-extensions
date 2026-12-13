import { test } from 'node:test'
import assert from 'node:assert/strict'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { apply, componentPolicy } from '../src/host.js'
import {
  createSession, destination, nextLabel, bindConversion, mainSession, marketKey, packageFor,
  prepare, readHtml, readLibrary, submitFirst,
} from '../src/model.js'

const uid = 'aabbccddeeff0011'
const entry = { module: 'gallery-view', slot: 'conversation.view', id: 'gallery', label: '画廊' }
const item = { ...entry, packageName: 'image-bundle', sessionId: 'session-1' }

test('a fresh owner profile gets a host home even when the client connection has no home field',async()=>{
  let rpc
  const folder=join(tmpdir(),randomUUID())
  apply({
    inject(keys,fn){fn({
      get:name=>name==='dshPath' ? ()=>folder : undefined,
      connection:{rpc:{handle(path,fn){rpc=fn}}},
    })},
    on(){},systemPrompt:{getSectionOrder:()=>0,section(){}},
  })
  const signal=new AbortController().signal
  const result=await rpc('snapshot',{},signal,{principal:{kind:'owner'}})
  assert.equal(result.value.home,homedir())
  assert.deepEqual(result.value.items,[])
  assert.equal((await rpc('snapshot',{},signal,{principal:{kind:'guest'}})).ok,false)
})

test('workspace paths are isolated and cannot escape via the component label', () => {
  assert.equal(destination('D:\\work', '计数器', uid), 'D:\\work\\计数器.ecs-' + uid)
  assert.equal(destination('/tmp/test', 'a/b*c', 'plugin-' + uid), '/tmp/test/a b c.ecs-plugin-' + uid)
  for (const root of ['.', 'D:relative', '/a/../b', '', '\\\\server\\x']) {
    assert.throws(() => destination(root, 'a', uid))
  }
  for (const label of ['NUL', 'CON.txt', '..', ' ? ']) assert.throws(() => destination('/tmp', label, uid))
})

test('only the dedicated component workspaces get a prompt and workspace registration', async () => {
  const jobs = []
  const ctx = {
    workspaceRegistry: {
      async create(path, name) {
        jobs.push({ path, name })
        return { sessionIds: [], async attachSession(id) { jobs.push(id) } }
      },
    },
    systemPrompt: { getSectionOrder: () => 1, section() {} },
    inject() {},
    on(name, fn) { assert.equal(name, 'session/created'); this.fire = fn },
  }
  apply(ctx)
  ctx.fire({id:'other', header:{cwd:'/unrelated'}})
  const session = { id: 'new', header: { cwd: destination('/tmp', '测试', uid) } }
  ctx.fire(session)
  ctx.fire(session)
  assert.match(componentPolicy({session}), /component\.html/)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(jobs, [{path:session.header.cwd, name:'组件 · 测试'}, 'new'])
  session.header.cwd = destination('/tmp', '画廊', 'plugin-' + uid)
  assert.match(componentPolicy({session}), /plugin\//)
  session.header.origin = 'subagent'
  assert.equal(componentPolicy({session}), '')
  assert.equal(componentPolicy({session:{header:{cwd:'/unrelated'}}}), '')
})

test('a translated caption never changes identity and separate plugin entries are distinct', async () => {
  assert.equal(marketKey(entry), marketKey({...entry, label:'Gallery'}))
  assert.notEqual(marketKey(entry), marketKey({...entry, id:'other'}))
  const bundles = [{ name:'image-bundle', rows:[{moduleName:entry.module}] }]
  const ctx = {get: () => ({listBundles: async () => ({ok:true, value:bundles})})}
  assert.equal(await packageFor(ctx, entry.module), 'image-bundle')
  bundles.push({name:'second',rows:bundles[0].rows})
  await assert.rejects(packageFor(ctx,entry.module))
  await assert.rejects(packageFor({get:()=>null}, 'invalid]('))
})

test('market session uses Creator if available, then explicitly submits only to the selected session', async () => {
  const sends = []
  const ctx = {
    get: name => name === 'remote.agentPresets' && {list:async () => ({ok:true,value:{presets:[{id:'cordis'}]}})},
    sessions: {
      create: async o => o,
      using: async (id, opts, run) => run({binding:{session:{prompt:(parts, mode) => {
        sends.push({id,parts,mode});return {ok:true}
      }}}}),
    },
  }
  assert.deepEqual(await createSession(ctx,'/scratch',true),{cwd:'/scratch',agentPreset:'cordis'})
  assert.deepEqual(await createSession(ctx,'/scratch',false),{cwd:'/scratch'})
  assert.equal(sends.length,0)
  await assert.rejects(submitFirst(ctx,item,'   '))
  await submitFirst(ctx,item,'增加筛选按钮')
  assert.equal(sends.length,1)
  assert.equal(sends[0].id,item.sessionId)
  assert.match(sends[0].parts[0].text, /dsh-plugin:image-bundle/)
  assert.match(sends[0].parts[0].text, /增加筛选按钮/)
  assert.equal(sends[0].parts[0].text, '@[image-bundle](dsh-plugin:image-bundle) 「画廊」增加筛选按钮')
})

test('automatic names also avoid components removed from the visible list', () => {
  assert.equal(nextLabel([]), '新组件')
  assert.equal(nextLabel([{label:'新组件',closed:true},{label:'新组件 2'}]), '新组件 3')
})

test('conversion binds only a live owner session, without touching any drafts or project files', async () => {
  let handle, section
  const session = {id:'example',header:{cwd:'/workspace'}}
  const ctx = {
    inject(keys,fn){fn({sessions:{get:id=>id===session.id && session},connection:{rpc:{handle(path,fn){handle=fn}}}})},
    on(){},
    systemPrompt:{getSectionOrder:()=>0,section(config){section=config.text}},
  }
  apply(ctx)
  const info = {sessionId:session.id,key:uid,file:'.dsh-components/'+uid+'/index.html'}
  const signal = new AbortController().signal
  const owner = {principal:{kind:'owner'}}
  assert.equal(section({session}), '')
  assert.equal(handle('bind',info,signal,{principal:{kind:'guest'}}).ok,false)
  assert.equal(handle('bind',{...info,key:'../other'},signal,owner).ok,false)
  assert.equal(handle('bind',{...info,sessionId:'unrelated'},signal,owner).ok,false)
  assert.equal(section({session}), '')
  const client = {connection:{rpc:{call:(path,method,data,s)=>handle(method,data,s,owner)}}}
  await bindConversion(client,info)
  assert.ok(section({session}).includes(info.file))
  assert.equal(section({session:{...session,id:'another'}}),'')
  await bindConversion(client,info,'unbind')
  assert.equal(section({session}),'')
})

test('explicit application review appends to the original draft without sending', async () => {
  const prompt = '请检查开发副本的差异和验证结果。'
  const binding = {}
  const ctx = {
    sessions: {
      using: async (id,opts,fn) => fn({binding}),
      list: {getSnapshot:()=>({byId:{s:{id:'s',retainedBy:{mainView:1}}}})},
    },
    conversation: {input:{requestDraftInitialization(b, opts) {
      assert.equal(b,binding)
      assert.equal(opts.whenDraftExists,'append')
      assert.equal(opts.prompt,prompt)
      return 'applied'
    }}},
  }
  assert.equal(mainSession(ctx),'s')
  assert.equal(await prepare(ctx,'s',prompt,'append'),'applied')
})

test('preview requires full UTF-8 document within the read limit', async () => {
  const result = {ok:true, value:{data:new TextEncoder().encode('<b>你好</b>'),eof:true}}
  const ctx = {get:()=>({readBytes:async()=>result})}
  assert.equal(await readHtml(ctx,item),'<b>你好</b>')
  result.value.eof=false
  await assert.rejects(readHtml(ctx,item))
  result.ok=false
  result.error={code:'workspace-file/not-found'}
  assert.equal(await readHtml(ctx,item),null)
  result.error={code:'permission-denied',message:'denied'}
  await assert.rejects(readHtml(ctx,item),/denied/)
  assert.deepEqual(readLibrary({getItem:()=>null}),{items:[]})
  assert.deepEqual(readLibrary({getItem:()=>'{invalid'}),{items:[]})
})
