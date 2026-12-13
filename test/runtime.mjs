// Use only a local disposable profile. Copy the fixed fixture into a brand
// new, empty test component after checking its real parent directory.
import {createRequire} from 'node:module'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {copyFile, realpath, constants} from 'node:fs/promises'
import {join,dirname} from 'node:path'

test('per-component browser data, independent tab and declared API origins',async t=>{
  const url = new URL(process.env.ECS_TEST_WEB_URL)
  assert.equal(url.origin,'http://127.0.0.1:18369')
  const root=await realpath(process.env.ECS_TEST_ROOT)
  const {chromium}=createRequire(import.meta.url)('playwright-core')
  const browser=await chromium.launch({channel:'msedge',headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage({locale:'zh-CN',viewport:{width:2600,height:840}})
  page.setDefaultTimeout(14000)
  const requests=[]
  await page.route(/^https:\/\/(api|other)\.ecs\.test\//,async route=>{
    requests.push(route.request().url())
    await route.fulfill({headers:{'Access-Control-Allow-Origin':'*'},body:'ok'})
  })
  await page.addInitScript(root=>{
    if(window===top&&!localStorage.getItem('dsh-component-sessions.v1'))
      localStorage.setItem('dsh-component-sessions.v1',JSON.stringify({root,items:[]}))
  },root)
  const button=name=>page.getByRole('button',{name,exact:true})
  const fresh=async()=>{
    await button('新组件').waitFor()
    const keys=await page.evaluate(()=>JSON.parse(localStorage.getItem('dsh-component-sessions.v1')).items.map(i=>i.key))
    await button('新建组件').click()
    const row=await (await page.waitForFunction(keys=>{
      const id=document.querySelector('[data-conversation-variant=main]')?.dataset.conversationSession
      return JSON.parse(localStorage.getItem('dsh-component-sessions.v1')).items.find(i=>!keys.includes(i.key)&&i.autoName&&i.sessionId===id)
    },keys)).jsonValue()
    assert.equal(dirname(await realpath(row.cwd)),root)
    const editor=page.locator('[data-conversation-variant=main] [contenteditable=true]:visible').last()
    await editor.fill('hello')
    await editor.press('Enter')
    await page.getByRole('tab',{name:'对话',exact:true}).waitFor()
    await copyFile(new URL('storage.html',import.meta.url),join(row.cwd,'component.html'),constants.COPYFILE_EXCL)
    return row
  }
  const read=async(standalone=false)=>{
    const frame=page.locator(standalone?'iframe[sandbox]:visible:not(.ecs-component iframe)':'.ecs-component iframe:visible').first().contentFrame()
    const result=frame.locator('output').filter({hasText:'"host"'})
    await result.waitFor()
    return JSON.parse(await result.textContent())
  }
  const freshState={host:'isolated',local:'empty',db:'empty',api:'ok',other:'blocked'}
  const savedState={...freshState,local:'filled',db:'saved'}
  await page.goto(url.href)
  const home=page.locator('.ecs-nav').getByRole('button',{name:'新组件',exact:true})
  await home.click()
  await page.waitForFunction(()=>{
    const id=document.querySelector('[data-conversation-variant=main]')?.dataset.conversationSession
    return JSON.parse(localStorage.getItem('dsh-component-sessions.v1')).items.some(i=>i.sessionId===id&&i.label==='新组件')
  })
  const first=await fresh()
  assert.deepEqual(await read(),freshState)
  await page.waitForFunction(key=>JSON.parse(localStorage.getItem('dsh-component-sessions.v1')).items.find(i=>i.key===key)?.installed,first.key)
  await home.click()
  await page.locator('.ecs-component').waitFor({state:'detached'})
  assert.equal(await page.getByRole('tab',{name:first.label,exact:true}).count(),0)
  await button('更多会话视图').click()
  await page.getByRole('menuitem',{name:'浏览更多插件',exact:true}).waitFor()
  assert.equal(await page.getByRole('menuitem',{name:first.label,exact:true}).count(),0)
  await page.keyboard.press('Escape')
  const change=async action=>{
    await page.getByText('插件',{exact:true}).first().click()
    await button('查看 DSH 组件扩展').click()
    await button(action+' · '+first.label).click()
    await button((action==='解除管理'?'加入组件列表':'解除管理')+' · '+first.label).waitFor()
    await home.click()
    await page.getByRole('tab',{name:'对话',exact:true}).waitFor()
  }
  await change('解除管理')
  await page.getByRole('tab',{name:first.label,exact:true}).click()
  assert.deepEqual(await read(true),savedState)
  await change('加入组件列表')
  await page.locator('iframe[sandbox]:visible').first().waitFor({state:'hidden'})
  await page.reload()
  await page.getByRole('tab',{name:'对话',exact:true}).waitFor()
  await page.locator('.ecs-nav').getByRole('button',{name:first.label,exact:true}).click()
  assert.deepEqual(await read(),savedState)
  await home.click()
  await page.locator('.ecs-component').waitFor({state:'detached'})
  await fresh()
  assert.deepEqual(await read(),freshState)
  assert.ok(requests.length>=4 && requests.every(s=>s==='https://api.ecs.test/info'))
  await home.click()
  await page.locator('.ecs-component').waitFor({state:'detached'})
  await page.route(/^http:\/\/ecs-[0-9a-f]+\.localhost:\d+\//,route=>route.abort())
  await page.locator('.ecs-nav').getByRole('button',{name:first.label,exact:true}).click()
  await page.getByText(/组件存储暂不可用/).waitFor({timeout:6000})
  assert.equal(await page.locator('.ecs-component iframe:visible').first().getAttribute('sandbox'),'allow-scripts')
})
