import {createInterface} from 'node:readline'
import {call} from '../../live.mjs'
const actions = {inspect:'Read the synthetic checkout snapshot in cents'}
if(process.argv.includes('--control')){
  actions.arm='Pause the next synthetic order at checkout.shipping for up to 30 seconds'
  actions.resume='Continue the suspended synthetic order'
}
async function handle({method,params}){
  if(method==='initialize')return {
    protocolVersion:['2024-11-05','2025-03-26','2025-06-18','2025-11-25'].includes(params?.protocolVersion)?params.protocolVersion:'2025-06-18',
    capabilities:{tools:{}},serverInfo:{name:'atto-compiled-checkout',version:'0.1.0'}
  }
  if(method==='ping')return {}
  if(method==='tools/list')return {tools:Object.entries(actions).map(([name,description])=>({
    name,description,inputSchema:{type:'object',properties:{},additionalProperties:false}
  }))}
  if(method!=='tools/call')throw {code:-32601,message:'Unknown method'}
  const name=params?.name
  if(typeof name!=='string'||!Object.hasOwn(actions,name)||Object.keys(params.arguments??{}).length)
    throw {code:-32602,message:'Tool or arguments unavailable'}
  try{
    const {pid,mode,debug,received}=await call(name==='inspect'?'status':name)
    return {content:[{type:'text',text:JSON.stringify({pid,mode,debug,received})}]}
  }catch(e){return {isError:true,content:[{type:'text',text:e.message}]}}
}
for await(const line of createInterface({input:process.stdin})){
  let id=null
  try{
    const request=JSON.parse(line)
    if(request?.jsonrpc!=='2.0'||typeof request.method!=='string')throw {code:-32600,message:'Invalid request'}
    if(request.id===undefined)continue
    id=request.id
    console.log(JSON.stringify({jsonrpc:'2.0',id,result:await handle(request)}))
  }catch(e){
    console.log(JSON.stringify({jsonrpc:'2.0',id,error:{code:e.code??-32700,message:e.message}}))
  }
}
