import {listen} from './demos/02-agent-debug/adp.mjs'
import {backend} from './lambda/pricing.mjs'
import http from 'node:http'
import {readFileSync,mkdirSync,lstatSync} from 'node:fs'
import {homedir} from 'node:os'
import {checkout} from './stack/checkout.mjs'
import {probe} from './demos/02-agent-debug/probe.mjs'

const dir = process.env.DEMO_DIR || homedir()+'/.atto-live-demos'
const socketPath = dir+'/stage.sock'
const unix = process.env.DEMO_TRANSPORT==='unix'
const port = Number(process.env.PORT || 7421)
export function call(action) {
  return new Promise((resolve,reject)=>{
    const r=http.request({...(unix?{socketPath}:{host:'127.0.0.1',port:port+1,headers:{'X-Stage':'1'}}),path:'/'+action,method:'POST',timeout:2000},res=>{
      let body=''
      res.on('data',chunk=>body+=chunk)
      res.on('end',()=>{
        try {
          const data=JSON.parse(body)
          if(res.statusCode!==200) throw Error(data.error)
          resolve(data)
        } catch(e){reject(e)}
      })
    })
    r.on('timeout',()=>r.destroy(Error('Stage timeout')))
    r.on('error',reject)
    r.end()
  })
}
async function serve() {
  mkdirSync(dir,{mode:0o700,recursive:true})
  const info=lstatSync(dir)
  if(!info.isDirectory() || info.uid!==process.getuid() || (info.mode & 0o077)) throw Error('Use a private DEMO_DIR')
  const shop=await checkout(dir+'/'+backend+'.sqlite'), events=[], samples=[]
  let sent=0, failures=0, received=0
  function log(message){
    events.unshift(new Date().toISOString().slice(11,19)+'  '+message)
    events.splice(7)
    console.log(events[0])
  }
  const debug=probe(log)
  if(process.env.ADP_PORT)listen(Number(process.env.ADP_PORT),debug)
  const state=()=>({mode:'Compiled Atto · '+backend,pid:process.pid,...shop.stats(),sent,received,failures,samples,events,debug:debug.inspect()})
  const actions=new Map([
    ['status',()=>{}],['canary',()=>shop.route(10)],['promote',()=>shop.route(100)],
    ['rollback',()=>shop.route(0)],['arm',debug.arm],['resume',debug.resume]
  ])
  const host='127.0.0.1:'+port
  const page=readFileSync(new URL('./stage.html',import.meta.url))
  function handler(web){
    return (req,res)=>{
      res.setHeader('Cache-Control','no-store')
      res.setHeader('X-Frame-Options','DENY')
      res.setHeader('Cross-Origin-Resource-Policy','same-origin')
      if(web && (req.headers.host!==host || (req.headers.origin && req.headers.origin!=='http://'+host))) {
        res.writeHead(403).end();return
      }
      if(web && req.url==='/' && req.method==='GET'){
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(page);return
      }
      const key=req.url.slice(1)
      res.setHeader('Content-Type','application/json')
      try {
        if(req.method!=='POST'||(web && req.headers['x-stage']!=='1')) throw Error('Invalid request')
        if(!web && !unix && (req.headers.origin || req.headers.host!=='127.0.0.1:'+(port+1) || req.headers['x-stage']!=='1')) throw Error('Invalid client')
        if(!web && key==='buy') return res.end(JSON.stringify(shop.buy(4500)))
        if(!actions.has(key)) throw Error('Unknown command')
        actions.get(key)()
        if(['canary','promote','rollback'].includes(key)) log(key+' • v2 traffic '+shop.stats().share+'%')
        res.end(JSON.stringify(state()))
      }catch(e){res.writeHead(400).end(JSON.stringify({error:e.message}))}
    }
  }
  const api=http.createServer(handler(false))
  const ui=http.createServer(handler(true))
  api.listen(unix?socketPath:{host:'127.0.0.1',port:port+1},()=>ui.listen(port,'127.0.0.1',()=>{
    log('Compiled Atto · '+backend+' • http://'+host)
    setInterval(async()=>{
      sent++
      try {await call('buy');received++}catch{failures++}
    },50)
    let prev=0
    setInterval(()=>{samples.push([received-prev,shop.stats().share]);prev=received;samples.splice(0,Math.max(0,samples.length-60))},1000)
  }))
  for(const sig of ['SIGINT','SIGTERM']) process.once(sig,()=>{api.close();ui.close();process.exit(0)})
}
if(import.meta.main){
  const action=process.argv[2]||'serve'
  if(action==='serve') await serve()
  else if(action==='watch'){
    while(true){
      const s=await call('status')
      console.log(new Date().toISOString().slice(11,19),s.mode,'PID',s.pid,'| v2',s.share+'% | receipts',s.received,'| failures',s.failures,'|',s.debug.frame?'PAUSED':'running')
      await new Promise(r=>setTimeout(r,1000))
    }
  } else console.log(JSON.stringify(await call(action),null,2))
}
