// The ledger lives outside both versions. Handlers finish synchronously.
const releases = {
  v1: cents => cents >= 5000 ? 0 : 500,
  v2: cents => cents >= 4000 ? 0 : 500
}
export function checkout() {
  let share = 0, orders = 0, v2Orders = 0, latest = null
  function route(next) {
    const allowed = {0:[10],10:[0,100],100:[0]}
    if (!allowed[share].includes(next)) throw Error('Invalid rollout transition')
    share = next
  }
  function buy(cents) {
    const id = ++orders
    const version = (id * 37) % 100 < share ? 'v2' : 'v1'
    if (version === 'v2') v2Orders++
    latest = {id, version, cents, shipping: releases[version](cents)}
    return latest
  }
  return {route,buy,stats:()=>({share,orders,v2Orders,latest})}
}
