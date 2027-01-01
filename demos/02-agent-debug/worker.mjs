import {parentPort,workerData} from 'node:worker_threads'
import {load} from '../../lambda/pricing.mjs'
const {gate,lease}=workerData
const guest=await load('debug',frame=>{
  if(Atomics.compareExchange(gate,0,1,2)!==1)return
  parentPort.postMessage({frame:{...frame,build:guest.id}})
  const result=Atomics.wait(gate,0,2,lease)
  Atomics.store(gate,0,0)
  parentPort.postMessage({reason:result==='timed-out'?'Lease expiry':'Operator'})
})
let completed=0
setInterval(()=>{
  const fee=guest.price(5000)
  parentPort.postMessage({completed:++completed,lastCharge:5000+fee})
},250)
