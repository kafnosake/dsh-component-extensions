import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createCatalog} from '../src/storage.js'
import {workspaceScope,canMount} from '../src/scope.js'
import {fusionBridge,companions} from '../src/fusion.js'

const a='0123456789abcdea',b='0123456789abcdeb',c='0123456789abcdec'
test('links follow the target, never implicitly grant a session, and are revoked on removal',async t=>{
  const path=await mkdtemp(join(tmpdir(),'fusion-'))
  t.after(()=>rm(path,{recursive:true,force:true}))
  const db=createCatalog(path)
  await db.put({key:a,sessionId:'editor',label:'A',file:'component.html'})
  assert.throws(()=>db.fuse(a,a,true))
  await db.fuse(a,b,true)
  await db.fuse(a,b,true)
  await db.fuse(b,c,true)
  let state=await createCatalog(path).snapshot()
  assert.deepEqual(state.links,[[a,b],[b,c]])
  assert.deepEqual(companions(state.links,a),[b])
  assert.equal(canMount(state,'editor',a,b,false),true)
  assert.equal(canMount(state,'editor',a,c,false),false)
  assert.equal(canMount(state,'other',a,b,true),false)
  await db.grant('other',a,true)
  state=await db.snapshot()
  assert.equal(canMount(state,'other',a,b,true),true)
  assert.equal(canMount(state,'other',b,c,true),false)
  await db.fuse(a,b,false)
  assert.equal(canMount(await db.snapshot(),'other',a,b,true),false)
  await db.fuse(a,b,true)
  await db.associate(b,'archived')
  assert.deepEqual((await db.snapshot()).links,[])
  await assert.rejects(db.fuse(a,b,true))
})
test('workspace scope is stable across sessions, distinct from standalone and other workspaces',()=>{
  assert.equal(workspaceScope('x','D:\\WORK'),workspaceScope('y','d:/work/'))
  assert.notEqual(workspaceScope('x','/p'),workspaceScope('x','/q'))
  assert.notEqual(workspaceScope('x'),workspaceScope('y'))
})
test('only named actions of a direct live peer can cross the bridge',async()=>{
  const bridge=fusionBridge([{key:a,label:'A'},{key:b,label:'B'},{key:c,label:'C'}])
  const owner=bridge.api(a), guest=bridge.api(b)
  const off=guest.expose('run','运行',({n})=>({n:n+1}))
  owner.expose('state','查看',()=>42)
  assert.equal((await owner.peers()).find(p=>p.key===b).actions[0].name,'run')
  assert.deepEqual(await owner.call(b,'run',{n:1}),{n:2})
  assert.equal(await guest.call(a,'state',{}),42)
  await assert.rejects(guest.call(c,'state',{}))
  await assert.rejects(owner.call(b,'click',{}))
  off()
  await assert.rejects(owner.call(b,'run',{}))
  bridge.dispose()
  await assert.rejects(guest.call(a,'state',{}))
})
