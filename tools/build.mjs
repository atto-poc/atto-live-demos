// Build only fixed, repository-owned inputs. No source evaluation in the server.
import {readFileSync as read, writeFileSync as write, mkdirSync} from 'node:fs'
import {execFileSync as run} from 'node:child_process'
import {resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import pins from './pins.json' with {type:'json'}
const hash=x=>createHash('sha256').update(x).digest('hex')
const backend=process.argv[2]
if(!['rs','js','forge','llvm','net','mini','cranelift','java','wasmtime'].includes(backend))throw Error('Unsupported backend')
const root=resolve(process.argv[3]||'../atto-source.'+backend)
const out=['rs','js'].includes(backend)?'compiled':'.build/'+backend
mkdirSync(out,{recursive:true})
let compile, origin=pins['atto-lang/atto-source.'+backend]
if(['rs','wasmtime'].includes(backend)){
  const site=backend==='rs'?root:resolve(root,'..','atto-lang.github.io')
  const bytes=read(site+'/play/public/atto_compiler.wasm')
  origin=hash(bytes)
  if(origin!=='ed47a3f91b6dfecb88b52484ba8ea200d9cbb5ec821a4f16bda3d4ca5474d635') throw Error('Compiler digest mismatch')
  const {createCompiler}=await import(pathToFileURL(site+'/play/src/compiler.js'))
  const compiler=await createCompiler(bytes)
  compile=(src,key)=>{
    // Emit the debug imports at build time. The .atto file keeps its original lines.
    if(key==='debug'){
      const lines=src.split('\n')
      if(lines[3].trim()!=='if subtotal > threshold then'||lines[7].trim()!=='return fee;')throw Error('Update checkout site map')
      lines[3]='stdio.println(subtotal); stdio.println(threshold); '+lines[3]
      lines[7]='stdio.println(fee); '+lines[7]
      src=lines.join('\n')
    }
    const res=compiler.compile(src)
    if(!res.ok)throw Error(JSON.stringify(res.diagnostics))
    return Buffer.from(res.wasm).toString('base64')+'\n'
  }
}else if(backend==='js'){
  const {compileCheckedI32GuardedV1}=await import(pathToFileURL(root+'/src/checked-i32-guarded-v1.mjs'))
  compile=(src,key)=>{
    const code=compileCheckedI32GuardedV1(src)
    if(key!=='debug')return code
    const marked=code.replace('main(v0){check(v0);','main(v0,stop){check(v0);stop(v0);').replace('return (5n);','stop(v0,5n);return (5n);')
    if(!marked.includes('stop(v0);')||!marked.includes('stop(v0,5n)'))throw Error('Missing debug branch')
    return marked
  }
}
const manifest={backend,origin,entries:{}}
for(const key of ['v1','v2','debug']){
  const dir=key==='debug'?'02-agent-debug':'01-hot-upgrade'
  const profile=backend==='mini'&&key!=='debug'?'mini':['java','net','cranelift'].includes(backend)?'brace':backend==='js'?'js':backend==='rs'&&key==='debug'?'probe':'scalar'
  const path='demos/'+dir+'/'+key+'.'+profile+'.atto'
  const source=read(path,'utf8')
  const output=out+'/'+key+(backend==='rs'?'.wasm.b64':backend==='js'?'.mjs':'')
  if(backend==='wasmtime'){
    write(output+'.wasm',Buffer.from(compile(source),'base64'))
    run('bash',['tools/native.sh',backend,root,resolve(path),resolve(output)],{stdio:'inherit'})
  }else if(compile)write(output,compile(source,key))
  else run('bash',['tools/native.sh',backend,root,resolve(path),resolve(output)],{stdio:'inherit'})
  manifest.entries[key]={path,source:hash(source),output,artifact:hash(read(output))}
  if(backend==='net')manifest.entries[key].assembly=hash(read(output+'.net/Program.dll'))
}
write(out+'/'+backend+'.json',JSON.stringify(manifest,null,2)+'\n')
