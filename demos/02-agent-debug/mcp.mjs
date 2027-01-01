import {createInterface} from 'node:readline'
import {call} from '../../live.mjs'
const actions = {inspect:'Read the synthetic checkout snapshot in cents'}
if(process.argv.includes('--control')){
  actions.arm='Pause the next synthetic order at checkout.shipping for up to 30 seconds'
  actions.resume='Continue the suspended synthetic order'
}
const isObject=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)
const fail=(code,message)=>Object.assign(Error(message),{code})
async function handle({method,params}){
  if(method==='initialize')return {
    protocolVersion:['2024-11-05','2025-03-26','2025-06-18','2025-11-25'].includes(params?.protocolVersion)?params.protocolVersion:'2025-06-18',
    capabilities:{tools:{}},serverInfo:{name:'atto-compiled-checkout',version:'0.1.0'}
  }
  if(method==='ping')return {}
  if(method==='tools/list')return {tools:Object.entries(actions).map(([name,description])=>({
    name,description,inputSchema:{type:'object',properties:{},additionalProperties:false},
    annotations:{readOnlyHint:name==='inspect',destructiveHint:false,openWorldHint:false}
  }))}
  if(method!=='tools/call')throw fail(-32601,'Unknown method')
  const name=params?.name, args=params?.arguments??{}
  if(typeof name!=='string'||!Object.hasOwn(actions,name)||!isObject(args)||Object.keys(args).length)
    throw fail(-32602,'Tool or arguments unavailable')
  try{
    const {pid,mode,debug,received}=await call(name==='inspect'?'status':name)
    return {content:[{type:'text',text:JSON.stringify({pid,mode,debug,received})}]}
  }catch(e){return {isError:true,content:[{type:'text',text:e.message}]}}
}
const send=message=>console.log(JSON.stringify({jsonrpc:'2.0',...message}))
for await(const line of createInterface({input:process.stdin})){
  if(!line.trim())continue
  let id=null
  try{
    let request
    try{request=JSON.parse(line)}catch{throw fail(-32700,'Invalid JSON')}
    const validId=['string','number'].includes(typeof request?.id)
    if(validId)id=request.id
    if(!isObject(request)||request.jsonrpc!=='2.0'||typeof request.method!=='string'||(request.id!==undefined&&!validId))throw fail(-32600,'Invalid request')
    if(request.id===undefined)continue
    send({id,result:await handle(request)})
  }catch(e){
    // Node errors carry string codes, which JSON-RPC does not allow.
    send({id,error:{code:Number.isInteger(e.code)?e.code:-32603,message:e.message}})
  }
}
