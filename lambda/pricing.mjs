import {existsSync,readFileSync as read} from 'node:fs'
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
const root=new URL('../',import.meta.url)
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
export const backend=process.env.ATTO_BACKEND||'rs'
if(!['rs','js','forge','llvm','mini','cranelift','net','java','wasmtime'].includes(backend))throw Error('Unknown backend')
const folder=['rs','js'].includes(backend)?'compiled':'.build/'+backend
const manifestFile=new URL(folder+'/'+backend+'.json',root)
if(!existsSync(manifestFile))throw Error('No '+backend+' build. Run bash tools/ci.sh '+backend)
const manifest=JSON.parse(read(manifestFile))
export async function load(key,stop){
  if(!['v1','v2','debug'].includes(key))throw Error('Unknown fixture')
  const entry=manifest.entries[key]
  const suffix=backend==='rs'?'.wasm.b64':backend==='js'?'.mjs':''
  if(entry.output!==folder+'/'+key+suffix)throw Error('Wrong guest path')
  const file=new URL(entry.output,root)
  const bytes=read(file)
  function verifyNative(){
    if(hash(read(file))!==entry.artifact)throw Error('Guest changed after admission')
    if(backend==='net'&&hash(read(fileURLToPath(file)+'.net/Program.dll'))!==entry.assembly)throw Error('Assembly mismatch')
  }
  if(backend==='net')verifyNative()
  if(manifest.backend!==backend||hash(bytes)!==entry.artifact||hash(read(new URL(entry.path,root)))!==entry.source)
    throw Error('Stale '+key+' build. Recompile before running.')
  let invoke
  if(backend==='rs'){
    const mod=new WebAssembly.Module(Buffer.from(bytes.toString(),'base64'))
    invoke=()=>{
      const values=[]
      const guest=new WebAssembly.Instance(mod,{atto:{
        print_i64(n){
          values.push(Number(n))
          if(values.length===2)stop?.({subtotal:values[0],threshold:values[1],line:4,site:entry.path+':4',scope:'inside Wasm guest'})
          if(values.length===3)stop?.({subtotal:values[0],threshold:values[1],fee:values[2]*100,line:8,site:entry.path+':8',scope:'inside Wasm guest'})
        },print_newline(){}
      }})
      const result=guest.exports.main()
      if(guest.exports.panic_code.value!=0) throw Error('Guest panic')
      return Number(result)
    }
  }else if(backend==='js'){
    const guest=await import('data:text/javascript;base64,'+bytes.toString('base64'))
    invoke=cents=>Number(guest.main(BigInt(cents),(amount,dollars)=>stop?.({subtotal:Number(amount),...(dollars===undefined?{line:2}:{fee:Number(dollars)*100,line:5}),scope:'inside emitted JS',site:entry.path+(dollars===undefined?':2':':5')})))
  }else{
    invoke=()=>{
      verifyNative()
      const runner=backend==='wasmtime'?fileURLToPath(new URL('.build/atto-source.wasmtime/aot-host/run/target/debug/oreslang-aot-run',root)):fileURLToPath(file)
      const args=backend==='wasmtime'?[fileURLToPath(file),entry.artifact]:[]
      const p=spawnSync(runner,args,{timeout:1500,maxBuffer:4096,encoding:'utf8'})
      if(p.error||p.signal)throw p.error||Error('Guest terminated')
      if(['forge','java','wasmtime'].includes(backend)){
        if(p.status!==0||!/^([05])$/.test(p.stdout.trim()))throw Error('Invalid output')
        return Number(p.stdout)
      }
      if(![0,5].includes(p.status))throw Error('Unexpected guest exit '+p.status)
      return p.status
    }
  }
  return {verifyNative,id:entry.assembly??entry.artifact,price(cents){
    if(cents!==(key==='debug'?5000:4500))throw Error('Outside compiled fixture')
    const fee=invoke(cents)*100
    if(![0,500].includes(fee))throw Error('Invalid shipping quote')
    if(backend==='wasmtime'&&stop)stop({subtotal:cents,fee,site:entry.path,scope:'host after guest return'})
    return fee
  }}
}
// One bounded, stateless request. Used both in process and over stdin.
export function quote(guest,cents){return {shipping:guest.price(cents),build:guest.id}}
async function answer(){
  const chunks=[]
  let size=0
  for await(const chunk of process.stdin){
    size+=chunk.length
    if(size>2048)throw Error('Request too large')
    chunks.push(chunk)
  }
  const input=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(Buffer.concat(chunks)))
  const {provider,requestId,command}=input??{}
  const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.split(',').length&&keys.split(',').every(k=>Object.hasOwn(x,k))
  if(!exact(input,'command,provider,requestId')||!exact(command,'operation,payload,schemaVersion')||
     !exact(command.payload,'cents,version'))throw Error('Invalid shipping request')
  if(typeof requestId!=='string'||!/^[a-z0-9-]{1,64}$/i.test(requestId)||provider!=='local'||command?.schemaVersion!=='atto.worker-command.v1'||
    command.operation!=='shipping'||!['v1','v2'].includes(command.payload?.version)) throw Error('Invalid shipping request')
  return {provider,requestId,ok:true,operation:'shipping',result:quote(await load(command.payload.version),command.payload.cents)}
}
if(import.meta.main){
  const reply=await answer().catch(e=>({ok:false,error:e instanceof SyntaxError?'Invalid JSON':e.message}))
  if(!reply.ok)process.exitCode=1
  console.log(JSON.stringify(reply))

}
export const identity={
  compiler:backend+'@'+manifest.origin,
  profile:backend==='rs'?'wasm':backend==='js'?'js':'native',
  artifact:manifest.entries.debug.assembly??manifest.entries.debug.artifact,
  file:manifest.entries.debug.path,
  line:backend==='rs'?8:backend==='js'?5:1
}
export const sites=(backend==='rs'?[4,8]:backend==='js'?[2,5]:[1]).map((line,ordinal)=>({
  line,ordinal,file:identity.file,build:identity.artifact,
  label:backend==='rs'||backend==='js'?read(new URL(identity.file,root),'utf8').split('\n')[line-1].trim():'main · result boundary'
}))
