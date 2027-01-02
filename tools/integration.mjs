import {createInterface} from 'node:readline'
import {spawn,execFileSync} from 'node:child_process'
import {mkdtempSync,rmSync} from 'node:fs'
import {randomBytes} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
const dir=mkdtempSync('/tmp/atto-live-')
const env={...process.env,DEMO_DIR:dir,ADP_PORT:'17420',ATTO_WEB_TOKEN:randomBytes(32).toString('hex'),ATTO_INDEX_SESSIONS_DB:dir+'/sessions.sqlite'}
const children=[]
function start(program,args){
  const p=spawn(program,args,{env,stdio:['pipe','ignore','inherit']})
  children.push(p)
  return p
}
async function until(check){
  for(let n=0;n<75;n++){
    if(await check().catch(()=>false))return
    await wait(100)
  }
  throw Error('Expected state was never observed')
}
const init={id:1,method:'initialize',params:{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'StageAgent',version:'1'}}}
const ready={method:'notifications/initialized'}
const protocol=(...messages)=>messages.map(m=>JSON.stringify({jsonrpc:'2.0',...m})).join('\n')+'\n'
try{
  const bin='.build/tool/target/debug/'
  if(process.env.TOOL==='atto-index.rs'){
    const index=bin+'atto-index',db=dir+'/static.sqlite'
    execFileSync(index,['ingest','.build/tool/tests/fixtures/pay.jsonl','--db',db],{env})
    start(index,['serve','--db',db,'--port','17402'])
    const client=start(index,['serve','--mcp','--db',db])
    // Keep the stdio stream open until we have read the lease.
    client.stdin.write(protocol(init,ready))
    async function sessions(){
      const response=await fetch('http://127.0.0.1:17402/api/query',{method:'POST',headers:{Authorization:'Bearer '+env.ATTO_WEB_TOKEN,'Content-Type':'application/json',Origin:'http://127.0.0.1:17402'},body:JSON.stringify(':sessions')})
      return (await response.json()).data.sessions
    }
    await until(async()=>(await sessions()).some(c=>c.client==='StageAgent'&&c.pid===client.pid))
    client.stdin.end()
    await until(async()=>(await sessions()).length===0)
    console.log('Web console observed MCP connect and disconnect')
  }else{
    const dbg=bin+'atto-debug',address='tcp:127.0.0.1:17420'
    const token=randomBytes(32).toString('hex')
    env.ATTO_ADP_CONTROL_TOKEN=token
    start(process.execPath,['live.mjs'])
    delete env.ATTO_ADP_CONTROL_TOKEN
    await until(async()=>(await fetch('http://127.0.0.1:7421')).ok)
    const file='demos/02-agent-debug/debug.probe.atto'
    const result=execFileSync(dbg,['attach',address,'-c','resolve '+file+' 4'],{encoding:'utf8',env})
    assert.match(result,/"status":"exact"/)
    const lookup=line=>({id:line,method:'tools/call',params:{name:'debug_resolve_breakpoint',arguments:{file,line}}})
    const lines=execFileSync(dbg,['mcp',address],{input:protocol(init,ready,lookup(4),lookup(6)),encoding:'utf8',env}).trim().split('\n').map(s=>JSON.parse(s))
    for(const [line,status] of [[4,'exact'],[6,'unavailable']]){
      const reply=lines.find(x=>x.id===line).result.structuredContent
      assert.equal(reply.armed,false)
      assert.equal(reply.instances[0].status,status)
    }
    console.log('CLI and MCP resolved the loaded guest and refused an unmapped line')
    const auth={...env,ATTO_DEBUG_TOKEN:token}
    const cli=(env,...commands)=>execFileSync(dbg,['attach',address,...commands.flatMap(c=>['-c',c])],{encoding:'utf8',env,timeout:10000})
    if(process.env.INTERFACE==='typed'){
      const site=file+':4'
      assert.match(cli(auth,'break '+site,'sleep 1','stops','resume'),/threshold = 5000/)
      await wait(300)
      const client=spawn(dbg,['mcp',address,'--allow-mutation'],{env:auth,stdio:['pipe','pipe','inherit']})
      children.push(client)
      const input=createInterface({input:client.stdout})[Symbol.asyncIterator]()
      client.stdin.write(protocol(init,ready))
      assert.equal(JSON.parse((await input.next()).value).id,1)
      let n=1
      async function tool(name,args={}){
        client.stdin.write(protocol({id:++n,method:'tools/call',params:{name,arguments:args}}))
        const reply=JSON.parse((await input.next()).value)
        assert.equal(reply.id,n)
        assert.equal(reply.result?.isError,false,JSON.stringify(reply))
        return reply.result.structuredContent
      }
      await tool('debug_break',{sites:[site]})
      let hit
      for(let attempt=0;attempt<50&&!hit;attempt++){
        await wait(100)
        hit=(await tool('debug_stops',{wait_ms:0})).instances[0].reply.stops[0]
      }
      assert.equal(hit.line,4)
      assert.equal(hit.fields.threshold,5000)
      await tool('debug_resume',{stop_id:hit.id})
      assert.equal((await tool('debug_stops')).instances[0].reply.stops.length,0)
      client.stdin.end()
      console.log('Typed ADP CLI and MCP stopped and resumed the live guest')
    }else{
      assert.match(cli(env,'break '+file+' 4'),/did not grant/)
      assert.match(cli(auth,'break '+file+' 4','sleep 1','stopped','resume'),/"threshold":5000/)
      await wait(300)
      const agent=spawn(dbg,['mcp',address,'--allow-mutation'],{env:auth,stdio:['pipe','pipe','inherit']})
      children.push(agent)
      const output=createInterface({input:agent.stdout})[Symbol.asyncIterator]()
      const read=async()=>JSON.parse((await output.next()).value)
      agent.stdin.write(protocol(init,ready))
      assert.equal((await read()).id,1)
      let id=1
      async function call(name,args={},failure=false){
        agent.stdin.write(protocol({id:++id,method:'tools/call',params:{name,arguments:args}}))
        const reply=await read()
        assert.equal(reply.id,id)
        assert.equal(reply.result.isError,failure,JSON.stringify(reply))
        return reply.result.structuredContent
      }
      await call('debug_set_breakpoint',{file,line:6},true)
      await call('debug_set_breakpoint',{file,line:8})
      let stop
      await until(async()=>(stop=await call('debug_stopped')).frame?.line===8)
      assert.equal(stop.frame.fee,500)
      assert.match(cli(auth,'resume'),/different controller/)
      await call('debug_continue')
      await until(async()=>(await call('debug_stopped')).completed>stop.completed)
      await call('debug_set_breakpoint',{file,line:4})
      await until(async()=>(await call('debug_stopped')).frame?.line===4)
      agent.stdin.end()
      await until(async()=>/"threshold":5000/.test(cli(auth,'break '+file+' 4','sleep 0.6','stopped','resume')))
      console.log('Rust CLI and MCP stopped the Wasm guest, rejected a competing controller, resumed and released on disconnect')
      for(const readOnly of [true,false]){
        const web=spawn(dbg,['web',address,'--port','0',...(readOnly?['--read-only']:[])],{env:auth,stdio:['ignore','pipe','inherit']})
        children.push(web)
        const banner=await createInterface({input:web.stdout})[Symbol.asyncIterator]().next()
        const url=new URL(banner.value.split('console: ')[1])
        const command=async command=>(await fetch(url.origin+'/api/cmd',{
          method:'POST',headers:{'X-Atto-Debug-Token':url.hash.slice(7),'Content-Type':'application/json'},
          body:JSON.stringify({command})
        })).json()
        const result=await command('break '+file+' 4')
        if(readOnly)assert.match(result.error,/read-only/)
        else{
          assert.ok(result.text)
          await until(async()=>JSON.parse((await command('stopped')).text).frame?.line===4)
          assert.equal(JSON.parse((await command('resume')).text).frame,null)
        }
        web.kill()
      }
      console.log('Web console rejected read-only mutation and resumed an enrolled stop')
    }
  }
}finally{
  for(const p of children)p.kill()
  rmSync(dir,{recursive:true,force:true})
}
