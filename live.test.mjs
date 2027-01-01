import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {setTimeout as wait} from 'node:timers/promises'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {checkout} from './stack/checkout.mjs'
import {probe} from './demos/02-agent-debug/probe.mjs'

test('canary distribution, state continuity and rollback',async()=>{
  const shop=await checkout(":memory:")
  assert.throws(()=>shop.route(100))
  shop.route(10)
  for(let i=0;i<100;i++)shop.buy(4500)
  assert.equal(shop.stats().v2Orders,10)
  shop.route(100)
  assert.equal(shop.buy(4500).shipping,0)
  shop.route(0)
  assert.equal(shop.buy(4500).shipping,500);assert.equal(shop.stats().orders,102);shop.close()
})
test('orphaned breakpoint expires',async()=>{
  const events=[]
  const p=probe(e=>events.push(e),50)
  try {
    p.arm()
    for(let i=0;i<100&&!p.inspect().completed;i++)await wait(50)
    assert.ok(events.some(e=>e.includes("Lease expiry")))
    assert.equal(p.inspect().lastCharge,5500)
    assert.throws(()=>p.resume())
  }finally{await p.close()}
})
test('live CLI, dashboard and MCP share one process',{timeout:20000},async t=>{
  process.env.DEMO_DIR=mkdtempSync(tmpdir()+'/stage-')
  process.env.PORT=String(19421+2*['rs','js','forge','llvm','net','mini','cranelift','java','wasmtime'].indexOf(process.env.ATTO_BACKEND||'rs'))
  const {call}=await import('./live.mjs')
  const server=spawn(process.execPath,['live.mjs'],{stdio:['ignore','pipe','inherit']})
  t.after(()=>{server.kill();rmSync(process.env.DEMO_DIR,{recursive:true,force:true})})
  await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('Startup failed')})])
  const url='http://127.0.0.1:'+process.env.PORT+'/'
  const html=await (await fetch(url)).text()
  new Function(html.split('<script>')[1].split('</script>')[0])
  assert.equal((await fetch(url+'promote',{method:'POST',headers:{origin:'https://example.org'}})).status,403)
  const response=await fetch(url+'canary',{method:'POST',headers:{'X-Stage':'1'}})
  assert.equal((await response.json()).share,10)
  assert.equal((await call('promote')).share,100)
  const rpc=(name,control=true)=>{
    const messages=[['initialize',{protocolVersion:'2025-06-18'}],['tools/list',{}],['tools/call',{name,arguments:{}}]]
    const input=messages.map(([method,params],id)=>JSON.stringify({jsonrpc:'2.0',id,method,params})).join('\n')+'\n'
    const out=execFileSync(process.execPath,['demos/02-agent-debug/mcp.mjs',...(control?['--control']:[])],{input,timeout:3000})
    const [init,list,result]=out.toString().trim().split('\n').map(x=>JSON.parse(x))
    assert.equal(init.result.protocolVersion,'2025-06-18')
    assert.equal(list.result.tools.length,control?3:1)
    return result.error??JSON.parse(result.result.content[0].text)
  }
  assert.equal(rpc('arm',false).code,-32602)
  rpc('arm')
  for(let i=0;i<60&&!(await call('status')).debug.frame;i++)await wait(50)
  const a=rpc('inspect',false)
  assert.equal(a.debug.frame.fee,500)
  if(a.mode.endsWith('rs'))assert.equal(a.debug.frame.scope,'inside Wasm guest')
  if(a.debug.frame.guestPid)process.kill(a.debug.frame.guestPid,0)
  await wait(250)
  const b=rpc('resume')
  assert.equal(b.pid,a.pid)
  assert.ok(b.received>a.received)
  assert.equal(b.debug.frame,null)
  const end=await call('rollback')
  assert.equal(end.failures,0)
  assert.equal(end.share,0)
})
test('receipts and rollout survive restart, stale epoch cannot write',async t=>{
  const dir=mkdtempSync(tmpdir()+'/ledger-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const file=dir+'/shop.db'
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
test('standalone stateless pricing',()=>{
  const input=JSON.stringify({provider:'local',requestId:'stage-1',command:{schemaVersion:'atto.worker-command.v1',operation:'shipping',payload:{version:'v2',cents:4500}}})
  assert.equal(JSON.parse(execFileSync(process.execPath,['lambda/pricing.mjs'],{input})).result.shipping,0)
})
