import {createRequire} from 'node:module'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {dirname} from 'node:path'
import {realpath} from 'node:fs/promises'

test('first send keeps the side chat open in the dedicated gallery session',async t=>{
  const url=new URL(process.env.ECS_TEST_WEB_URL)
  assert.equal(url.origin,'http://127.0.0.1:18370')
  const root=await realpath(process.env.ECS_TEST_ROOT)
  const {chromium}=createRequire(import.meta.url)('playwright-core')
  const browser=await chromium.launch({channel:'msedge',headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage({locale:'zh-CN',viewport:{width:1480,height:865}})
  page.setDefaultTimeout(9000)
  await page.addInitScript(root=>{
    if(window===top&&!localStorage.getItem('dsh-component-sessions.v1'))
      localStorage.setItem('dsh-component-sessions.v1',JSON.stringify({root,items:[]}))
  },root)
  const button=name=>page.getByRole('button',{name,exact:true})
  const tab=name=>page.getByRole('tab',{name,exact:true})
  const list=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('dsh-component-sessions.v1')))
  await page.goto(url.href)
  await button('画廊').waitFor()
  assert.equal((await list()).root,root)
  await button('画廊').click()
  await tab('对话').click()
  const draft=page.locator('[data-conversation-variant=main] [contenteditable=true]:visible').first()
  await draft.fill('只测试独立会话')
  await button('将对话移到右侧').click()
  await draft.press('Enter')
  await page.locator('[data-conversation-variant=main][data-content-phase=hero]').waitFor({state:'hidden'})
  const item=(await list()).items.find(i=>i.id==='gallery')
  assert.equal(dirname(await realpath(item.cwd)),root)
  await page.locator('[data-conversation-variant=main][data-conversation-session="'+item.sessionId+'"]').waitFor()
  await page.getByText('图库',{exact:true}).first().waitFor()
  await button('将对话移到左侧').waitFor()
  assert.equal(await tab('对话').getAttribute('aria-selected'),'true')
  assert.equal(await page.locator('[data-conversation-variant=main] [contenteditable=true]:visible').count(),1)
  await button('收起侧边对话').click()
  await tab('画廊').waitFor()
  assert.equal((await list()).items.filter(i=>i.id==='gallery').length,1)
})
