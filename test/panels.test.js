import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp, readFile, readdir, rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {gunzipSync} from 'node:zlib'
import {iconFromHtml, iconFor} from '../src/icons.js'
import {componentPolicy} from '../src/host.js'
import {catalogEntry, createCatalog} from '../src/storage.js'
import {workspaceRows} from '../src/catalog.js'
import {moveSession, panelFiles, packageArchive, publishPanel} from '../src/packages.js'
import {discoverViews, isManaged, panelName, withDeclarations} from '../src/library.js'
import * as library from '../src/library.js'

const key = '0123456789abcdef'
const item = {key, sessionId:'session-A', label:'番茄钟', file:'component.html', standalone:true}
const html = '<!doctype html><meta name="dsh-icon" content="timer"><button>开始</button>'
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(),'dsh-panel-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  return root
}

test('the display name can change without changing the installed plugin identity',async()=>{
  const json=async path=>JSON.parse(await readFile(new URL(path,import.meta.url),'utf8'))
  const pkg=await json('../package.json')
  assert.equal(pkg.name,'dsh-component-sessions')
  assert.equal((await json('../locale/zh.json')).meta.title,'DSH 组件扩展')
  assert.equal((await json('../locale/en.json')).meta.title,'DSH Component Extensions')
  assert.equal(pkg.repository,'github:kafnosake/dsh-component-extensions')
})

test('a chosen icon travels with the component, custom designs accept geometry only',()=>{
  assert.equal(iconFromHtml(html).name,'timer')
  assert.equal(iconFor({label:'无限画布'}).name,'canvas')
  assert.equal(iconFor(item).name,'timer')
  const custom = iconFromHtml('<meta data-color="#1075ab" content="custom" name="dsh-icon" data-path="M1 1L22 22Z">')
  assert.deepEqual(custom,{name:'custom',color:'#1075ab',path:'M1 1L22 22Z'})
  assert.deepEqual(catalogEntry({...item,icon:custom}).icon,custom)
  assert.equal(iconFromHtml('<meta name=dsh-icon content=custom data-color="url(x)" data-path="M1 1">'),null)
  assert.equal(iconFromHtml('<meta name=dsh-icon content=custom data-color="#123456" data-path="M1 1<script>">'),null)
  assert.equal(iconFromHtml('<meta name=dsh-icon content=constructor>'),null)
  assert.match(componentPolicy({session:{header:{cwd:'/project/timer.ecs-'+key}}}),/dsh-icon/)
})

test('release beats automatic association even on restart, other views need explicit opt-in',async t=>{
  const folder = await fixture(t)
  const cat = createCatalog(folder)
  const entries = discoverViews([
    {module:'@deepseek-ai/dsh-chat',options:{id:'chat',label:'对话'}},
    {module:'dsh-image-gen',options:{id:'gallery',label:()=> '画廊'}},
    {module:'dsh-component-sessions',options:{id:'ensoul-component',label:'组件'}},
    {module:panelName(key),options:{id:'dsh-library-'+key,label:'番茄钟'}},
  ])
  assert.equal(entries.length,2)
  const [gallery,timer]=entries
  assert.equal(isManaged(gallery,{}),false)
  assert.equal(isManaged(timer,{}),true)
  assert.equal(timer.key,key)
  await Promise.all([cat.associate(key,false),cat.associate(gallery.key,true)])
  const rules = await createCatalog(folder).associations()
  assert.equal(isManaged(gallery,rules),true)
  assert.equal(isManaged(timer,rules),false)
  assert.equal(isManaged(item,rules),false)
  assert.equal(isManaged({...item,workspaceOnly:true},{}),false)
  assert.equal(isManaged({...item,workspaceOnly:true},{[key]:true}),true)
})

test('manifest opt-in belongs only to the declared top view, release remains local',()=>{
  const views=discoverViews(['gallery','tools'].map(id=>({module:'other-plugin',options:{id,label:id}})))
  const [linked,untouched] = withDeclarations(views,[{module:'other-plugin',view:'gallery',library:true,icon:{name:'music'}}])
  assert.equal(isManaged(linked,{}),true)
  assert.equal(isManaged(linked,{[linked.key]:false}),false)
  assert.equal(linked.icon.name,'music')
  assert.equal(isManaged(untouched,{}),false)
})

test('a hosted page reuses its single tab label and never leaks its marker to another conversation',()=>{
  let current=['chat',library.PAGE_VIEW,'gallery','trajectory'].map(id=>({id,label:id==='gallery'?'画廊':id}))
  const registered=new Set(current.map(t=>t.id))
  const overlay=library.viewRoster({getSnapshot:()=>current,set:next=>{current=next},subscribe:()=>()=>{}},()=>registered)
  const rows=[{key:'g',id:'gallery',managed:true}]
  overlay.sync(rows)
  assert.deepEqual(current.map(t=>t.id),['chat','trajectory'])
  overlay.sync(rows,'g','gallery')
  assert.deepEqual(current.map(t=>t.label),['chat','画廊','trajectory'])
  assert.equal(overlay.route('gallery'),library.PAGE_VIEW)
  overlay.sync(rows)
  assert.equal(overlay.route('gallery'),'gallery')
  overlay.sync([])
  assert.deepEqual(current.map(t=>t.id),['chat','gallery','trajectory'])
  overlay.dispose()
})

test('the view list contains only unmanaged views and the open component, without changing pin choices',()=>{
  const rows=[{key:'gallery-key',id:'gallery',managed:true},{key,id:'calc',managed:true,generated:true}]
  let roster=['chat','calc','trajectory','gallery','other'].map(id=>({id,label:id==='other'?'gallery':id}))
  const initial=roster
  const listeners=new Set()
  const source={getSnapshot:()=>roster,subscribe:f=>{listeners.add(f);return ()=>listeners.delete(f)},
    set:next=>{roster=next;for(const f of listeners) f()}}
  const ids=()=>roster.map(tab=>tab.id)
  let registered=new Set(ids())
  const patch=library.viewRoster(source,()=>registered)
  patch.sync(rows)
  assert.deepEqual(ids(),['chat','trajectory','other'])
  patch.sync(rows,'gallery-key')
  assert.deepEqual(ids(),['chat','gallery','trajectory','other'])
  patch.sync(rows,key)
  assert.deepEqual(ids(),['chat','calc','trajectory','other'])
  patch.sync(rows.map(v=>({...v,managed:false})))
  assert.deepEqual(roster,initial)
  patch.sync(rows)
  source.set(initial.map(tab=>({...tab,label:tab.id.toUpperCase()})))
  assert.deepEqual(ids(),['chat','trajectory','other'])
  patch.sync(rows,'gallery-key')
  assert.equal(roster[1].label,'GALLERY')
  // A hidden plugin can be uninstalled without changing the visible snapshot.
  registered.delete('calc')
  patch.sync(rows.slice(0,1))
  assert.deepEqual(ids(),['chat','trajectory','other'])
  patch.dispose()
  assert.equal(listeners.size,0)
  assert.deepEqual(ids(),['chat','trajectory','gallery','other'])
  assert.equal(roster[2].label,'GALLERY')
})

test('the app entry session knows management never requires a manifest patch',()=>{
  const policy=componentPolicy({session:{header:{cwd:'/tmp/画廊.ecs-plugin-'+key}}})
  assert.match(policy,/加入组件列表/)
  assert.match(policy,/无需.*dshComponent/)
})

test('refused directory change keeps the conversation in place and records no association',async t=>{
  const root = await fixture(t)
  const catalog = createCatalog(join(root,'state'))
  const scope = {
    agents:{get:()=>({session:{id:item.sessionId,header:{cwd:root}}})},
    workingDirectory:{get:()=>root,host:()=>undefined,set:async()=>{throw Error('拒绝切换')}},
  }
  await assert.rejects(moveSession(scope,catalog,{...item,root},new AbortController().signal),/拒绝切换/)
  assert.deepEqual(await readdir(root),[])
  assert.deepEqual(await catalog.list(),[])
})

test('converting in place changes the effective directory, never the original session or project',async t=>{
  const home = await fixture(t)
  const agent = {session:{id:item.sessionId,header:{cwd:home}}}
  let cwd=home
  const workingDirectory = {get:()=>cwd,host:()=>undefined,set:async(agent,path)=>cwd=path}
  const scope = {agents:{get:()=>agent},workingDirectory}
  const catalog = createCatalog(join(home,'catalog'))
  const data = {...item,root:join(home,'library')}
  const moved = await moveSession(scope,catalog,data,new AbortController().signal)
  assert.equal(moved.originCwd,home)
  assert.equal(agent.session.header.cwd,home)
  assert.equal(moved.sessionId,item.sessionId)
  assert.equal(cwd,join(data.root,item.label+'.ecs-'+key))
  assert.equal((await catalog.list())[0].cwd,cwd)
  assert.deepEqual(workspaceRows([moved],[{path:home,workspaceId:'w',sessionIds:[item.sessionId,'other']}]),['session:session-A'])
  assert.deepEqual(workspaceRows([{...moved,removed:true}],[{path:home,workspaceId:'w',sessionIds:[item.sessionId]}]),[])
  assert.deepEqual(await readdir(cwd),[])
  agent.status='running'
  await assert.rejects(moveSession(scope,catalog,data,new AbortController().signal))
})

test('a distributable DSH package has its own view and no library, project or conversation dependency',()=>{
  const files = panelFiles({...item,cwd:'D:/private',draft:'private-draft'},html)
  const manifest = JSON.parse(files['package.json'])
  assert.equal(manifest.name,panelName(key))
  assert.equal(JSON.parse(files['locale/en.json']).meta.title,item.label)
  assert.match(files[manifest.icon],/<svg/)
  assert.match(files[manifest.icon],/de5638/)
  assert.equal(manifest.dshComponent.library,true)
  assert.equal(manifest.dependencies,undefined)
  assert.equal(files['component.html'],html)
  assert.match(files['index.js'],/inject = \['connection','webServer'\]/)
  assert.match(files['client.js'],/conversation\.view/)
  assert.match(files['client.js'],/allow-scripts/)
  assert.match(files['index.js'],/frame-ancestors/)
  assert.match(files['client.js'],/srcDoc/)
  assert.match(files['client.js'],/dsh-connect/)
  assert.doesNotMatch(Object.values(files).join(''),/private-draft|D:\/private|session-A|dsh-component-sessions/)
  assert.doesNotMatch(files['client.js'],/<button>开始/)
  const tar=gunzipSync(packageArchive(files))
  assert.ok(tar.includes('package/component.html'))
  assert.ok(tar.includes(html))
  assert.throws(()=>panelFiles({...item,key:'../../wrong'},html))
  assert.throws(()=>panelFiles(item,'x'.repeat(1024*1024+1)))
})

test('first publish installs a generated link once, subsequent edits update its data', async t=>{
  const folder = await fixture(t)
  const calls = []
  const manager = {listBundles:async()=>[],installBundle:async spec=>{
    calls.push(spec)
    return {application:'applied',bundle:panelName(key),changed:true}
  }}
  const first = await publishPanel(folder,manager,item,html,true)
  assert.equal(first.application,'applied')
  assert.deepEqual(calls,['link:'+join(folder,panelName(key))])
  await publishPanel(folder,manager,item,html+'第二版',false)
  assert.equal(calls.length,1)
  assert.equal(await readFile(join(folder,panelName(key),'component.html'),'utf8'),html+'第二版')
})

test('a dedicated page only sees explicit guests, leaving restores unassociated tabs',()=>{
  const views=discoverViews(['studio','gallery','reader'].map(id=>({module:'pkg-'+id,options:{id,label:id}})))
  const rows=withDeclarations(views,[{module:'pkg-studio',view:'studio',library:true,session:'dedicated'}])
    .map(v=>({...v,managed:isManaged(v,{})}))
  let tabs=['chat','studio','gallery','reader','trajectory',library.PAGE_VIEW].map(id=>({id,label:id}))
  const all=new Set(tabs.map(t=>t.id))
  const roster=library.viewRoster({getSnapshot:()=>tabs,set:value=>{tabs=value},subscribe:()=>()=>{}},()=>all)
  roster.sync(rows,rows[0].key,'studio')
  assert.deepEqual(tabs.map(t=>t.id),['chat',library.PAGE_VIEW,'trajectory'])
  roster.sync(rows,rows[0].key,'studio',new Set([rows[2].key]))
  assert.deepEqual(tabs.map(t=>t.id),['chat',library.PAGE_VIEW,'reader','trajectory'])
  roster.sync(rows.map(v=>({...v,managed:false})))
  assert.deepEqual(tabs.map(t=>t.id),['chat','studio','gallery','reader','trajectory'])
  roster.dispose()
})
