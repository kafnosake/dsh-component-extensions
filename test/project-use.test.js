import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {apply} from '../src/host.js'
import {createCatalog} from '../src/storage.js'
import {editorSpaces, workspaceRows} from '../src/catalog.js'
import {defaultProject, dropTarget, projectSpaces, projectView, routeNewSession, sessionForDrop} from '../src/project-use.js'
import {viewRoster, PAGE_VIEW} from '../src/library.js'
import {toolActivity,viewForTool} from '../src/tool-views.js'

const key='0123456789abcdef'
const owner={sessionId:'editor',key,cwd:'/tools/A.ecs-'+key,file:'component.html',label:'A'}
const spaces={items:[
  {workspaceId:'internal',path:owner.cwd,sessionIds:['editor']},
  {workspaceId:'project',path:'/work',sessionIds:['a','b']},
],archivedSessionIds:['b']}
async function temp(t) {
  const folder=await mkdtemp(join(tmpdir(),'dsh-project-use-'))
  t.after(()=>rm(folder,{recursive:true,force:true}))
  return folder
}

test('drop targets use stable IDs and keep workspace creation separate from attaching to a chat',()=>{
  const rows=workspaceRows([owner],spaces.items)
  const resolve=row=>dropTarget(row,spaces,{editor:{},a:{},b:{}},rows)
  assert.deepEqual(resolve('workspace:project'),{workspaceId:'project'})
  assert.deepEqual(resolve('session:a'),{sessionId:'a'})
  for (const row of ['workspace:internal','session:editor','session:b','session:missing','workspace:unknown','overflow:project']) {
    assert.equal(resolve(row),null)
  }
})

test('an old host must not create a project chat before failing to grant the component',async()=>{
  const calls=[]
  const sessions={async create(target){calls.push(target);return 'new'}}
  const old={version:2,items:[],associations:{}}
  const workspace={workspaceId:'project'}
  await assert.rejects(sessionForDrop(sessions,workspace,old.grants),/重新打开 DSH/)
  await assert.rejects(sessionForDrop(sessions,{sessionId:'a'},old.grants),/重新打开 DSH/)
  assert.deepEqual(calls,[])
  assert.equal(await sessionForDrop(sessions,{sessionId:'a'},[]),'a')
  assert.equal(await sessionForDrop(sessions,workspace,[]),'new')
  assert.deepEqual(calls,[workspace])
})

test('picker narrows a snapshot by directory and membership, never a title or a mixed project path',()=>{
  const own={...spaces.items[0],title:'project',sessionIds:['editor','sibling']}
  const other={...spaces.items[1],title:'project'}
  const snapshot={...spaces,items:[own,other]}
  const ids=editorSpaces([owner,{...owner,sessionId:'b',cwd:'/work',originCwd:'/source'}],snapshot.items)
  assert.deepEqual(ids,['internal'])
  assert.deepEqual(projectSpaces(snapshot,new Set(ids)).items,[other])
  assert.equal(projectSpaces(snapshot,new Set()),snapshot)
  assert.equal(snapshot.items.length,2)
  assert.deepEqual(editorSpaces([{...owner,sessionId:'none'}],snapshot.items),[])
})

test('global new session leaves an editor for the previous project without overriding explicit choices',()=>{
  const items=[...spaces.items,{workspaceId:'extra',path:'/extra',sessionIds:['c']}]
  const service=Object.create({startSession(id,options){return [id,options]}})
  let current='editor'
  const sessions={a:{updatedAt:30},c:{updatedAt:10}}
  const hidden=new Set(['internal'])
  assert.equal(defaultProject(items,sessions,current,hidden,[]),'project')
  const release=routeNewSession(service,()=>defaultProject(items,sessions,current,hidden,['c','a']))
  assert.deepEqual(service.startSession(undefined,{prompt:'keep'}),['extra',{prompt:'keep'}])
  assert.equal(service.startSession('project')[0],'project')
  current='a'
  assert.equal(service.startSession()[0],undefined)
  release()
  assert.equal(Object.hasOwn(service,'startSession'),false)
})

test('project grants survive hiding and reopening and vanish on release',async t=>{
  const folder=await temp(t)
  const db=createCatalog(folder)
  await db.put(owner)
  await db.grant('a',key,true)
  await db.grant('a',key,true)
  await db.grant('b',key,true)
  await db.grant('a',key,false)
  const reopened=await createCatalog(folder).snapshot()
  assert.deepEqual(reopened.grants,[['b',key]])
  assert.deepEqual(reopened.items.map(i=>i.sessionId),['editor'])
  await assert.rejects(db.grant('editor',key,true))
  await db.associate(key,false)
  assert.deepEqual((await db.snapshot()).grants,[])
  await assert.rejects(db.grant('a',key,true))
  await db.associate(key,true)
  await db.grant('b',key,true)
  await db.setHidden(key,true)
  await db.put({...owner,label:'新名字'})
  assert.deepEqual((await db.snapshot()).grants,[['b',key]])
  assert.deepEqual((await db.snapshot()).hidden,[key])
  await db.grant('a',key,true)
})

test('tab access is session local, allows multiple components, and retains unrelated views',()=>{
  let tabs=['chat','trajectory','a','b','free',PAGE_VIEW].map(id=>({id}))
  const registered=new Set(tabs.map(t=>t.id))
  const roster=viewRoster({getSnapshot:()=>tabs,set:n=>{tabs=n},subscribe:()=>()=>{}},()=>registered)
  const rows=['a','b'].map(id=>({id,key:id,managed:true}))
  roster.sync(rows,'b','b',new Set(['a','b']))
  assert.deepEqual(tabs.map(t=>t.id),['chat',PAGE_VIEW,'trajectory','a','free'])
  roster.sync(rows,undefined,undefined,new Set(['a']))
  assert.deepEqual(tabs.map(t=>t.id),['chat','trajectory','a','free'])
  roster.sync(rows)
  assert.deepEqual(tabs.map(t=>t.id),['chat','trajectory','free'])
  roster.dispose()
  assert.equal(projectView({key},owner,{[key]:'archived'}),false)
  assert.equal(projectView({key},owner,{}),true)
})

test('automatic grants match a successful call in its own session only and skip ambiguous tools',()=>{
  const monitor=toolActivity()
  const a={header:{}},b={header:{}},child={header:{origin:'subagent'}}
  const call={type:'tool/call',data:{name:'generate_image',callId:'one'}}
  const result=isError=>({type:'tool/result',data:{message:{source:{callId:'one'},isError}}})
  monitor.observe(child,call)
  monitor.observe(child,result(false))
  monitor.observe(a,call)
  monitor.observe(b,result(false))
  monitor.observe(a,result(true))
  assert.deepEqual([monitor.read(a),monitor.read(b),monitor.read(child)],[[],[],[]])
  monitor.observe(a,call)
  monitor.observe(a,result(false))
  assert.deepEqual(monitor.read(a),[['generate_image','one']])
  assert.deepEqual(monitor.read(a,[['generate_image','older']]),[['generate_image','one']])
  assert.deepEqual(monitor.read(a,[['generate_image','one']]),[])
  const gallery={module:'dsh-image-gen',id:'gallery'}
  assert.equal(viewForTool([gallery],'generate_image'),gallery)
  assert.equal(viewForTool([gallery],'write'),undefined)
  assert.equal(viewForTool([gallery,{tools:['generate_image']}],'generate_image'),undefined)
})

test('project controls need an attached owner frame, never receive developer policy, and stale frames cannot reclaim them',async t=>{
  const folder=await temp(t)
  const session={id:'a',header:{cwd:'/work'}}
  const sessions=new Map([['a',session],['b',{id:'b',header:{cwd:'/work'}}],['child',{id:'child',header:{origin:'subagent',cwd:'/work'}}]])
  let handle,registry,section
  const ctx={inject(_,fn){fn(ctx)},on(){},get:name=>name==='dshPath'?()=>folder:undefined,
    systemPrompt:{getSectionOrder:()=>1,section(value){section=value}},
    tools:{include(source){registry=source}},sessions,connection:{rpc:{handle(_,fn){handle=fn}}}}
  apply(ctx)
  const rpc=(method,data,kind='owner')=>handle(method,{sessionId:'a',key,...data},AbortSignal.timeout(4000),{principal:{kind}})
  const visible=id=>registry.getAll({session:sessions.get(id)}).map(t=>t.name)
  assert.deepEqual((await rpc('snapshot')).value.grants,[])
  assert.equal((await rpc('activate',{token:'old'})).ok,false)
  assert.equal((await rpc('grant',{enabled:true},'guest')).ok,false)
  assert.equal((await rpc('grant',{enabled:true,sessionId:'child'})).ok,false)
  assert.equal((await rpc('grant',{enabled:true})).ok,true)
  assert.deepEqual(visible('a'),[])
  await rpc('activate',{token:'old'})
  await rpc('activate',{token:'live'})
  await rpc('release',{token:'old'})
  assert.deepEqual(visible('a'),['component_ui'])
  assert.deepEqual(visible('b'),[])
  assert.equal((await rpc('listen',{token:'old'})).ok,false)
  assert.match(section.text({session}),/项目会话/)
  assert.doesNotMatch(section.text({session}),/component\.html/)
  assert.equal(section.text({session:sessions.get('b')}),'')
  const other='0123456789abcde1'
  assert.equal((await rpc('grant',{key:other,enabled:true})).ok,true)
  assert.equal((await rpc('activate',{token:'both',members:[key,other]})).ok,true)
  const paired=rpc('listen',{token:'both'})
  await rpc('grant',{key:other,enabled:false})
  assert.equal((await paired).value,null)
  assert.deepEqual(visible('a'),[])
  assert.equal((await rpc('activate',{token:'stale',members:[key,other]})).ok,false)
  assert.equal((await rpc('activate',{token:'live'})).ok,true)
  const waiting=rpc('listen',{token:'live'})
  await rpc('grant',{enabled:false})
  assert.equal((await waiting).value,null)
  assert.deepEqual(visible('a'),[])
  assert.equal(section.text({session}),'')
})

test('dedicated plugin sessions omit developer instructions after opening and restoring',async t=>{
  const folder=await temp(t)
  const session={id:'demo',header:{cwd:'/work/demo.ecs-plugin-'+key}}
  const plugin={module:'demo',packageName:'demo',slot:'conversation.view',id:'main',label:'demo',
    key:JSON.stringify(['demo','conversation.view','main']),sessionId:session.id,dedicated:true}
  function start(){
    let handle,section
    const ctx={inject(_,fn){fn(ctx)},on(){},get:name=>name==='dshPath'?()=>folder:undefined,
      systemPrompt:{getSectionOrder:()=>1,section(value){section=value}},
      sessions:new Map([[session.id,session]]),tools:{include(){}},connection:{rpc:{handle(_,fn){handle=fn}}}}
    apply(ctx)
    return {policy:()=>section.text({session}),call:(op,data={})=>handle(op,data,AbortSignal.timeout(4000),{principal:{kind:'owner'}})}
  }
  const first=start()
  assert.equal((await first.call('put',plugin)).ok,true)
  assert.equal(first.policy(),'')
  const restored=start()
  assert.equal((await restored.call('snapshot')).value.items[0].dedicated,true)
  assert.equal(restored.policy(),'')
  await restored.call('associate',{key:plugin.key,value:false})
  assert.equal(restored.policy(),'')
})
