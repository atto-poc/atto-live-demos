import http from 'node:http'
import net from 'node:net'
import {createHash} from 'node:crypto'
import {readFileSync,mkdirSync,lstatSync,unlinkSync} from 'node:fs'
import {homedir} from 'node:os'
import {setTimeout as wait} from 'node:timers/promises'
import {probe} from './demos/02-agent-debug/probe.mjs'

const dir = process.env.DEMO_DIR || homedir()+'/.atto-live-demos'
const socketPath = dir+'/stage.sock'
const transport = process.env.DEMO_TRANSPORT || 'tcp'
const unix = transport==='unix'
const port = Number(process.env.PORT || 7421)
const maxReply = 1_000_000
const usage = 'Usage: node live.mjs [serve|watch|status|canary|promote|rollback|arm [line]|clear|resume]'

const validPort=n=>Number.isInteger(n)&&n>=1024&&n<=65534

// Checked on first use so that importers such as the MCP server can report the problem.
function checkSettings() {
  // A misspelled transport must not quietly fall back to the open TCP API.
  if(transport!=='tcp' && !unix) throw Error('DEMO_TRANSPORT must be tcp or unix')
  if(!validPort(port)) throw Error('PORT must be a whole number from 1024 to 65534')
}
export async function call(action) {
  checkSettings()
  try { return await request(action) }
  catch(e) {
    if(e.code==='ECONNREFUSED'||e.code==='ENOENT') throw Error('No stage at '+(unix?socketPath:'127.0.0.1:'+(port+1))+'. Start it with node live.mjs')
    throw e
  }
}
function request(action) {
  return new Promise((resolve,reject)=>{
    const r=http.request({...(unix?{socketPath}:{host:'127.0.0.1',port:port+1,headers:{'X-Stage':'1'}}),path:'/'+action,method:'POST',timeout:2000},res=>{
      let body=''
      res.setEncoding('utf8')
      res.on('data',chunk=>{body+=chunk;if(body.length>maxReply)r.destroy(Error('Stage reply too large'))})
      res.on('error',reject)
      res.on('end',()=>{
        let data
        try {data=JSON.parse(body)} catch {return reject(Error('Unexpected reply. Is another program using this port?'))}
        if(res.statusCode!==200) return reject(Error(data?.error||'Stage refused the request'))
        resolve(data)
      })
    })
    r.on('timeout',()=>r.destroy(Error('Stage timeout')))
    r.on('error',reject)
    r.end()
  })
}
function listen(server,options) {
  return new Promise((resolve,reject)=>{
    server.once('error',reject)
    server.listen(options,()=>{server.off('error',reject);resolve()})
  })
}
// A killed stage leaves its socket file behind. Remove it only when nothing answers.
function removeStaleSocket() {
  return new Promise((resolve,reject)=>{
    const c=net.connect(socketPath)
    c.once('connect',()=>{c.destroy();reject(Error('A stage is already running at '+socketPath))})
    c.once('error',e=>{
      if(e.code!=='ECONNREFUSED' || !lstatSync(socketPath).isSocket()) return reject(e)
      unlinkSync(socketPath)
      resolve()
    })
  })
}
async function listenOnSocket(server) {
  try { await listen(server,{path:socketPath}) }
  catch(e) {
    if(e.code!=='EADDRINUSE') throw e
    await removeStaleSocket()
    await listen(server,{path:socketPath})
  }
}
// Allow only the page's own inline script and style.
function contentPolicy(page) {
  const hash=tag=>"'sha256-"+createHash('sha256').update(page.split('<'+tag+'>')[1].split('</'+tag+'>')[0]).digest('base64')+"'"
  return "default-src 'none'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; script-src "+hash('script')+'; style-src '+hash('style')
}
async function serve() {
  checkSettings()
  const control=process.env.ATTO_ADP_CONTROL_TOKEN
  delete process.env.ATTO_ADP_CONTROL_TOKEN
  delete process.env.ATTO_DEBUG_TOKEN
  const adpPort=process.env.ADP_PORT?Number(process.env.ADP_PORT):null
  if(adpPort!==null && !validPort(adpPort)) throw Error('ADP_PORT must be a whole number from 1024 to 65534')
  mkdirSync(dir,{mode:0o700,recursive:true})
  const info=lstatSync(dir)
  if(!info.isDirectory() || info.uid!==process.getuid() || (info.mode & 0o077)) throw Error('DEMO_DIR must be a real directory that you own with mode 700: '+dir)
  // Loaded here so that the CLI and MCP clients need neither guests nor SQLite.
  const {backend,sites}=await import('./lambda/pricing.mjs')
  const {checkout,claim}=await import('./stack/checkout.mjs')
  const {adpServer}=await import('./demos/02-agent-debug/adp.mjs')
  const ledger=dir+'/'+backend+'.sqlite'
  claim(ledger)
  const shop=await checkout(ledger), events=[], samples=[]
  let sent=0, failures=0, received=0, lastFailure=null
  function log(message){
    events.unshift(new Date().toISOString().slice(11,19)+'  '+message)
    events.splice(7)
    console.log(events[0])
  }
  const debug=probe(log,30000,sites)
  const state=()=>({mode:'Compiled Atto · '+backend,pid:process.pid,...shop.stats(),sent,received,failures,lastFailure,samples,events,debug:debug.inspect()})
  const actions=new Map([
    ['status',()=>{}],['canary',()=>shop.route(10)],['promote',()=>shop.route(100)],
    ['rollback',()=>shop.route(0)],['arm',()=>debug.arm()],['clear',()=>debug.clear()],['resume',()=>debug.resume()]
  ])
  for(const {line,build} of sites) actions.set('arm/'+line+'/'+build,()=>debug.arm(line,build))
  const host='127.0.0.1:'+port
  const page=readFileSync(new URL('./stage.html',import.meta.url),'utf8')
  const policy=contentPolicy(page)
  function handler(web){
    return (req,res)=>{
      res.setHeader('Cache-Control','no-store')
      res.setHeader('X-Frame-Options','DENY')
      res.setHeader('X-Content-Type-Options','nosniff')
      res.setHeader('Referrer-Policy','no-referrer')
      res.setHeader('Cross-Origin-Resource-Policy','same-origin')
      if(web && (req.headers.host!==host || (req.headers.origin && req.headers.origin!=='http://'+host))) {
        res.writeHead(403,{'Content-Type':'text/plain; charset=utf-8'}).end('Open http://'+host+'\n');return
      }
      if(web && req.url==='/' && req.method==='GET'){
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':policy}).end(page);return
      }
      const key=req.url.slice(1)
      res.setHeader('Content-Type','application/json')
      try {
        if(req.method!=='POST'||(web && req.headers['x-stage']!=='1')) throw Error('Invalid request')
        if(!web && !unix && (req.headers.origin || req.headers.host!=='127.0.0.1:'+(port+1) || req.headers['x-stage']!=='1')) throw Error('Invalid client')
        if(!web && key==='buy') return res.end(JSON.stringify(shop.buy(4500)))
        if(key.startsWith('arm/')&&!actions.has(key))throw Error('No matching probe for that line and build. Inspect available sites.')
        if(!actions.has(key)) throw Error('Unknown command')
        actions.get(key)()
        if(['canary','promote','rollback'].includes(key)) log(key+' • v2 traffic '+shop.stats().share+'%')
        res.end(JSON.stringify(state()))
      }catch(e){res.writeHead(400).end(JSON.stringify({error:e.message}))}
    }
  }
  const api=http.createServer(handler(false))
  const ui=http.createServer(handler(true))
  // Closing the API also removes its socket file, so every exit path goes through here.
  const stop=code=>{api.close();ui.close();shop.close();process.exit(code)}
  for(const sig of ['SIGINT','SIGTERM','SIGHUP']) process.once(sig,()=>stop(0))
  try {
    await (unix?listenOnSocket(api):listen(api,{host:'127.0.0.1',port:port+1}))
    await listen(ui,{host:'127.0.0.1',port})
    if(adpPort!==null) await listen(adpServer(debug,control),{host:'127.0.0.1',port:adpPort})
  } catch(e) {
    console.error(e.code==='EADDRINUSE'?'Port '+e.port+' is in use. Stop the other program or set '+(e.port===adpPort?'ADP_PORT':'PORT'):'Cannot start: '+e.message)
    stop(1)
  }
  log('Compiled Atto · '+backend+' • http://'+host)
  setInterval(async()=>{
    sent++
    try {await call('buy');received++}
    catch(e){failures++;if(e.message!==lastFailure)log('Order request failed • '+(lastFailure=e.message))}
  },50)
  let prev=0
  setInterval(()=>{samples.push([received-prev,shop.stats().share]);prev=received;samples.splice(0,Math.max(0,samples.length-60))},1000)
}
async function watch() {
  checkSettings()
  while(true){
    const time=new Date().toISOString().slice(11,19)
    try {
      const s=await call('status')
      console.log(time,s.mode,'PID',s.pid,'| v2',s.share+'% | receipts',s.received,'| failures',s.failures,'|',s.debug.frame?'PAUSED':'running')
    } catch(e){console.log(time,'DISCONNECTED',e.message)}
    await wait(1000)
  }
}
async function main() {
  const [action='serve',...extra]=process.argv.slice(2)
  const commands=new Map([['serve',serve],['watch',watch]])
  for(const name of ['status','canary','promote','rollback','arm','clear','resume']) commands.set(name,async()=>console.log(JSON.stringify(await call(name),null,2)))
  if(action==='arm'&&extra.length===1&&/^[1-9][0-9]*$/.test(extra[0])){
    const {debug}=await call('status')
    const site=debug.sites.find(s=>s.line===Number(extra[0]))
    if(!site)throw Error('Available lines: '+debug.sites.map(s=>s.line).join(', '))
    console.log(JSON.stringify(await call('arm/'+site.line+'/'+site.build),null,2))
    return
  }
  if(extra.length || !commands.has(action)) throw Error(usage)
  await commands.get(action)()
}
// Older Node leaves this undefined, and the script would exit without a word.
if(import.meta.main===undefined) throw Error('This Node.js version is too old. Use 24.2 or newer')
if(import.meta.main) main().catch(e=>{console.error(e.message);process.exitCode=1})
