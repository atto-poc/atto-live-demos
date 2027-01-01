import {Worker} from 'node:worker_threads'
export function probe(log,lease=30000){
  const gate=new Int32Array(new SharedArrayBuffer(4))
  const worker=new Worker(new URL('./worker.mjs',import.meta.url),{workerData:{gate,lease}})
  let frame=null,completed=0,lastCharge=null,error=null
  const history=[];let seq=0
  worker.on('message',m=>{
    if(m.frame){frame=m.frame;
      const {subtotal,fee,threshold}=frame
      history.push({seq:++seq,unix_ms:Date.now(),patch:'one-shot',site:0,kind:'statement',symbol:'checkout.shipping',fields:{subtotal,fee,threshold},ctx:{scope:frame.scope}})
      if(history.length>32)history.shift()
      log('Stopped • '+frame.scope)}
    else if(m.reason){frame=null;log(m.reason+' resumed checkout')}
    else {completed=m.completed;lastCharge=m.lastCharge}
  })
  // Losing the debugger must not stop the checkout.
  worker.on('error',e=>{
    error=e.message
    frame=null
    Atomics.store(gate,0,0)
    log('Debugger stopped • '+error)
  })
  function arm(){
    if(error)throw Error('Debugger stopped: '+error+' Restart the stage')
    if(Atomics.compareExchange(gate,0,0,1)!==0)throw Error('Probe already active')
    log('Armed checkout.shipping')
  }
  function resume(){
    if(!frame||Atomics.compareExchange(gate,0,2,3)!==2)throw Error('No suspended order')
    frame=null
    Atomics.notify(gate,0)
  }
  return {arm,resume,events:()=>history,dropped:()=>seq-history.length,inspect:()=>({armed:Atomics.load(gate,0)===1,frame,completed,lastCharge,error}),close:()=>worker.terminate()}
}
