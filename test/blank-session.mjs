// Fixture: local DSH Web with a managed, never-prompted canvas and a second
// component. The test does not send a prompt or change the user's profile.
import {createRequire} from 'node:module'
import {test} from 'node:test'
import assert from 'node:assert/strict'

const {chromium}=createRequire(import.meta.url)('playwright-core')
const url=new URL(process.env.ECS_TEST_WEB_URL)
assert.equal(url.origin,'http://127.0.0.1:18548')

async function setup(t) {
  const browser=await chromium.launch({channel:'msedge',headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage({locale:'zh-CN',viewport:{width:1600,height:900}})
  page.setDefaultTimeout(11000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  const main=page.locator('[data-conversation-variant=main][data-conversation-session]').first()
  const component=name=>page.locator('.ecs-nav').getByRole('button',{name,exact:true})
  const session=()=>main.getAttribute('data-conversation-session')
  const canvas=component('无限画布')
  const novel=component('实时视觉小说')
  return {page,main,session,canvas,novel,errors}
}

test('the first canvas opens the native conversation without sending a prompt',async t=>{
  const {page,main,session,canvas,novel,errors}=await setup(t)
  const prompts=[]
  page.on('request',r=>{if (/\/prompt$/.test(new URL(r.url()).pathname)) prompts.push(r.method())})
  await page.goto(url.href)
  await canvas.click()
  const board=main.locator('.ecs-component .ds-ensoul-studio').first()
  await board.waitFor()
  const id=await session()
  assert.equal(await main.getAttribute('data-content-phase'),'active')
  const chat=page.locator('[data-conversation-tabs]').getByRole('tab',{name:'对话',exact:true})
  await chat.click()
  const editor=main.locator('[contenteditable=true]:visible').first()
  await editor.fill('一条未发送的草稿')
  assert.ok((await editor.boundingBox()).y>600)
  assert.equal(await board.isVisible(),true)
  await novel.click()
  await main.locator('.dsh-vn').first().waitFor()
  assert.notEqual(await session(),id)
  await canvas.click()
  await board.waitFor()
  await chat.click()
  await editor.waitFor()
  assert.equal(await session(),id)
  assert.equal(await editor.innerText(),'一条未发送的草稿')
  await page.getByText('新会话',{exact:true}).first().click()
  await page.locator('[data-conversation-variant=main][data-content-phase=hero]').waitFor()
  assert.notEqual(await session(),id)
  assert.deepEqual(prompts,[])
  assert.deepEqual(errors,[])
})

test('a click on a cached component during startup waits for its existing session',async t=>{
  const {page,main,session,canvas,novel,errors}=await setup(t)
  await page.goto(url.href)
  await novel.click()
  await main.locator('.dsh-vn').first().waitFor()
  const target=await session()
  await canvas.click()
  await main.locator('.ds-ensoul-studio').first().waitFor()
  assert.notEqual(await session(),target)
  let resume
  const pending=new Promise(resolve=>{resume=resolve})
  await page.route('**/api/session/list',async route=>{
    await pending
    await route.continue()
  })
  const requested=page.waitForRequest('**/api/session/list')
  await page.reload({waitUntil:'domcontentloaded'})
  await requested
  try { await novel.click() } finally { resume() }
  const failure=page.getByText(/unknown session|无法绑定当前会话/)
  await main.locator('.ecs-component:not([data-inactive]) .dsh-vn').or(failure).first().waitFor()
  assert.equal(await failure.count(),0)
  assert.equal(await session(),target)
  assert.deepEqual(errors,[])
})

test('a host with grants but no fusion support cannot accept a partial drop',async t=>{
  const {page,canvas,novel,session,errors}=await setup(t)
  const writes=[]
  await page.route('**/component-sessions/snapshot',async route=>{
    const response=await route.fetch()
    const json=await response.json()
    delete json.result.value.links
    await route.fulfill({response,json})
  })
  await page.route(/\/component-sessions\/(fusion|scope|grant)$/,async route=>{
    writes.push(new URL(route.request().url()).pathname)
    const {rpcId}=route.request().postDataJSON()
    await route.fulfill({json:{type:'server-response',rpcId,result:{ok:false,error:{
      code:'component-sessions/invalid',message:'无法绑定当前会话。',details:{}}}}})
  })
  await page.goto(url.href)
  await canvas.click()
  await page.locator('.ecs-component .ds-ensoul-studio').first().waitFor()
  const id=await session()
  await novel.dragTo(canvas)
  await page.locator('[role=status]:visible').filter({hasText:/重新打开 DSH|无法绑定当前会话/}).first().waitFor()
  assert.equal(await page.getByText('无法绑定当前会话。',{exact:true}).count(),0)
  await page.getByText(/重新打开 DSH/).first().waitFor()
  const workspace=page.locator('[data-sidebar-list-area] [data-row-key^="workspace:"]:visible').first()
  await canvas.dragTo(workspace)
  assert.equal(await session(),id)
  assert.deepEqual(writes,[])
  assert.deepEqual(errors,[])
})
