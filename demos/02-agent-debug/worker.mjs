import {fileURLToPath} from 'node:url'
import {parentPort,workerData} from 'node:worker_threads'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {setTimeout as wait} from 'node:timers/promises'
import {load,backend,identity} from '../../lambda/pricing.mjs'
const {gate,lease}=workerData
const guest=await load('debug',stop)
function stop(frame){
  const target=Atomics.load(gate,0)
  frame.line??=identity.line
  if(target!==-frame.line && !(target===1&&frame.line===identity.line))return
  if(Atomics.compareExchange(gate,0,target,2)!==target)return
  parentPort.postMessage({frame:{...frame,build:guest.id}})
  const result=Atomics.wait(gate,0,2,lease)
  Atomics.store(gate,0,0)
  parentPort.postMessage({reason:result==='timed-out'?'Lease expiry':'Operator'})
}
// The dedicated executable reports a computed fee and waits at its
// precompiled return site. Stdin is only a release signal.
async function nativeOrder(){
  const file=new URL('../../.build/'+backend+'/debug',import.meta.url)
  guest.verifyNative()
  const child=spawn(fileURLToPath(file),[],{env:{...process.env,ATTO_DEMO_PROBE:'1'},timeout:lease+5000})
  const end=once(child,'close')
  let stdout='',fee
  child.stdout.on('data',data=>stdout+=data)
  child.stdin.on('error',()=>child.kill())
  const lines=createInterface({input:child.stderr})
  for await(const line of lines){
    if(!/^CHECKOUT [05]$/.test(line))continue
    fee=Number(line.at(-1))*100
    stop({subtotal:5000,fee,site:identity.file,guestPid:child.pid,scope:'compiled process · return probe'})
    child.stdin.end('\n')
  }
  const [status,signal]=await end
  const prints=['forge','java'].includes(backend)
  if(signal||fee===undefined||status!==(prints?0:fee/100)||(prints&&stdout.trim()!==String(fee/100)))
    throw Error('Debug return probe failed for '+backend)
  return fee
}
for(let completed=1;;completed++){
  await wait(250)
  const fee=['rs','js','wasmtime'].includes(backend)?guest.price(5000):await nativeOrder()
  parentPort.postMessage({completed,lastCharge:5000+fee})
}
