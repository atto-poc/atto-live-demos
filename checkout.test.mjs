import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import {checkout} from './stack/checkout.mjs'
test('a second coordinator cannot promote from stale order state',async t=>{
  const dir=mkdtempSync(tmpdir()+'/stale-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const db=dir+'/state.db'
  const a=await checkout(db), b=await checkout(db)
  try{
    a.buy(4500)
    assert.throws(()=>b.route(10),/Stale rollout/)
    assert.throws(()=>a.buy(4400),/Outside compiled fixture/)
    assert.equal(a.buy(4500).id,2)
    a.route(10)
    assert.throws(()=>b.buy(4500),/Stale writer/)
  }finally{a.close();b.close()}
})
test('standalone pricing only accepts the exact bounded envelope',()=>{
  const valid={provider:'local',requestId:'test',command:{schemaVersion:'atto.worker-command.v1',operation:'shipping',payload:{version:'v2',cents:4500}}}
  for(const input of [JSON.stringify({...valid,extra:1}),JSON.stringify({...valid,requestId:2}),JSON.stringify(valid)+' '.repeat(2048)]){
    const p=spawnSync(process.execPath,['lambda/pricing.mjs'],{input})
    assert.notEqual(p.status,0)
    assert.equal(JSON.parse(p.stdout).ok,false)
  }
})
test('clear an armed stop before it can fire',async()=>{
  const {probe}=await import('./demos/02-agent-debug/probe.mjs')
  const p=probe(()=>{})
  try{
    p.arm()
    assert.equal(p.inspect().armed,true)
    p.clear()
    assert.equal(p.inspect().armed,false)
    assert.throws(()=>p.clear(),/No pending/)
  }finally{await p.close()}
})
