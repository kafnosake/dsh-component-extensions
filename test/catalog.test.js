import {test} from 'node:test'
import assert from 'node:assert/strict'
import {catalogEntry} from '../src/storage.js'
import {readLibrary} from '../src/model.js'
import {sidebarVisibility} from '../src/catalog.js'
import { componentRoot, workspaceRows, componentState, setComponentState, pendingLabel, requestSnapshot, retireWorkspace } from '../src/catalog.js'

test('hiding works before a host upgrade and syncs only the last local choice afterwards',async()=>{
  const cache={items:[]}, writes=[]
  const open=state=>sidebarVisibility(state,()=>{},async(key,hidden)=>writes.push([key,hidden]))
  const old=open(cache)
  await old.restore({})
  await old.set('A',true)
  await old.set('B',true)
  await old.set('B',false)
  const reopened=structuredClone(cache)
  await open(reopened).restore({})
  assert.deepEqual(reopened.hidden,['A'])
  assert.deepEqual(writes,[])
  await open(reopened).restore({hidden:['B','C']})
  assert.deepEqual(reopened.hidden,['C','A'])
  assert.deepEqual(writes,[['A',true],['B',false]])
  await open(reopened).restore({hidden:['C','A']})
  assert.equal(writes.length,2)
})

test('a temporarily missing directory handler recovers on a fresh read', async () => {
  let calls = 0
  const snapshot = {ok:true,value:{items:[],grants:[]}}
  const rpc = {async call(path,method,data,signal) {
    assert.deepEqual([path,method,data],['/component-sessions','snapshot',{}])
    assert.equal(signal.aborted,false)
    if (++calls === 1) throw Error('transport failure for /component-sessions/snapshot: HTTP 405')
    return snapshot
  }}
  assert.equal(await requestSnapshot(rpc,new AbortController().signal),snapshot)
  assert.equal(calls,2)
})

test('catalog retries stop on disposal, access denial, storage errors and persistent outages', async () => {
  const failure = code => Error('transport failure for /component-sessions/snapshot: HTTP ' + code)
  for (const code of [403,405,503]) {
    const life = new AbortController()
    let calls = 0
    const rpc = {async call() {
      calls++
      if (code === 503) setTimeout(()=>life.abort(),5)
      throw failure(code)
    }}
    await assert.rejects(requestSnapshot(rpc,life.signal), code === 503 ? {name:'AbortError'} : /HTTP/)
    assert.equal(calls,code === 405 ? 4 : 1)
  }
  const denied = {ok:false,error:{message:'catalog storage failed'}}
  let calls = 0
  const result = await requestSnapshot({async call(){ calls++; return denied }},new AbortController().signal)
  assert.equal(result,denied)
  assert.equal(calls,1)
})

test('the component directory is independent, keeping custom paths intact', () => {
  const home = 'C:\\Users\\tester'
  const root = home + '\\dsh-plugins\\components'
  assert.equal(componentRoot(undefined,home), root)
  assert.equal(componentRoot('D:/dsh-plugins/workspaces',home), root)
  assert.equal(componentRoot('D:/my-components',home), 'D:/my-components')
  assert.equal(componentRoot('D:\\dsh-plugins\\components',home),'D:\\dsh-plugins\\components')
  assert.equal(componentRoot('','/home/me/'),'/home/me/dsh-plugins/components')
  assert.throws(()=>componentRoot('',''),/主目录/)
})

test('legacy preview composer flags are retired without losing component identity', () => {
  const raw = {key:'0123456789abcdef',sessionId:'one',file:'component.html',label:'番茄钟'}
  for (const hideInput of [true,false]) {
    assert.equal('hideInput' in catalogEntry({...raw,hideInput}),false)
    const cache = {getItem:()=>JSON.stringify({items:[{...raw,hideInput}]})}
    assert.deepEqual(readLibrary(cache).items,[raw])
  }
})

test('the durable catalog stores identity and state only, with a bounded panel path', () => {
  const raw = {key:'0123456789abcdef', sessionId:'s',file:'component.html',label:'计数器',
    draft:'secret',html:'<script/>',messages:['private'],closed:true}
  const record = catalogEntry(raw)
  assert.equal(record.closed,true)
  for (const field of ['draft','html','messages']) assert.equal(field in record,false)
  assert.throws(()=>catalogEntry({...raw,file:'../unrelated.html'}))
  assert.throws(()=>catalogEntry({...raw,key:'../unrelated'}))
  assert.throws(()=>catalogEntry({...raw,packageName:'test-plugin'}))
})

test('the list distinguishes selection and archive, even with old open/closed flags', () => {
  const item = { key:'k', sessionId:'s', closed:true }
  assert.equal(componentState(item, 't'), 'listed')
  assert.equal(componentState({}, undefined), 'listed')
  setComponentState(item,'open')
  assert.equal(componentState(item,'s'), 'current')
  assert.equal(componentState(item,'t'), 'listed')
  setComponentState(item,'closed')
  assert.equal(componentState(item,'t'), 'listed')
  setComponentState(item,'archived')
  assert.equal(componentState(item,'s'), 'archived')
  setComponentState(item,'open')
  assert.deepEqual(item,{key:'k',sessionId:'s',closed:false,archived:false})
})

test('deleting a generated component keeps its chat and any project or sibling workspace',async()=>{
  const item={file:'component.html',cwd:'D:/demo/计数.ecs-0123456789abcdef',sessionId:'a'}
  const space={title:'组件 · 计数',workspaceId:'w',sessionIds:['a','b'],path:item.cwd}
  const calls=[]
  const sessions={b:{blank:true}}
  const ctx={sessions:{list:{getSnapshot:()=>({byId:sessions})}},workspaces:{
    list:{getSnapshot:()=>({items:[space]})},archiveSession:id=>calls.push('archive '+id),delete:id=>calls.push('remove '+id),
  }}
  await retireWorkspace(ctx,{...item,originCwd:'D:/original'})
  await retireWorkspace(ctx,{...item,file:'.dsh-components/0123456789abcdef/index.html'})
  await retireWorkspace(ctx,{...item,cwd:'D:/other'})
  assert.deepEqual(calls,[])
  await retireWorkspace(ctx,item)
  assert.deepEqual(calls,['archive a','remove w'])
  calls.length=0
  sessions.b.title='other conversation'
  await retireWorkspace(ctx,item)
  assert.deepEqual(calls,['archive a'])
})

test('a blue dot is reserved for native requests awaiting a user decision',()=>{
  for (const status of [undefined,{}, {running:true}, {completionUnread:true},
    {pendingInteraction:{kind:'background'}}, {pendingInteraction:null,completionFailed:true}]) {
    assert.equal(pendingLabel(status),'')
  }
  const status = {running:true,completionUnread:true}
  for (const [kind,label] of [['approval','等待审批'],['plan-review','计划待审'],['question','等待回答']]) {
    status.pendingInteraction = {kind}
    assert.equal(pendingLabel(status), label)
    delete status.pendingInteraction
    assert.equal(pendingLabel(status), '')
  }
})

test('only remove duplicate sidebar rows with a matching workspace path, suffix AND session', () => {
  const cwd = 'D:/dsh-plugins/components/画廊.ecs-plugin-0123456789abcdef'
  const item = {sessionId:'s',cwd}
  const space = {workspaceId:'w',path:cwd.replaceAll('/', '\\'),sessionIds:['s']}
  const list = items => workspaceRows(items,[space])
  assert.deepEqual(list([item]), ['workspace:w','session:s'])
  assert.deepEqual(list([{...item,closed:true}]), ['workspace:w','session:s'])
  assert.deepEqual(list([{...item,sessionId:'other'}]), [])
  assert.deepEqual(list([{...item,cwd:cwd+'-moved'}]), [])
  assert.deepEqual(list([{sessionId:'s', file:'.dsh-components/a/index.html'}]), [])
  assert.deepEqual(workspaceRows([item],[{...space,sessionIds:['s','ordinary']}]), ['session:s'])
  const withBlank = [{...space,sessionIds:['s','extra']}]
  assert.deepEqual(workspaceRows([item],withBlank,{extra:{blank:true}}),['workspace:w','session:s','session:extra'])
  for (const extra of [{blank:false},{blank:true,title:'我的项目'},{blank:true,running:true}]) {
    assert.deepEqual(workspaceRows([item],withBlank,{extra}),['session:s'])
  }
  assert.deepEqual(workspaceRows([{...item,cwd:'D:/project'}],[{...space,path:'D:/project'}]), [])
})
