import {mkdir, readFile, rename, writeFile, rmdir, lstat} from 'node:fs/promises'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {gzipSync} from 'node:zlib'
import {destination} from './model.js'
import {catalogEntry} from './storage.js'
import {panelName} from './library.js'
import {iconFromHtml, iconFor, safeIcon} from './icons.js'
import {standaloneClient} from './standalone.js'
import {sandboxHead} from './view.js'
import {createFrame,apiOrigins} from './frame.js'
import {frameIssuer} from './origin.js'
export {frameIssuer}

// Inspect only package manifests of active tab owners, without loading
// their code or copying arbitrary metadata into the library.
export async function readDeclarations(profile,modules) {
  if (!profile || !Array.isArray(modules)) return []
  const declarations = []
  for (const module of new Set(modules.slice(0,256))) {
    if (typeof module!=='string' || !/^(?:@[\w-][\w.-]*\/)?[\w-][\w.-]*$/.test(module)) continue
    try {
      const file = join(profile,'node_modules',module,'package.json')
      const manifest = JSON.parse(await readFile(file,'utf8'))
      const meta = manifest.dshComponent
      if (manifest.name===module && meta?.version===1 && typeof meta.view==='string') {
        const tools=Array.isArray(meta.tools) ? meta.tools.filter(s=>typeof s==='string' && /^[\w.-]{1,128}$/.test(s)).slice(0,64) : []
        declarations.push({module,view:meta.view,library:meta.library===true,...(meta.session==='dedicated'?{session:'dedicated'}:{}),icon:safeIcon(meta.icon),tools})
      }
    } catch { /* An unrelated or disappearing extension cannot block other views. */ }
  }
  return declarations
}

export async function moveSession(scope,catalog,data,signal) {
  const {sessionId,key,label,root} = data
  const agent = scope.agents?.get(sessionId)
  const service = scope.workingDirectory
  if (!agent || !service || agent.session.header.origin === 'subagent') throw Error('请先在本地打开这个会话。')
  if (agent.status === 'running') throw Error('请等当前回复完成后再移动。')
  if (service.host(agent.session)) throw Error('远程会话请保留在原工作区。')
  const originCwd = service.get(agent.session)
  const entry = catalogEntry({sessionId,key,label,originCwd,file:'component.html',standalone:true,
    autoName:true,createdAt:Date.now(),updatedAt:Date.now()})
  const previous = (await catalog.list()).find(i=>i.sessionId===sessionId || i.key===key)
  if (previous) {
    if (previous.sessionId === sessionId && previous.cwd === originCwd && previous.originCwd) return previous
    throw Error('这个会话或组件已经存在，请重新打开。')
  }
  let cwd
  try { cwd = destination(root,label,key) }
  catch { cwd = destination(root,'组件',key) }
  signal.throwIfAborted()
  await mkdir(root,{recursive:true})
  await mkdir(cwd)
  try {
    entry.cwd = await service.set(agent,cwd,signal)
    await catalog.put(entry)
    return entry
  } catch (e) {
    if (entry.cwd) await service.set(agent,originCwd)
    await rmdir(cwd).catch(()=>{}) // Never remove a nonempty folder.
    throw e
  }
}

// Plugin code is fixed. Component HTML remains an opaque data file, never
// an executable host or client module. Package only the explicit allowlist.
export function panelFiles(item,html) {
  const name = panelName(item.key)
  if (typeof html!=='string' || !html.trim() || Buffer.byteLength(html)>1024*1024) throw Error('组件 HTML 为空或超过 1 MiB。')
  const label = item.label.slice(0,64)
  const icon = iconFromHtml(html) || safeIcon(item.icon)
  const glyph = iconFor({label,icon})
  const library = !item.workspaceOnly
  const view = (library ? 'dsh-library-' : 'dsh-panel-') + item.key
  const manifest = {
    name, version:'1.0.0', description:label, type:'module', main:'./index.js', icon:'icon.svg',
    exports:{'.':'./index.js','./client':'./client.js','./package.json':'./package.json','./locale/*.json':'./locale/*.json'},
    dsh:{bundle:{patch:'./cordis.patch.yml'},client:{platform:'web',immediately:true,
      inject:['@deepseek-ai/dsh-client-connection','@deepseek-ai/dsh-client-ui-conversation']}},
    dshComponent:{version:1,library,view,icon},
  }
  const host = [
    "import {readFile,writeFile,mkdir,rename} from 'node:fs/promises'",
    "import {join} from 'node:path'",
    "import {randomUUID} from 'node:crypto'",
    "export const inject = ['connection','webServer']",
    frameIssuer.toString(),
    'export function apply(ctx) {',
    "  const issueFrame=frameIssuer(ctx)",
    "  ctx.connection.rpc.handle('/"+name+"',async(method,data,signal,peer)=>{",
    "    const failure = {ok:false,error:{code:'panel/read',message:'无法读取组件。',details:{}}}",
    "    if (peer?.principal?.kind !== 'owner') return failure",
    '    try {',
    "      const root = ctx.get('dshPath')('data','panels',ctx.get('profileContext')?.name || 'default')",
    "      if (method==='frame') return {ok:true,value:await issueFrame(root,'"+item.key+"',data.parent)}",
    "      const dir = join(root,'"+name+"')",
    "      const file = join(dir,'component.html')",
    "      if (method === 'save' && typeof data?.html==='string' && Buffer.byteLength(data.html)<=1024*1024) {",
    "        await mkdir(dir,{recursive:true})",
    "        const temp = join(dir,randomUUID()+'.tmp')",
    "        await writeFile(temp,data.html,{flag:'wx',mode:0o600,signal})",
    "        await rename(temp,file)",
    "        return {ok:true,value:null}",
    "      }",
    "      if (method !== 'read') return failure",
    "      const html = await readFile(file,{encoding:'utf8',signal}).catch(e=>{",
    "        if (e.code !== 'ENOENT') throw e",
    "        return readFile(new URL('./component.html',import.meta.url),{encoding:'utf8',signal})",
    "      })",
    '      return {ok:true,value:{html}}',
    '    } catch { return failure }',
    '  })',
    '}',
  ].join('\n')
  return {
    'package.json':JSON.stringify(manifest,null,2),
    'locale/en.json':JSON.stringify({meta:{title:label}}),
    'icon.svg':'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 32 32">'+
      '<rect x="-4" y="-4" width="32" height="32" rx="9" fill="'+glyph.color+'"/>'+
      '<path fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="'+glyph.path+'"/></svg>',
    'cordis.patch.yml':'- insert:\n    - id: '+name+'\n      name: '+name+'\n      config: {}\n',
    'index.js':host,
    'client.js':'('+standaloneClient.toString()+')(...'+JSON.stringify([name,view,label,sandboxHead])+','+
      createFrame.toString()+','+apiOrigins.toString()+')\n',
    'component.html':html,
  }
}

// The archive contains only fixed, short ASCII paths. A small ustar writer
// avoids spawning npm or executing lifecycle scripts in a user's workspace.
export function packageArchive(files) {
  const parts = []
  for (const [name,text] of Object.entries(files)) {
    if (!/^(?:locale\/)?[\w-][\w.-]*$/.test(name) || name.length>80) throw Error('无效的打包文件名。')
    const body = Buffer.from(text)
    const header = Buffer.alloc(512)
    const octal = (offset,n,size)=>header.write(n.toString(8).padStart(size-1,'0')+'\0',offset)
    header.write('package/'+name)
    octal(100,0o644,8)
    octal(108,0,8)
    octal(116,0,8)
    octal(124,body.length,12)
    octal(136,0,12)
    header.fill(32,148,156)
    header.write('0',156)
    header.write('ustar\0'+'00',257)
    octal(148,header.reduce((sum,x)=>sum+x,0),7)
    parts.push(header,body,Buffer.alloc((512-body.length%512)%512))
  }
  return gzipSync(Buffer.concat([...parts,Buffer.alloc(1024)]))
}

export async function publishPanel(folder,manager,item,html,install) {
  const name = panelName(item.key)
  const dir = join(folder,name)
  const files = panelFiles(item,html)
  await mkdir(folder,{recursive:true})
  await mkdir(dir,{recursive:true})
  if (!(await lstat(dir)).isDirectory()) throw Error('组件发布路径不能是链接。')
  const locale = join(dir,'locale')
  await mkdir(locale,{recursive:true})
  if (!(await lstat(locale)).isDirectory()) throw Error('组件名称目录不能是链接。')
  for (const [file,text] of Object.entries(files)) {
    const target = join(dir,file)
    const previous = await lstat(target).catch(e=>{ if (e.code!=='ENOENT') throw e })
    if (previous && !previous.isFile()) throw Error('组件发布文件不能是链接。')
    if (previous && previous.size===Buffer.byteLength(text) && await readFile(target,'utf8')===text) continue
    const tmp = join(dir,randomUUID()+'.tmp')
    await writeFile(tmp,text,{flag:'wx',mode:0o600})
    await rename(tmp,target)
  }
  if (!install) return {application:'updated'}
  if (!manager) throw Error('DSH 插件管理器尚未就绪。')
  const installed = (await manager.listBundles({names:[name]})).find(b=>b.name===name && b.availability!=='missing')
  if (installed) return {application:installed.enabled ? 'present' : 'disabled'}
  const result = await manager.installBundle('link:'+dir)
  if (!['applied','restart-required'].includes(result.application) || result.bundle!==name) {
    console.warn('[component-sessions] 本地组件安装失败',result.error?.message || result.application)
    throw Error('独立插件未能安装。可在「更多」重试或导出插件包。')
  }
  return {application:result.application}
}
