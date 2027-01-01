// Read-only ADP v1 subset for the upstream atto-debug client.
import {createServer} from 'node:net'
import {createHash,randomUUID} from 'node:crypto'
import {identity,sites} from '../../lambda/pricing.mjs'
export function adpServer(debug){
  const {file,line,compiler,profile,artifact}=identity
  const catalog=sites.map(({line,ordinal})=>({ordinal,semantic_id:'checkout.shipping.'+artifact+'.'+line,kind:'statement',
    symbol:'checkout.shipping',file,line,fields:['subtotal',...(ordinal===sites.length-1?['fee']:[]),...(profile==='wasm'?['threshold']:[])].map(name=>({name,ty:'int'}))}))
  const build={compiler,profile,static_manifest_sha256:createHash('sha256').update(JSON.stringify(catalog)).digest('hex'),
    instance:'local-checkout',boot_id:randomUUID(),pid:process.pid}
  const server=createServer(socket=>{
    let pending=Buffer.alloc(0),session,expires
    socket.on('error',()=>socket.destroy())
    socket.setTimeout(120000,()=>socket.destroy())
    function respond(method,p={}){
      if(!session){
        if(method!=='hello'||p.version!==1)return {type:'error',message:'Expected ADP v1 hello'}
        session=randomUUID()
        expires=Date.now()+120000
        return {type:'hello',version:1,build,session,session_expires_ms:expires}
      }
      if(Date.now()>=expires)return {type:'error',message:'Session expired'}
      switch(method){
        // A ping renews the session, as in the upstream agent.
        case 'ping':expires=Date.now()+120000;return {type:'pong',session_expires_ms:expires}
        case 'info':return {type:'info',build,jit:{enabled:false,threshold:0,compiled_patches:0},sites:catalog.length,armed_sites:debug.inspect().armed?1:0,patches:0,events_dropped:debug.dropped()}
        case 'sites':if(!p.filter)return {type:'sites',sites:catalog,total:catalog.length};break
        case 'patches':return {type:'patches',patches:[]}
        case 'poll':{
          const events=debug.events().filter(e=>e.seq>(p.after_seq??0)).slice(0,p.max??32)
          return {type:'events',events,next_seq:events.at(-1)?.seq??p.after_seq??0,dropped:debug.dropped()}
        }
        case 'detach':session=null;return {type:'detached',reverted:[]}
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
