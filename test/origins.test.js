import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {request} from 'node:http'
import * as packages from '../src/packages.js'
import * as view from '../src/view.js'
import {componentPolicy} from '../src/host.js'

const key='aabbccdd11223344'
const parent='http://127.0.0.1:18369'
const visit=(target,host=target.host)=>new Promise((resolve,reject)=>{
  const req=request({hostname:'127.0.0.1',port:target.port,path:target.pathname,
    headers:{host,'Sec-Fetch-Dest':'iframe'},agent:false},res=>{
    let text=''
    res.on('data',chunk=>{text+=chunk})
    res.on('end',()=>resolve({status:res.statusCode,text}))
  })
  req.on('error',reject)
  req.end()
})

test('component origins persist across reloads and grant only one load of a blank frame',async t=>{
  assert.equal(typeof packages.frameIssuer,'function')
  const root=await mkdtemp(join(tmpdir(),'ecs-origins-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const leases=[]
  const ctx={effect(fn){leases.push(fn())}}
  const frame=packages.frameIssuer(ctx)
  const other=packages.frameIssuer(ctx)
  t.after(async()=>{for (const dispose of leases) await dispose()})
  const one=new URL(await frame(root,key,parent))
  const two=new URL(await other(root,key,parent))
  assert.equal(one.origin,two.origin)
  assert.notEqual(one.pathname,two.pathname)
  assert.notEqual(one.origin,new URL(await frame(root,'11223344aabbccdd',parent)).origin)
  assert.equal((await visit(one,two.host+'.example')).status,404)
  const page=await visit(one)
  assert.equal(page.status,200)
  assert.doesNotMatch(page.text,/component\.html|token=|dshPath|sessionId/)
  assert.equal((await visit(one)).status,404)
  await assert.rejects(frame(root,'../evil',parent))
  await assert.rejects(frame(root,key,'https://other.test'))
  await leases.shift()()
  assert.equal((await visit(two)).status,200)
  await leases.shift()()
  assert.equal(new URL(await packages.frameIssuer(ctx)(root,key,parent)).origin,one.origin)
})

test('API grants use exact declared HTTP origins and never the DSH host',()=>{
  assert.equal(typeof view.apiOrigins,'function')
  assert.deepEqual(view.apiOrigins('',parent),[])
  assert.deepEqual(view.apiOrigins('https://api.demo.test https://api.demo.test/ http://localhost:8188',parent),
    ['https://api.demo.test','http://localhost:8188'])
  assert.deepEqual(view.apiOrigins(parent+" https://*.test * https://user:pass@api.test https://api.test/private data: file:///x",parent),[])
  const policy=componentPolicy({session:{header:{cwd:'/tmp/测试.ecs-'+key}}})
  assert.match(policy,/localStorage/)
  assert.match(policy,/dsh-connect/)
  assert.doesNotMatch(policy,/没有网络/)
})
