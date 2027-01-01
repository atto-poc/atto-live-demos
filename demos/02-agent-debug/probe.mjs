import {Worker} from 'node:worker_threads'
export function probe(log,lease=30000,sites=[]){
  const gate=new Int32Array(new SharedArrayBuffer(4))
  const worker=new Worker(new URL('./worker.mjs',import.meta.url),{workerData:{gate,lease}})
  let owner=null
  let frame=null,completed=0,lastCharge=null,error=null
  const history=[];let seq=0
  worker.on('message',m=>{
    if(m.frame){if(Atomics.load(gate,0)!==2)return;frame=m.frame;
      const {subtotal,fee,threshold}=frame
      history.push({seq:++seq,unix_ms:Date.now(),patch:'one-shot',site:sites.find(s=>s.line===frame.line)?.ordinal??0,kind:'statement',symbol:'checkout.shipping',fields:{subtotal,fee,threshold},ctx:{scope:frame.scope}})
      if(history.length>32)history.shift()
      log('Stopped • '+frame.scope)}
    else if(m.reason){owner=null;frame=null;log(m.reason+' resumed checkout')}
    else {completed=m.completed;lastCharge=m.lastCharge}
  })
  // Losing the debugger must not stop the checkout.
  worker.on('error',e=>{
    owner=null
    error=e.message
    frame=null
    Atomics.store(gate,0,0)
    log('Debugger stopped • '+error)
  })
  function arm(line,build,session=null){
    if(error)throw Error('Debugger stopped: '+error+' Restart the stage')
    if(line!==undefined&&!sites.some(s=>s.line===line&&s.build===build))throw Error('No matching probe for that line and build. Inspect available sites.')
    if(owner!==null||frame||Atomics.compareExchange(gate,0,0,line===undefined?1:-line)!==0)throw Error('Probe already active')
    owner=session
    log('Armed checkout.shipping · '+(line??'return'))
  }
  function check(session){
    if(owner!==session)throw Error('Breakpoint belongs to a different controller')
  }
  function clear(session=null){
    check(session)
    const target=Atomics.load(gate,0)
    if((target!==1&&target>=0)||Atomics.compareExchange(gate,0,target,0)!==target)throw Error('No pending breakpoint. Resume a stopped order.')
    owner=null
    log('Cleared breakpoint')
  }
  function resume(session=null){
    check(session)
    if(!frame||Atomics.compareExchange(gate,0,2,3)!==2)throw Error('No suspended order')
    frame=null
    Atomics.notify(gate,0)
  }
  function release(session){
    if(!session||owner!==session)return
    // A hit can win the race with cancellation before the frame reaches us.
    const target=Atomics.load(gate,0)
    if((target===1||target<0)&&Atomics.compareExchange(gate,0,target,0)===target){
      owner=null
    }else if(Atomics.compareExchange(gate,0,2,3)===2){
      frame=null
      Atomics.notify(gate,0)
    }
  }
  function snapshot(session){
    if(owner!==null)check(session)
    const state=Atomics.load(gate,0)
    return {armed:owner===session&&(state===1||state<0),frame:owner===session&&state===2?frame:null,completed}
  }
  return {arm,clear,resume,release,snapshot,events:()=>history,dropped:()=>seq-history.length,inspect:()=>({sites,armed:Atomics.load(gate,0)===1||Atomics.load(gate,0)<0,frame,completed,lastCharge,error}),close:()=>worker.terminate()}
}
