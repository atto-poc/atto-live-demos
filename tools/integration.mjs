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
    start(process.execPath,['live.mjs'])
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
  }
}finally{
  for(const p of children)p.kill()
  rmSync(dir,{recursive:true,force:true})
}
