import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp, readFile, writeFile, mkdir, rm, symlink} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createCatalog,catalogEntry} from '../src/storage.js'
import {readLibrary} from '../src/model.js'
import {removeComponent} from '../src/deletion.js'
import {panelName} from '../src/library.js'
import {publishPanel} from '../src/packages.js'
import {deletionCopy} from '../src/catalog.js'

const key = 'aabbccdd11223344'
const item = {key,sessionId:'first',label:'计数器',file:'component.html',updatedAt:10}
const signal = new AbortController().signal

test('third-party pages name their plugin and only offer removal from the library',()=>{
  for (const extra of [{},{archived:true,sessionId:'s',packageName:'dsh-image-gen',module:'gallery-ui'}]) {
    const copy=deletionCopy({label:'画廊',module:'dsh-image-gen',...extra})
    assert.equal(copy.action,'移出组件列表')
    assert.equal(copy.confirm,'移出组件列表')
    assert.match(copy.message,/dsh-image-gen/)
    assert.match(copy.message,/恢复原入口/)
    assert.match(copy.message,/保留/)
    assert.doesNotMatch(copy.message,/卸载|永久删除/)
  }
})

test('local components, converted chats and installed standalone packages explain different consequences',()=>{
  const created=deletionCopy({...item,installed:true})
  assert.equal(created.action,'删除组件')
  assert.match(created.message,/组件扩展创建/)
  assert.match(created.message,/卸载.*独立插件/)
  assert.match(created.message,/归档/)
  assert.doesNotMatch(deletionCopy(item).message,/卸载/)
  for (const project of [{...item,originCwd:'/work'},{...item,file:'.dsh-components/'+key+'/index.html'}]) {
    assert.match(deletionCopy(project).message,/已有会话.*原会话/)
  }
  for (const external of [{...item,imported:true,installed:true},{generated:true,label:'已安装'}]) {
    const copy=deletionCopy(external)
    assert.equal(copy.action,'卸载独立组件')
    assert.match(copy.message,/独立安装/)
    assert.match(copy.message,/卸载/)
    assert.doesNotMatch(copy.message,/组件扩展创建|恢复原入口/)
  }
})
async function setup(t) {
  const root = await mkdtemp(join(tmpdir(),'component-deletion-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const cwd = join(root,'测试.ecs-0011223344556677') // pre-0.4 ids differed from the folder suffix
  await mkdir(cwd)
  const session = {id:item.sessionId,header:{cwd}}
  const agent = {session,status:'idle'}
  const services = {profile:join(root,'profile'),panels:join(root,'panels'),
    sessions:{get:id=>id===session.id ? session : undefined},
    agents:{get:()=>agent},workingDirectory:{get:s=>s.header.cwd,host:()=>undefined}}
  return {cwd,root,services,agent,cat:createCatalog(join(root,'catalog'))}
}

test('old archived components become hidden without being disabled',async t=>{
  const {cat} = await setup(t)
  const legacy = {...item,closed:true,removed:true}
  await cat.put(legacy)
  assert.deepEqual((await cat.snapshot()).hidden,[item.key])
  assert.equal((await cat.list())[0].closed,false)
  assert.equal(readLibrary({getItem:()=>JSON.stringify({items:[legacy]})}).items[0].archived,true)
  await cat.put({...item,archived:false,updatedAt:20})
  assert.equal((await cat.list())[0].archived,false)
  const external = JSON.stringify(['third-party','conversation.view','app'])
  await cat.associate(external,'archived')
  assert.equal((await cat.associations())[external],true)
  assert.ok((await cat.snapshot()).hidden.includes(external))
})

test('permanent deletion rejects stale identities and prevents cached clients resurrecting the item',async t=>{
  const {cat,root}=await setup(t)
  await cat.put(item)
  let calls = 0
  const work = async()=>{calls++}
  await assert.rejects(cat.erase({...item,sessionId:'unrelated'},work))
  await assert.rejects(cat.erase({...item,updatedAt:9},work))
  await assert.rejects(cat.erase(item,async()=>{throw Error('busy')}))
  assert.equal(calls,0)
  assert.equal((await cat.list()).length,1)
  await cat.erase(item,work)
  assert.equal(calls,1)
  const reopened=createCatalog(join(root,'catalog'))
  await reopened.put({...item,updatedAt:9999})
  assert.deepEqual(await reopened.list(),[])
  assert.deepEqual((await reopened.snapshot()).deleted,[[item.key,item.sessionId]])
  await reopened.put({...item,key:'abcdeabcdeabcdea'})
  assert.equal((await reopened.list()).length,1)
})

test('permanent deletion targets only the dedicated component, never other workspace files',async t=>{
  const {services,cwd}=await setup(t)
  await writeFile(join(cwd,item.file),'preview')
  await writeFile(join(cwd,'notes.txt'),'notes')
  await removeComponent(services,catalogEntry({...item,cwd}),signal)
  await assert.rejects(readFile(join(cwd,item.file)),{code:'ENOENT'})
  assert.equal(await readFile(join(cwd,'notes.txt'),'utf8'),'notes')
})

test('in-project deletion removes only the keyed HTML and refuses linked folders',async t=>{
  const {services,root,agent}=await setup(t)
  agent.session.header.cwd=root
  const local=catalogEntry({...item,file:'.dsh-components/'+key+'/index.html'})
  const dir=join(root,'.dsh-components',key)
  await mkdir(dir,{recursive:true})
  await writeFile(join(root,'index.html'),'project')
  await writeFile(join(dir,'index.html'),'preview')
  await removeComponent(services,local,signal)
  await assert.rejects(readFile(join(dir,'index.html')),{code:'ENOENT'})
  await mkdir(join(root,'.dsh-components'),{recursive:true})
  await symlink(root,dir,process.platform==='win32'?'junction':'dir')
  await assert.rejects(removeComponent(services,local,signal))
  assert.equal(await readFile(join(root,'index.html'),'utf8'),'project')
})

test('no deletion during execution, from a different worktree, or with a remote host',async t=>{
  const {services,cwd,agent,root}=await setup(t)
  await writeFile(join(cwd,'component.html'),'original')
  agent.status='running'
  await assert.rejects(removeComponent(services,{...item,cwd},signal))
  agent.status='idle'
  await assert.rejects(removeComponent(services,{...item,cwd:root},signal))
  services.workingDirectory.host=()=>({id:'remote'})
  await assert.rejects(removeComponent(services,{...item,cwd},signal))
  assert.equal(await readFile(join(cwd,'component.html'),'utf8'),'original')
})

test('only the verified generated plugin is uninstalled, and refusal preserves its source',async t=>{
  const {services,cwd}=await setup(t)
  const name=panelName(key)
  const src=join(cwd,'component.html')
  const generated=join(services.panels,'packages')
  await writeFile(src,'original')
  await publishPanel(generated,null,item,'<b>panel</b>',false)
  const installed=join(services.profile,'node_modules',name)
  await mkdir(installed,{recursive:true})
  await writeFile(join(installed,'package.json'),await readFile(join(generated,name,'package.json')))
  const calls=[]
  services.manager={listBundles:async()=>[{name,installed:true}],removeBundle:async id=>{
    calls.push(id)
    return {application:calls.length>1?'applied':'failed'}
  }}
  const panel={...item,cwd,standalone:true,installed:true}
  await assert.rejects(removeComponent(services,panel,signal))
  assert.equal(await readFile(src,'utf8'),'original')
  await removeComponent(services,panel,signal)
  assert.deepEqual(calls,[name,name])
  await assert.rejects(readFile(src),{code:'ENOENT'})
  await assert.rejects(readFile(join(generated,name,'component.html')),{code:'ENOENT'})
  await removeComponent(services,{key:'["external","conversation.view","gallery"]',packageName:'external'},signal)
  assert.deepEqual(calls,[name,name])
})
