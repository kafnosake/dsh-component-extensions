import {lstat, readFile, rename, rmdir, unlink} from 'node:fs/promises'
import {basename, isAbsolute, join, relative} from 'node:path'
import {randomUUID} from 'node:crypto'
import {panelName} from './library.js'

const dedicated = /^.{1,48}\.ecs-[a-f0-9]{16}$/u
const same = (a,b)=>!!a && !!b && isAbsolute(a) && isAbsolute(b) && !relative(a,b)
const missing = e=>{ if (e.code!=='ENOENT') throw e }

// All paths are built on the host from the actual Session and fixed filenames.
// Never traverse links, remove whole trees, or accept a path from a click.
async function regular(root,parts) {
  let path=root
  for (let index=0;index<=parts.length;index++) {
    if (index) path=join(path,parts[index-1])
    const stat=await lstat(path).catch(missing)
    if (!stat) return
    if (index===parts.length ? !stat.isFile() : !stat.isDirectory()) {
      throw Error('组件路径包含链接或异常文件，已停止删除。')
    }
  }
  return path
}

async function verify(file,name,key) {
  const pkg=JSON.parse(await readFile(file,'utf8'))
  const view=pkg.dshComponent?.view
  if (pkg.name!==name || pkg.dshComponent?.version!==1 ||
      (view!=='dsh-library-'+key && view!==name)) throw Error('插件标识不匹配，已停止删除。')
}

async function collectPackage({manager,profile,panels},item,files,empty) {
  if (!item.installed && !item.standalone && !item.generated) return
  const name=panelName(item.key)
  const packageDir=join(panels,'packages',name)
  const manifest=await regular(panels,['packages',name,'package.json'])
  if (manifest) {
    await verify(manifest,name,item.key)
    for (const file of ['component.html','client.js','index.js','icon.svg','locale/en.json','cordis.patch.yml','package.json']) {
      const source=await regular(panels,['packages',name,...file.split('/')])
      if (source) files.push(source)
    }
    empty.push(join(packageDir,'locale'),packageDir)
  }
  const override=await regular(panels,[name,'component.html'])
  if (override) {
    files.push(override)
    empty.push(join(panels,name))
  }
  if (!manager || !profile) throw Error('插件管理器还未就绪，请稍后重试。')
  const installed=(await manager.listBundles({names:[name]})).find(b=>b.name===name && b.installed)
  if (!installed) return
  // The installed module itself may legitimately be a profile link.
  // Read its identity, but leave the uninstall to the DSH package manager.
  await verify(join(profile,'node_modules',name,'package.json'),name,item.key)
  return async()=>{
    const result=await manager.removeBundle(name)
    if (!['applied','restart-required'].includes(result.application)) {
      throw Error('未能卸载独立插件，已保留组件源码。请先在插件页卸载「'+name+'」后重试。')
    }
  }
}

export async function removeComponent(services,item,signal) {
  const {sessions,agents,workingDirectory:wd} = services
  const {sessionId:id,key}=item
  const files=[], empty=[]
  const agent=id && agents?.get(id)
  if (agent?.status==='running') throw Error('组件会话仍在运行，请等任务结束后再删除。')
  if (!item.file && !item.generated) return // Never uninstall someone else's plugin.
  let source,restore
  if (item.file) {
    const session=sessions.get(id)
    if (!session || session.header.origin==='subagent' || !wd || wd.host(session)) {
      throw Error('无法确认组件所属的本地会话，已停止删除。')
    }
    const cwd=wd.get(session)
    if (!cwd || !isAbsolute(cwd)) throw Error('无法确认工作目录。')
    if (item.file==='component.html') {
      if (!same(item.cwd,cwd) || !dedicated.test(basename(cwd)) ||
          (!item.originCwd && !same(session.header.cwd,cwd))) throw Error('会话工作目录已变化，已停止删除。')
      if (item.originCwd) {
        if (!agent || !isAbsolute(item.originCwd) || same(item.originCwd,cwd)) throw Error('原工作区暂不可用。')
        restore=()=>wd.set(agent,item.originCwd,signal)
        empty.push(cwd)
      }
      source=await regular(cwd,['component.html'])
    } else {
      if (!/^[a-f0-9]{16}$/.test(key) || item.file!=='.dsh-components/'+key+'/index.html') {
        throw Error('组件路径无效。')
      }
      source=await regular(cwd,['.dsh-components',key,'index.html'])
      empty.push(join(cwd,'.dsh-components',key))
    }
  }
  const uninstall=await collectPackage(services,item,files,empty)
  signal.throwIfAborted()
  if (agent?.status==='running') throw Error('组件会话仍在运行，请等任务结束后再删除。')
  // Hold the original next to its source while DSH is uninstalling. A
  // refused uninstall leaves it intact and the catalog entry stays editable.
  const staged=source && source+'.'+randomUUID()+'.deleting'
  if (source) await rename(source,staged)
  try {
    await uninstall?.()
    for (const file of files) await unlink(file).catch(missing)
    await restore?.()
    if (staged) await unlink(staged)
  } catch (error) {
    if (staged && !await lstat(source).catch(missing)) await rename(staged,source)
    throw error
  }
  for (const dir of empty) await rmdir(dir).catch(()=>{}) // Only empty, dedicated folders.
}
