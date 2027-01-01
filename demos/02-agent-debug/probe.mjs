// A one-shot cooperative stop before applying shipping to one synthetic order.
export function probe(log, lease = 30000) {
  let armed = false, frame = null, timer, completed = 0, lastCharge
  function arm() {
    if (armed || frame) throw Error('Probe already active')
    armed = true
    log('Armed checkout.shipping')
  }
  function resume(reason = 'Operator') {
    if (!frame) throw Error('No suspended order')
    clearTimeout(timer)
    lastCharge = frame.subtotal + frame.fee
    frame = null
    completed++
    log(reason + ' resumed checkout • charged ' + lastCharge + '¢')
  }
  function tick() {
    if (frame) return
    const subtotal = 5000, threshold = 5000
    // Deliberate bug for the audience to discover.
    const fee = subtotal > threshold ? 0 : 500
    if (!armed) {
      lastCharge = subtotal + fee
      completed++
      return
    }
    armed = false
    frame = {site:'checkout.shipping', subtotal, threshold, comparison:'>', fee}
    log('Breakpoint hit • checkout.shipping')
    timer = setTimeout(()=>resume('Lease expiry'),lease)
  }
  return {arm,resume,tick,inspect:()=>({armed,frame,completed,lastCharge})}
}
