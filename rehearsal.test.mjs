import test,{describe} from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createServer} from 'node:net'
import {createHash} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import {chmodSync,existsSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {checkout} from './demos/01-hot-upgrade/release.mjs'
import {probe} from './demos/02-agent-debug/probe.mjs'

const live=fileURLToPath(new URL('./live.mjs',import.meta.url))
const mcp=fileURLToPath(new URL('./demos/02-agent-debug/mcp.mjs',import.meta.url))

// Each test gets its own ports and directory. The short /tmp path fits the macOS socket limit.
const reserved=new Set()
async function bind(port){
  const s=createServer().listen(port,'127.0.0.1')
  await once(s,'listening')
  return s
}
async function freePort(){
  for(let i=0;i<50;i++){
    const a=await bind(0), port=a.address().port
    const b=await bind(port+1).catch(()=>null)
    a.close();b?.close()
    if(b && port<65534 && ![port-1,port,port+1].some(p=>reserved.has(p))){reserved.add(port);return port}
  }
  throw Error('No free port pair')
}
async function sandbox(t,extra={}){
  const dir=mkdtempSync('/tmp/stage-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const port=await freePort()
  const env={...process.env,DEMO_TRANSPORT:'',DEMO_DIR:dir,PORT:String(port),...extra}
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
  for(let i=0;i<160;i++){if(await check())return;await wait(50)}
  assert.fail('Timed out waiting for '+what)
}
async function stage(box){
  const child=start(box)
  await until(()=>{
    if(child.exitCode!==null)assert.fail('Startup failed: '+child.errors)
    return child.text.includes('Node rehearsal')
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

describe('rehearsal',{concurrency:4,timeout:60000},()=>{
  test('canary distribution, state continuity and rollback',()=>{
    const shop=checkout()
    assert.throws(()=>shop.route(100))
    shop.route(10)
    for(let i=0;i<100;i++)shop.buy(4500)
    assert.equal(shop.stats().v2Orders,10)
    shop.route(100)
    assert.equal(shop.buy(4500).shipping,0)
    shop.route(0)
    assert.deepEqual(shop.buy(4500),{id:102,cents:4500,shipping:500,version:'v1'})
  })
  test('orphaned breakpoint expires',async()=>{
    const p=probe(()=>{},20)
    p.arm();p.tick();p.tick()
    assert.equal(p.inspect().completed,0)
    await until(()=>p.inspect().completed===1,'lease expiry')
    assert.throws(()=>p.resume())
  })
  test('CLI, dashboard and MCP share one process',async t=>{
    const box=await sandbox(t)
    await stage(box)
    assert.equal((await (await post(box.url+'canary')).json()).share,10)
    assert.equal(JSON.parse((await run(box,['promote'])).out).share,100)
    const [init,list]=await rpc(box,[{id:0,method:'initialize',params:{protocolVersion:'2025-06-18'}},{method:'notifications/initialized'},{id:1,method:'tools/list'}])
    assert.equal(init.result.protocolVersion,'2025-06-18')
    assert.deepEqual(list.result.tools.map(x=>[x.name,x.annotations.readOnlyHint]),[['inspect',true]])
    assert.equal((await rpc(box,[{id:1,method:'tools/list'}],'--control'))[0].result.tools.length,3)
    assert.equal((await rpc(box,[tool('arm')]))[0].error.code,-32602)
    assert.ok((await rpc(box,[tool('arm')],'--control'))[0].result)
    await until(async()=>(await status(box)).debug.frame,'the breakpoint')
    const read=async(name,...flags)=>JSON.parse((await rpc(box,[tool(name)],...flags))[0].result.content[0].text)
    const a=await read('inspect')
    assert.equal(a.debug.frame.fee,500)
    await until(async()=>(await status(box)).received>a.received,'traffic during the pause')
    const b=await read('resume','--control')
    assert.equal(b.pid,a.pid)
    assert.equal(b.debug.frame,null)
    const end=JSON.parse((await run(box,['rollback'])).out)
    assert.deepEqual([end.failures,end.lastFailure,end.share],[0,null,0])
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
      [{},['bogus'],/^Usage/],[{},['buy'],/^Usage/],[{},['status','x'],/^Usage/],[{},['status'],/^No stage at/]]
    for(const [extra,args,message] of cases){
      const r=await run(await sandbox(t,extra),args)
      assert.equal(r.code,1)
      assert.match(r.err,message)
      assert.equal(r.err.trim().split('\n').length,1,r.err)
    }
  })
  test('a second stage is refused and the first keeps serving',async t=>{
    const box=await sandbox(t)
    await stage(box)
    const second=await run(box,[])
    assert.equal(second.code,1)
    assert.match(second.err,/^Port \d+ is in use/)
    const refused=await run(box,['rollback'])
    assert.deepEqual([refused.code,refused.err],[1,'Invalid rollout transition\n'])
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
    await until(()=>watcher.text.includes('PID '+next.pid),'the next stage')
  })
  test('Unix socket: private, exclusive and recovered after a crash',async t=>{
    const box=await sandbox(t,{DEMO_TRANSPORT:'unix'})
    const first=await stage(box)
    assert.equal(JSON.parse((await run(box,['status'])).out).pid,first.pid)
    await assert.rejects(post('http://127.0.0.1:'+(box.port+1)+'/status'))
    const second=await run({...box,env:{...box.env,PORT:String(await freePort())}},[])
    assert.equal(second.code,1)
    assert.match(second.err,/already running/)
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
  test('TCP mode does not touch DEMO_DIR',async t=>{
    const box=await sandbox(t)
    box.env.DEMO_DIR=box.dir+'/unused'
    await stage(box)
    assert.ok(!existsSync(box.env.DEMO_DIR))
  })
})
