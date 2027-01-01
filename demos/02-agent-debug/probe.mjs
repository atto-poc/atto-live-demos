import {Worker} from 'node:worker_threads'
export function probe(log,lease=30000){
  const gate=new Int32Array(new SharedArrayBuffer(4))
  const worker=new Worker(new URL('./worker.mjs',import.meta.url),{workerData:{gate,lease}})
  let frame=null,completed=0,lastCharge=null
  worker.on('message',m=>{
    if(m.frame){frame=m.frame;log('Stopped • '+frame.scope)}
    else if(m.reason){frame=null;log(m.reason+' resumed checkout')}
    else {completed=m.completed;lastCharge=m.lastCharge}
  })
  function arm(){
    if(Atomics.compareExchange(gate,0,0,1)!==0)throw Error('Probe already active')
    log('Armed checkout.shipping')
  }
  function resume(){
    if(!frame||Atomics.compareExchange(gate,0,2,3)!==2)throw Error('No suspended order')
    frame=null
    Atomics.notify(gate,0)
  }
  return {arm,resume,inspect:()=>({armed:Atomics.load(gate,0)===1,frame,completed,lastCharge}),close:()=>worker.terminate()}
}
