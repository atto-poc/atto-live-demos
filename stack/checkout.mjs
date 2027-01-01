import {DatabaseSync} from 'node:sqlite'
import {load,quote,backend} from '../lambda/pricing.mjs'
// One coordinator per ledger. Two would collide on receipt numbers and fail every order.
// SQLite releases the lock when the process ends, even after a crash.
const claims=[]
export function claim(path){
  const lock=new DatabaseSync(path+'.lock')
  try{lock.exec('BEGIN EXCLUSIVE')}
  catch(e){
    lock.close()
    throw e.errcode===5?Error('Another stage is using '+path+'. Stop it or set DEMO_DIR'):e
  }
  claims.push(lock)
}
export async function checkout(path){
  const versions={v1:await load('v1'),v2:await load('v2')}
  if(versions.v1.price(4500)!==500||versions.v2.price(4500)!==0)throw Error('Release check failed')
  const db=new DatabaseSync(path)
  try{
  db.exec(`PRAGMA busy_timeout=1500; PRAGMA journal_mode=WAL; BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS rollout(id INTEGER PRIMARY KEY, share INTEGER, epoch INTEGER, builds TEXT);
    CREATE TABLE IF NOT EXISTS receipts(id INTEGER PRIMARY KEY, epoch INTEGER, version TEXT, build TEXT, cents INTEGER, shipping INTEGER);
    CREATE INDEX IF NOT EXISTS by_version ON receipts(version);`)
  const builds=JSON.stringify([backend,versions.v1.id,versions.v2.id])
  db.prepare('INSERT OR IGNORE INTO rollout VALUES(1,0,0,?)').run(builds)
  const state=db.prepare('SELECT * FROM rollout WHERE id=1')
  let {share,epoch,builds:saved}=state.get()
  if(saved!==builds)throw Error('Different build pair. Use a fresh DEMO_DIR.')
  if(![0,10,100].includes(share)||!Number.isSafeInteger(epoch)||epoch<0)throw Error('Invalid saved rollout')
  let latest=db.prepare('SELECT * FROM receipts ORDER BY id DESC LIMIT 1').get()??null
  let orders=latest?.id??0
  let v2Orders=db.prepare("SELECT count(*) n FROM receipts WHERE version='v2'").get().n
  db.exec('COMMIT')
  const write=db.prepare('INSERT INTO receipts SELECT ?,epoch,?,?,?,? FROM rollout WHERE id=1 AND epoch=?')
  function route(next){
    if(!({0:[10],10:[0,100],100:[0]})[share].includes(next))throw Error('Invalid rollout transition')
    if(!db.prepare('UPDATE rollout SET share=?,epoch=epoch+1 WHERE id=1 AND epoch=? AND (SELECT coalesce(max(id),0) FROM receipts)=?').run(next,epoch,orders).changes)throw Error('Stale rollout')
    share=next
    epoch++
  }
  function buy(cents){
    const id=orders+1
    const version=(id*37)%100<share?'v2':'v1'
    const {shipping,build}=quote(versions[version],cents)
    if(shipping!==(version==='v1'?500:0))throw Error('Wrong guest result')
    if(!write.run(id,version,build,cents,shipping,epoch).changes)throw Error('Stale writer')
    orders=id
    if(version==='v2')v2Orders++
    latest={id,epoch,version,build,cents,shipping}
    return latest
  }
  return {route,buy,stats:()=>({share,epoch,orders,v2Orders,latest}),close:()=>db.close()}
  }catch(error){db.close();throw error}
}
