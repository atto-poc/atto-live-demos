import test,{describe} from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {connect,createServer} from 'node:net'
import {createHash,randomBytes} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import {appendFileSync,chmodSync,cpSync,existsSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {checkout} from './stack/checkout.mjs'
import {probe} from './demos/02-agent-debug/probe.mjs'

const backend=process.env.ATTO_BACKEND||'rs'
const pricing=fileURLToPath(new URL('./lambda/pricing.mjs',import.meta.url))
const live=fileURLToPath(new URL('./live.mjs',import.meta.url))
const mcp=fileURLToPath(new URL('./demos/02-agent-debug/mcp.mjs',import.meta.url))

// Each test gets its own ports and directory. Ports stay below the range that the system
// gives to outgoing connections. The short /tmp path fits the macOS socket limit.
const reserved=new Set()
async function isFree(port){
  const s=createServer()
  const free=await new Promise(resolve=>s.once('error',()=>resolve(false)).listen(port,'127.0.0.1',()=>resolve(true)))
  if(free)await new Promise(resolve=>s.close(resolve))
  return free
}
async function freePort(){
  for(let i=0;i<50;i++){
    const port=10000+2*Math.floor(Math.random()*11000)
    if(reserved.has(port))continue
    reserved.add(port)
    if(await isFree(port) && await isFree(port+1))return port
  }
  throw Error('No free port pair')
}
async function sandbox(t,extra={}){
  const dir=mkdtempSync('/tmp/stage-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const port=await freePort()
  const env={...process.env,DEMO_TRANSPORT:'',ADP_PORT:'',DEMO_DIR:dir,PORT:String(port),...extra}
  return {t,dir,port,env,url:'http://127.0.0.1:'+port+'/',socket:dir+'/stage.sock'}
}
function start(box,args=[],script=live){
  const child=spawn(process.execPath,[script,...args],{env:box.env,stdio:['pipe','pipe','pipe']})
  child.text='';child.errors=''
  child.stdout.on('data',d=>child.text+=d)
  child.stderr.on('data',d=>child.errors+=d)
  child.closed=once(child,'close').then(([code])=>code)
  box.t.after(()=>{child.kill('SIGKILL');return child.closed})
  return child
}
async function run(box,args,script,input=''){
  const child=start(box,args,script)
  child.stdin.end(input)
  return {code:await child.closed,out:child.text,err:child.errors}
}
async function until(check,what){
  for(let i=0;i<300;i++){if(await check())return;await wait(50)}
  assert.fail('Timed out waiting for '+what)
}
async function stage(box,script){
  const child=start(box,[],script)
  await until(()=>{
    if(child.exitCode!==null)assert.fail('Startup failed: '+child.errors)
    return child.text.includes('Compiled Atto')
  },'startup')
  return child
}
const post=(url,headers={'X-Stage':'1'})=>fetch(url,{method:'POST',headers})
const status=async box=>(await post(box.url+'status')).json()
async function rpc(box,messages,...flags){
  const input=messages.map(m=>typeof m==='string'?m:JSON.stringify({jsonrpc:'2.0',...m})).join('\n')+'\n'
  const {out}=await run(box,flags,mcp,input)
  return out.trim().split('\n').filter(Boolean).map(x=>JSON.parse(x))
}
const tool=(name,args={})=>({id:1,method:'tools/call',params:{name,arguments:args}})

function channels(t,port){
  const open=async()=>{const s=connect(port,'127.0.0.1');t.after(()=>s.destroy());await once(s,'connect');return s}
  const channel=async()=>{
    const s=await open()
    let id=0,pending=Buffer.alloc(0)
    const ask=async(method,params)=>{
      const body=Buffer.from(JSON.stringify({id:++id,method,params})),size=Buffer.alloc(4)
      size.writeUInt32BE(body.length)
      s.write(Buffer.concat([size,body]))
      while(pending.length<4||pending.length<4+pending.readUInt32BE())pending=Buffer.concat([pending,(await once(s,'data'))[0]])
      const end=4+pending.readUInt32BE(),reply=JSON.parse(pending.subarray(4,end))
      pending=pending.subarray(end)
      assert.equal(reply.id,id)
      return reply
    }
    return {s,ask}
  }
  return {open,channel}
}

// Native guests start a process per order, so those stages run one at a time.
describe('live checkout',{concurrency:['rs','js'].includes(backend)?4:1,timeout:180000},()=>{
  test('canary distribution, state continuity and rollback',async()=>{
    const shop=await checkout(':memory:')
    assert.throws(()=>shop.route(100))
    shop.route(10)
    for(let i=0;i<100;i++)shop.buy(4500)
    assert.equal(shop.stats().v2Orders,10)
    shop.route(100)
    assert.equal(shop.buy(4500).shipping,0)
    shop.route(0)
    assert.equal(shop.buy(4500).shipping,500)
    assert.equal(shop.stats().orders,102)
    shop.close()
  })
  test('receipts and rollout survive restart, stale epoch cannot write',async t=>{
    const file=(await sandbox(t)).dir+'/shop.db'
    const a=await checkout(file),b=await checkout(file)
    a.route(10)
    assert.throws(()=>b.buy(4500),/Stale writer/)
    a.route(100)
    assert.equal(a.buy(4500).shipping,0)
    a.close();b.close()
    const c=await checkout(file)
    assert.equal(c.stats().share,100)
    c.route(0)
    assert.equal(c.buy(4500).id,2)
    c.close()
  })
  test('orphaned breakpoint expires',async()=>{
    const events=[]
    const p=probe(e=>events.push(e),50)
    try{
      p.arm()
      await until(()=>p.inspect().completed,'lease expiry')
      assert.ok(events.some(e=>e.includes('Lease expiry')))
      assert.equal(p.inspect().lastCharge,5500)
      assert.throws(()=>p.resume())
    }finally{await p.close()}
  })
  test('standalone pricing answers good and bad requests in JSON',async t=>{
    const box=await sandbox(t)
    const ask=async input=>{const r=await run(box,[],pricing,input);assert.equal(r.err,'');return [r.code,JSON.parse(r.out)]}
    const request=payload=>JSON.stringify({provider:'local',requestId:'stage-1',command:{schemaVersion:'atto.worker-command.v1',operation:'shipping',payload}})
    const [code,reply]=await ask(request({version:'v2',cents:4500}))
    assert.deepEqual([code,reply.ok,reply.result.shipping],[0,true,0])
    for(const [input,error] of [['junk','Invalid JSON'],['null','Invalid shipping request'],['{}','Invalid shipping request'],
      [request(),'Invalid shipping request'],[request({version:'debug',cents:5000}),'Invalid shipping request'],
      [request({version:'v2',cents:1}),'Outside compiled fixture'],['x'.repeat(3000),'Request too large']])
      assert.deepEqual(await ask(input),[1,{ok:false,error}])
  })
  test('CLI, dashboard and MCP share one process',async t=>{
    const box=await sandbox(t)
    await stage(box)
    assert.equal((await (await post(box.url+'canary')).json()).share,10)
    assert.equal(JSON.parse((await run(box,['promote'])).out).share,100)
    const [init,list]=await rpc(box,[{id:0,method:'initialize',params:{protocolVersion:'2025-06-18'}},{method:'notifications/initialized'},{id:1,method:'tools/list'}])
    assert.equal(init.result.protocolVersion,'2025-06-18')
    assert.deepEqual(list.result.tools.map(x=>[x.name,x.annotations.readOnlyHint]),[['inspect',true]])
    assert.equal((await rpc(box,[{id:1,method:'tools/list'}],'--control'))[0].result.tools.length,4)
    assert.equal((await rpc(box,[tool('arm')]))[0].error.code,-32602)
    assert.ok((await rpc(box,[tool('arm')],'--control'))[0].result)
    await until(async()=>(await status(box)).debug.frame,'the breakpoint')
    const read=async(name,...flags)=>JSON.parse((await rpc(box,[tool(name)],...flags))[0].result.content[0].text)
    const a=await read('inspect')
    assert.equal(a.debug.frame.fee,500)
    if(backend==='rs')assert.equal(a.debug.frame.scope,'inside Wasm guest')
    if(a.debug.frame.guestPid)process.kill(a.debug.frame.guestPid,0)
    await until(async()=>(await status(box)).received>a.received,'traffic during the pause')
    const b=await read('resume','--control')
    assert.equal(b.pid,a.pid)
    assert.equal(b.debug.frame,null)
    const end=JSON.parse((await run(box,['rollback'])).out)
    assert.deepEqual([end.failures,end.lastFailure,end.share],[0,null,0])
  })
  test('arm a selected site on the running process and reject stale builds',async t=>{
    const box=await sandbox(t)
    await stage(box)
    const first=await status(box)
    const site=first.debug.sites[0]
    const control=async(name,args)=>(await rpc(box,[tool(name,args)],'--control'))[0].result
    assert.equal((await control('arm',{line:9999,build:site.build})).isError,true)
    assert.equal((await control('arm',{line:site.line,build:'0'.repeat(64)})).isError,true)
    assert.equal((await status(box)).debug.armed,false)
    assert.ok((await control('arm',{line:site.line,build:site.build})).content)
    await until(async()=>(await status(box)).debug.frame,'selected site')
    const hit=await status(box)
    assert.equal(hit.debug.frame.line,site.line)
    assert.equal(hit.debug.frame.build,site.build)
    assert.equal(hit.pid,first.pid)
    assert.equal(hit.debug.frame.fee,first.debug.sites.length>1?undefined:500)
    await until(async()=>(await status(box)).received>hit.received,'progress')
    assert.ok((await control('resume')).content)
    await until(async()=>(await status(box)).debug.completed>hit.debug.completed,'resumed order')
    assert.equal((await status(box)).pid,first.pid)
  })
  test('dashboard and API refuse foreign requests',async t=>{
    const box=await sandbox(t)
    await stage(box)
    const api='http://127.0.0.1:'+(box.port+1)+'/'
    const page=await fetch(box.url), html=await page.text()
    const script=html.split('<script>')[1].split('</script>')[0]
    new Function(script)
    const policy=page.headers.get('content-security-policy')
    assert.ok(policy.includes(createHash('sha256').update(script).digest('base64')))
    assert.ok(!policy.includes('unsafe'))
    assert.equal(page.headers.get('x-content-type-options'),'nosniff')
    const wrongHost=await fetch('http://localhost:'+box.port+'/')
    assert.equal(wrongHost.status,403)
    assert.match(await wrongHost.text(),/Open http:\/\/127\.0\.0\.1/)
    const evil={'X-Stage':'1',origin:'https://example.org'}
    assert.equal((await post(box.url+'promote',evil)).status,403)
    assert.equal((await post(box.url+'canary',{})).status,400)
    assert.equal((await post(box.url+'buy')).status,400)
    assert.equal((await post(api+'canary',evil)).status,400)
    assert.equal((await post(api+'canary',{})).status,400)
    assert.equal((await fetch(api+'canary',{headers:{'X-Stage':'1'}})).status,400)
    assert.equal((await status(box)).share,0)
  })
  test('MCP reports protocol errors with valid codes and ids',async t=>{
    const box=await sandbox(t)
    const replies=await rpc(box,['junk','','[]','{"jsonrpc":"1.0","id":3,"method":"ping"}',
      {id:{a:1},method:'ping'},{id:4,method:'nope'},{...tool('inspect',[]),id:5},{...tool('inspect',7),id:6},
      {...tool('constructor'),id:7},{id:'s',method:'ping'},{...tool('inspect'),id:8}])
    assert.deepEqual(replies.map(r=>[r.id,r.error?.code]),[[null,-32700],[null,-32600],[3,-32600],
      [null,-32600],[4,-32601],[5,-32602],[6,-32602],[7,-32602],['s',undefined],[8,undefined]])
    assert.equal(replies.at(-1).result.isError,true)
    assert.match(replies.at(-1).result.content[0].text,/No stage at/)
  })
  test('bad settings and commands fail with one clear line',async t=>{
    const cases=[[{DEMO_TRANSPORT:'UNIX'},[],/DEMO_TRANSPORT must be/],[{DEMO_TRANSPORT:'unx'},['status'],/DEMO_TRANSPORT must be/],
      [{PORT:'abc'},[],/PORT must be/],[{PORT:'65535'},[],/PORT must be/],[{PORT:'80'},['status'],/PORT must be/],
      [{ADP_PORT:'70000'},[],/ADP_PORT must be/],[{ATTO_BACKEND:'nope'},[],/Unknown backend/],[{},['bogus'],/^Usage/],[{},['buy'],/^Usage/],[{},['status','x'],/^Usage/],[{},['status'],/^No stage at/]]
    for(const [extra,args,message] of cases){
      const r=await run(await sandbox(t,extra),args)
      assert.equal(r.code,1)
      assert.match(r.err,message)
      assert.equal(r.err.trim().split('\n').length,1,r.err)
    }
  })
  test('a second stage is refused and the first keeps serving',async t=>{
    const box=await sandbox(t), other=await sandbox(t)
    await stage(box)
    const sameLedger=await run({...other,env:{...other.env,DEMO_DIR:box.dir}},[])
    assert.equal(sameLedger.code,1)
    assert.match(sameLedger.err,/Another stage is using/)
    const samePort=await run({...other,env:{...other.env,PORT:box.env.PORT}},[])
    assert.equal(samePort.code,1)
    assert.match(samePort.err,/Port \d+ is in use.*set PORT/)
    const sameAdp=await run({...other,env:{...other.env,ADP_PORT:box.env.PORT}},[])
    assert.equal(sameAdp.code,1)
    assert.match(sameAdp.err,/Port \d+ is in use.*set ADP_PORT/)
    const refused=await run(box,['rollback'])
    assert.deepEqual([refused.code,refused.err],[1,'Invalid rollout transition\n'])
    const before=await status(box)
    await until(async()=>(await status(box)).received>before.received,'more receipts')
    assert.equal((await status(box)).failures,0)
  })
  test('watch survives a stage restart',async t=>{
    const box=await sandbox(t)
    const first=await stage(box)
    const watcher=start(box,['watch'])
    await until(()=>watcher.text.includes('PID '+first.pid),'the first stage')
    first.kill()
    assert.equal(await first.closed,0)
    await until(()=>watcher.text.includes('DISCONNECTED'),'the outage')
    const next=await stage(box)
    assert.ok((await status(box)).orders>0)
    await until(()=>watcher.text.includes('PID '+next.pid),'the next stage')
  })
  test('Unix socket: private, exclusive and recovered after a crash',async t=>{
    const box=await sandbox(t,{DEMO_TRANSPORT:'unix'})
    const first=await stage(box)
    assert.equal(JSON.parse((await run(box,['status'])).out).pid,first.pid)
    await assert.rejects(post('http://127.0.0.1:'+(box.port+1)+'/status'))
    const second=await run({...box,env:{...box.env,PORT:String(await freePort())}},[])
    assert.equal(second.code,1)
    assert.match(second.err,/Another stage is using/)
    assert.equal(JSON.parse((await run(box,['status'])).out).pid,first.pid)
    first.kill('SIGKILL');await first.closed
    assert.ok(existsSync(box.socket))
    const next=await stage(box)
    assert.equal(JSON.parse((await run(box,['status'])).out).pid,next.pid)
    next.kill('SIGHUP')
    assert.equal(await next.closed,0)
    assert.ok(!existsSync(box.socket))
  })
  test('Unix socket: shared directories and foreign files are left alone',async t=>{
    const box=await sandbox(t,{DEMO_TRANSPORT:'unix'})
    chmodSync(box.dir,0o755)
    assert.match((await run(box,[])).err,/mode 700/)
    chmodSync(box.dir,0o700)
    writeFileSync(box.socket,'keep me')
    assert.equal((await run(box,[])).code,1)
    assert.ok(existsSync(box.socket))
  })
  test('a broken debugger leaves checkout running',{skip:backend!=='rs'},async t=>{
    const box=await sandbox(t), copy=box.dir+'/repo'
    for(const name of ['live.mjs','stage.html','compiled','demos','lambda','stack'])cpSync(new URL('./'+name,import.meta.url),copy+'/'+name,{recursive:true})
    appendFileSync(copy+'/compiled/debug.wasm.b64','x')
    await stage(box,copy+'/live.mjs')
    await until(async()=>(await status(box)).debug.error,'the debugger failure')
    const before=await status(box)
    await until(async()=>(await status(box)).received>before.received,'more receipts')
    const arm=await post(box.url+'arm')
    assert.equal(arm.status,400)
    assert.match((await arm.json()).error,/Debugger stopped/)
    assert.equal((await status(box)).failures,0)
  })
  test('ADP control checks exact build, lease ownership and release on disconnect',async t=>{
    const box=await sandbox(t),port=await freePort()
    const token=randomBytes(32).toString('hex')
    box.env.ADP_PORT=String(port)
    box.env.ATTO_ADP_CONTROL_TOKEN=token
    await stage(box)
    const {channel}=channels(t,port)
    const owner=await channel(),peer=await channel(),observer=await channel()
    const hello=await owner.ask('hello',{version:1,token})
    await peer.ask('hello',{version:1,token})
    await observer.ask('hello',{version:1,token:'0'.repeat(64)})
    const first=await status(box)
    const {file,line}=first.debug.sites[0]
    const cmd=(conn,op,extra={})=>conn.ask('breakpoint',{op,file,line,boot:hello.build.boot_id,manifest:hello.build.static_manifest_sha256,...extra})
    assert.equal((await cmd(observer,'arm')).type,'error')
    for(const extra of [{boot:'stale'},{manifest:'stale'},{file:'wrong'},{line:99999}]){
      assert.equal((await cmd(owner,'arm',extra)).type,'error')
    }
    assert.equal((await cmd(owner,'arm')).type,'breakpoint')
    await until(async()=>(await cmd(owner,'inspect')).state.frame?.line===line,'owner hit')
    const hit=await status(box)
    assert.equal(hit.pid,first.pid)
    assert.equal((await cmd(peer,'resume')).type,'error')
    assert.equal((await cmd(peer,'inspect')).type,'error')
    assert.equal((await post(box.url+'resume')).ok,false)
    await until(async()=>(await status(box)).received>hit.received,'traffic during pause')
    owner.s.destroy()
    await until(async()=>(await status(box)).debug.completed>hit.debug.completed,'automatic release')
    const patch={id:'checkout',sites:[{by:'line',value:{file,line}}],action:{type:'break',hold_ms:30000},
      cohort:{type:'all'},sample_every:1,on_detach:'revert',ttl_secs:60}
    assert.equal((await peer.ask('apply',{patch:{...patch,when:'false'}})).type,'error')
    assert.equal((await peer.ask('apply',{patch})).type,'applied')
    let stop
    await until(async()=>(stop=(await peer.ask('stops',{})).stops[0]),'second session hit')
    assert.equal(stop.line,line)
    assert.equal(stop.fields.subtotal,5000)
    assert.equal((await peer.ask('resume',{stop_id:stop.id+1})).type,'error')
    assert.equal((await peer.ask('resume',{stop_id:stop.id})).type,'resumed')
    assert.equal((await cmd(peer,'resume')).type,'error')
  })
  test('ADP is read-only, renews on ping and drops malformed input',async t=>{
    const box=await sandbox(t), port=await freePort()
    box.env.ADP_PORT=String(port)
    await stage(box)
    const {open,channel}=channels(t,port)
    const {ask}=await channel()
    assert.equal((await ask('sites')).type,'error')
    const hello=await ask('hello',{version:1})
    await wait(20)
    assert.ok((await ask('ping')).session_expires_ms>hello.session_expires_ms)
    assert.equal((await ask('sites')).sites[0].symbol,'checkout.shipping')
    assert.equal((await ask('arm')).type,'error')
    assert.equal((await status(box)).debug.armed,false)
    const bad=await open()
    bad.on('error',()=>{})
    bad.resume()
    bad.write('GET / HTTP/1.1\r\n\r\n')
    await once(bad,'close')
    assert.equal((await ask('info')).sites,(await status(box)).debug.sites.length)
  })
})
