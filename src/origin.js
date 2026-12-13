// This factory also ships inside exported panels. Only a blank bootstrap is
// served on loopback. The HTML travels from the parent to that exact frame.
export function frameIssuer(ctx) {
  const symbol = Symbol.for('dsh.panel.loopback.v1')
  const pool = globalThis[symbol] ??= new Map()
  const held = new Set()
  let disposed = false
  ctx.effect?.(()=>async()=>{
    disposed=true
    for (const entry of held) {
      if (--entry.refs) continue
      if (pool.get(entry.root)===entry) pool.delete(entry.root)
      const state=await entry.ready.catch(()=>null)
      if (state) await state.close()
    }
    held.clear()
  },'component frame origins')

  async function start(root) {
    const {createServer}=await import('node:http')
    const {createHmac,randomBytes}=await import('node:crypto')
    const {join}=await import('node:path')
    const {mkdir,readFile,writeFile}=await import('node:fs/promises')
    await mkdir(root,{recursive:true})
    const config=join(root,'.browser-origin.json')
    const saved=await readFile(config,'utf8').then(JSON.parse,e=>{
      if (e.code!=='ENOENT') throw e
    })
    if (saved && (!Number.isInteger(saved.port) || saved.port<1024 || saved.port>65535 ||
      !/^[a-f0-9]{64}$/.test(saved.secret))) throw Error('组件存储地址无效。')
    const secret=saved?.secret || randomBytes(32).toString('hex')
    const tickets=new Map()
    const server=createServer((req,res)=>{
      const ticket=tickets.get(req.url)
      if (!ticket || ticket.until<Date.now() || req.method!=='GET' ||
          req.headers.host!==ticket.host || req.headers['sec-fetch-dest']!=='iframe') {
        res.writeHead(404).end()
        return
      }
      tickets.delete(req.url)
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
        'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
        'Content-Security-Policy':"frame-ancestors "+ticket.parent+"; base-uri 'none'; form-action 'none'; worker-src 'none'"})
      res.end('<!doctype html><meta charset="utf-8"><script>addEventListener("message",function receive(e){'+
        'if(e.source!==parent||e.origin!=='+JSON.stringify(ticket.parent)+'||e.data?.type!=="dsh-panel-document")return;'+
        'removeEventListener("message",receive);document.open();document.write(e.data.source);document.close()'+
        '});parent.postMessage("dsh-panel-ready",'+JSON.stringify(ticket.parent)+')</script>')
    })
    await new Promise((resolve,reject)=>{
      server.once('error',reject)
      server.listen(saved?.port || 0,'127.0.0.1',()=>{server.off('error',reject);resolve()})
    })
    server.unref()
    const {port}=server.address()
    // Never silently switch ports. Doing so would strand the user's data.
    if (!saved) {
      try {await writeFile(config,JSON.stringify({port,secret}),{flag:'wx',mode:0o600})}
      catch(e){server.close();throw e}
    }
    return {
      issue(key,parent) {
        const now=Date.now()
        for (const [path,ticket] of tickets) if (ticket.until<now) tickets.delete(path)
        if (tickets.size>=512) throw Error('打开的组件过多，请稍后再试。')
        const host='ecs-'+createHmac('sha256',secret).update(key).digest('hex').slice(0,36)+'.localhost:'+port
        const path='/'+randomBytes(24).toString('hex')
        tickets.set(path,{parent,host,until:now+30000})
        return 'http://'+host+path
      },
      close:()=>new Promise(resolve=>{tickets.clear();server.close(resolve);server.closeAllConnections()})
    }
  }
  return async(root,key,parent)=>{
    if (disposed || typeof key!=='string' || !/^[a-f0-9]{16}$/.test(key) ||
        typeof parent!=='string' || !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:[0-9]{1,5})?$/.test(parent) ||
        new URL(parent).origin!==parent) throw Error('组件本地存储仅支持本机 DSH。')
    let entry=pool.get(root)
    if (!entry) {
      entry={root,refs:0,ready:start(root)}
      pool.set(root,entry)
    }
    if (!held.has(entry)) {held.add(entry);entry.refs++}
    let state
    try {state=await entry.ready}
    catch(e) {if (pool.get(root)===entry) pool.delete(root);held.delete(entry);throw e}
    if (disposed) throw Error('组件服务已关闭。')
    return state.issue(key,parent)
  }
}
