import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply, componentPolicy } from '../src/host.js'

function fixture() {
  const session = { id:'one', header:{cwd:'/tmp/clock.ecs-0123456789abcdef'} }
  const regular = { id:'normal', header:{cwd:'/tmp/regular'} }
  const sessions = new Map([[session.id,session],[regular.id,regular]])
  let registry, handle
  const ctx = {
    inject(keys, fn) { fn(this) },
    connection:{rpc:{handle(path, fn) { handle = fn }}}, sessions,
    tools:{include(value) {registry = value}},
    systemPrompt:{getSectionOrder:()=>0,section(){}}, on(){},
  }
  apply(ctx)
  const abort = new AbortController()
  const rpc = (method, data, kind='owner') => handle(method, data, abort.signal, {principal:{kind}})
  const tool = () => registry?.get('component_ui',{session})
  const call = (input, source=session) => tool().execute(input,{agent:{session:source},signal:abort.signal})
  return {session,regular,registry,rpc,tool,call,abort}
}

test('component_ui belongs to component sessions, never to an unrelated session or its subagents', async () => {
  const {session,regular,registry,rpc,tool} = fixture()
  // The host can enumerate a newly registered tool before a session exists.
  assert.deepEqual(registry.getAll({}),[])
  assert.equal(registry.get('component_ui'),undefined)
  assert.equal(tool()?.name, 'component_ui')
  assert.match(componentPolicy({session}),/component_ui/)
  assert.deepEqual(registry.getAll({session:regular}),[])
  assert.equal(registry.get('component_ui',{session:{...session,header:{...session.header,origin:'subagent'}}}),undefined)
  assert.equal((await rpc('listen',{sessionId:'one'},'guest')).ok,false)
  assert.equal((await rpc('listen',{sessionId:'normal'})).ok,false)
  const binding = {sessionId:regular.id,key:'fedcba9876543210'}
  await rpc('bind',binding)
  assert.equal(registry.getAll({session:regular})[0]?.name,'component_ui')
  await rpc('unbind',binding)
  assert.deepEqual(registry.getAll({session:regular}),[])
})

test('a live action is delivered once and only its matching response resolves it', async () => {
  const {rpc,tool,call} = fixture()
  assert.ok(tool())
  const listening = rpc('listen',{sessionId:'one'})
  const request = call({action:'click',target:'c1'})
  const {value} = await listening
  assert.deepEqual(value.input,{action:'click',target:'c1'})
  const answer = {sessionId:'one',ticket:value.ticket,result:'count=1'}
  assert.equal((await rpc('reply',answer,'guest')).ok,false)
  assert.equal((await rpc('reply',{...answer,sessionId:'normal'})).ok,false)
  assert.equal((await rpc('reply',{...answer,ticket:'wrong'})).ok,false)
  assert.equal((await rpc('reply',answer)).ok,true)
  assert.equal(await request, 'count=1')
  assert.equal((await rpc('reply',answer)).ok,false)
})

test('the tool rejects foreign sessions, malformed actions and deliveries after abort', async () => {
  const {rpc,tool,call,regular,abort} = fixture()
  assert.ok(tool())
  await assert.rejects(call({action:'inspect'},regular), /组件/)
  await assert.rejects(call({action:'eval',value:'1+1'}),/无效/)
  await assert.rejects(call({action:'fill',target:'a',value:'x'.repeat(17000)}),/无效/)
  const listening = rpc('listen',{sessionId:'one'})
  const request = call({action:'inspect'})
  const {value} = await listening
  const ended = assert.rejects(request,/abort/i)
  abort.abort()
  await ended
  assert.ok(value.ticket)
})

test('a second window cannot displace an active listener or send it into a retry loop', async () => {
  const {rpc,call,abort} = fixture()
  try {
    const first = rpc('listen',{sessionId:'one'})
    const second = rpc('listen',{sessionId:'one'})
    const result = call({action:'inspect'})
    const windows = await Promise.all([first,second])
    const {ticket} = windows.find(w=>w.value?.ticket).value
    await rpc('reply',{sessionId:'one',ticket,result:'ready'})
    await result
    assert.equal(windows[0].value?.ticket,ticket)
    assert.equal(windows[1].ok,false)
  } finally { abort.abort() }
})
