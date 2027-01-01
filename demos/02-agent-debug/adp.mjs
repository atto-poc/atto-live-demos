// Read-only by default. ADP v1 subset for the upstream atto-debug client.
import {createServer} from 'node:net'
import {createHash,randomUUID,timingSafeEqual} from 'node:crypto'
import {identity,sites} from '../../lambda/pricing.mjs'
export function adpServer(debug,control){
  if(control!==undefined&&!/^[a-f0-9]{64}$/.test(control))throw Error('Expected 32 random bytes encoded as lowercase hex for ADP control')
  const {file,line,compiler,profile,artifact}=identity
  const catalog=sites.map(({line,ordinal})=>({ordinal,semantic_id:'checkout.shipping.'+artifact+'.'+line,kind:'statement',
    symbol:'checkout.shipping',file,line,fields:['subtotal',...(ordinal===sites.length-1?['fee']:[]),...(profile==='wasm'?['threshold']:[])].map(name=>({name,ty:'int'}))}))
  const build={compiler,profile,static_manifest_sha256:createHash('sha256').update(JSON.stringify(catalog)).digest('hex'),
    instance:'local-checkout',boot_id:randomUUID(),pid:process.pid}
  const server=createServer(socket=>{
    let pending=Buffer.alloc(0),session,expires
    let timer,controller
    function release(){
      clearTimeout(timer)
      debug.release(controller)
      controller=null
    }
    socket.on('close',release)
    socket.on('error',()=>socket.destroy())
    socket.setTimeout(120000,()=>socket.destroy())
    // PR 38 uses typed ADP patches. Both interfaces share one lease and gate.
    let patch,deadline
    function arm(source,row,id,ttl=60000){
      const matches=sites.filter(s=>s.file===source&&s.line===row)
      if(matches.length!==1)throw Error('Expected one exact breakpoint site')
      debug.arm(row,matches[0].build,controller)
      clearTimeout(timer)
      const owner=controller
      patch=id
      deadline=Math.min(Date.now()+60000,Date.now()+ttl,expires)
      timer=setTimeout(()=>debug.release(owner),Math.max(0,deadline-Date.now()))
      return matches[0].ordinal
    }
    function typed(method,p){
      if(!controller)throw Error('Control not enabled for this session')
      if(method==='apply'){
        const spec=p.patch,selector=spec?.sites?.[0]
        if(spec?.action?.type!=='break'||spec.action.hold_ms!==30000||spec.sites?.length!==1||
          selector?.by!=='line'||spec.when!=null||spec.cohort?.type!=='all'||spec.sample_every!==1||
          spec.on_detach!=='revert'||!Number.isSafeInteger(spec.ttl_secs)||spec.ttl_secs<1||
          typeof spec.id!=='string'||!/^[a-zA-Z0-9_.-]{1,128}$/.test(spec.id))
          throw Error('Only unconditional one-shot FILE:LINE stops with a 30s hold are supported')
        const ordinal=arm(selector.value.file,selector.value.line,spec.id,spec.ttl_secs*1000)
        return {type:'applied',patch_id:patch,sites:[ordinal],tier:'no_predicate',replaced:false}
      }
      const {frame,armed}=debug.snapshot(controller)
      if(method==='remove'){
        if((!armed&&!frame)||(p.patch_id!=null&&p.patch_id!==patch))return {type:'removed',removed:[]}
        debug.release(controller)
        return {type:'removed',removed:[patch]}
      }
      const hit=frame&&debug.events().at(-1)
      if(method==='resume'){
        if(!hit||(p.stop_id!=null&&p.stop_id!==hit.seq))throw Error('No matching suspended order')
        debug.resume(controller)
        return {type:'resumed',resumed:[hit.seq]}
      }
      if(p.wait_ms)throw Error('Use debug_stops polling with wait_ms=0 on checkout')
      if(!hit||hit.seq<=(p.after_id??0))return {type:'stops',stops:[]}
      const {seq:id,site,symbol,fields,ctx,unix_ms}=hit
      const location={symbol,file,line:frame.line}
      return {type:'stops',stops:[{id,patch,site,...location,thread:'checkout-worker',fields,ctx,
        stack:[location],unix_ms,resumes_in_ms:Math.max(0,Math.min(deadline,unix_ms+30000)-Date.now())}]}
    }
    function respond(method,p={}){
      if(!session){
        if(method!=='hello'||p.version!==1)return {type:'error',message:'Expected ADP v1 hello'}
        const grant=control&&!p.observer&&typeof p.token==='string'&&/^[a-f0-9]{64}$/.test(p.token)&&timingSafeEqual(Buffer.from(control),Buffer.from(p.token))
        controller=grant?Symbol():null
        session=(grant?'bp1-':'')+randomUUID()
        expires=Date.now()+120000
        return {type:'hello',version:1,build,session,session_expires_ms:expires}
      }
      if(Date.now()>=expires)return {type:'error',message:'Session expired'}
      switch(method){
        // A ping renews the session, as in the upstream agent.
        case 'ping':expires=Date.now()+120000;return {type:'pong',session_expires_ms:expires}
        case 'info':return {type:'info',build,breakpoints_allowed:!!controller,held_threads:debug.inspect().frame?1:0,jit:{enabled:false,threshold:0,compiled_patches:0},sites:catalog.length,armed_sites:debug.inspect().armed?1:0,patches:0,events_dropped:debug.dropped()}
        case 'sites':if(!p.filter)return {type:'sites',sites:catalog,total:catalog.length};break
        case 'patches':return {type:'patches',patches:[]}
        case 'poll':{
          const events=debug.events().filter(e=>e.seq>(p.after_seq??0)).slice(0,p.max??32)
          return {type:'events',events,next_seq:events.at(-1)?.seq??p.after_seq??0,dropped:debug.dropped()}
        }
        case 'apply':case 'stops':case 'resume':case 'remove':
          try{return typed(method,p)}catch(e){return {type:'error',message:e.message}}
        case 'breakpoint':{
          if(!controller)return {type:'error',message:'Control not enabled for this session'}
          if(p.boot!==build.boot_id||p.manifest!==build.static_manifest_sha256)return {type:'error',message:'Stale build or boot'}
          try{
            if(p.op==='arm'){
              arm(p.file,p.line,randomUUID())
            }else if(p.op==='clear')debug.clear(controller)
            else if(p.op==='resume')debug.resume(controller)
            else if(p.op!=='inspect')throw Error('Unknown breakpoint operation')
            return {type:'breakpoint',state:debug.snapshot(controller)}
          }catch(e){return {type:'error',message:e.message}}
        }
        case 'detach':release();session=null;return {type:'detached',reverted:[]}
      }
      return {type:'error',message:'Unsupported by read-only checkout ADP'}
    }
    socket.on('data',chunk=>{
      pending=Buffer.concat([pending,chunk])
      try{
        while(pending.length>=4){
          const size=pending.readUInt32BE()
          if(size>16384)throw Error()
          if(pending.length<4+size)return
          const req=JSON.parse(pending.subarray(4,4+size))
          pending=pending.subarray(4+size)
          if(!Number.isSafeInteger(req.id))throw Error()
          const data=Buffer.from(JSON.stringify({id:req.id,...respond(req.method,req.params)}))
          const header=Buffer.alloc(4);header.writeUInt32BE(data.length)
          if(!socket.write(Buffer.concat([header,data])))throw Error()
        }
      }catch{socket.destroy()}
    })
  })
  server.maxConnections=8
  return server
}
