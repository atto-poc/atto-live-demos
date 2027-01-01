// Capture the running stage in Chromium. Only the caption strip is added here.
const {chromium}=require('playwright-core')
const {spawn,execFileSync}=require('node:child_process')
const {once}=require('node:events')
const {mkdirSync}=require('node:fs')
const {setTimeout:wait}=require('node:timers/promises')
const assert=require('node:assert/strict')
function mcp(name,args={}){
  const input=[{method:'initialize',params:{protocolVersion:'2025-06-18'}},{method:'tools/call',params:{name,arguments:args}}]
    .map((m,id)=>JSON.stringify({jsonrpc:'2.0',id,...m})).join('\n')+'\n'
  const out=execFileSync(process.execPath,['demos/02-agent-debug/mcp.mjs','--control'],{input,encoding:'utf8'})
  return JSON.parse(JSON.parse(out.trim().split('\n').at(-1)).result.content[0].text)
}
async function record(){
  mkdirSync('movies',{recursive:true})
  const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome'})
  try{
    const page=await browser.newPage({viewport:{width:1440,height:960}})
    page.setDefaultTimeout(8000)
    await page.goto('http://127.0.0.1:7421')
    await page.waitForFunction(()=>Number(document.querySelector('#count').innerText)>25)
    await page.evaluate(()=>{
      const strip=document.body.appendChild(document.createElement('aside'))
      Object.assign(strip.style,{position:'fixed',bottom:'0',left:'0',width:'100%',padding:'24px',background:'#263049',textAlign:'center',font:'600 25px system-ui',color:'#b0fff0'})
    })
    let writer,end
    function start(name){
      writer=spawn(process.env.FFMPEG||'ffmpeg',['-loglevel','error','-y','-f','image2pipe','-framerate','8','-i','-','-c:v','libx264','-threads','2','-preset','fast','-crf','17','-pix_fmt','yuv420p','-movflags','+faststart','movies/'+name+'.mp4'],{stdio:['pipe','inherit','inherit']})
      end=once(writer,'close')
    }
    async function finish(){writer.stdin.end();assert.equal((await end)[0],0)}
    async function show(text,seconds){
      await page.locator('aside').evaluate((el,t)=>el.textContent=t,text)
      const initial=Date.now()
      for(let i=0;i<seconds*8;i++){
        if(!writer.stdin.write(await page.screenshot()))await once(writer.stdin,'drain')
        await wait(Math.max(0,initial+125*(i+1)-Date.now()))
      }
    }
    async function click(id,value){
      await page.click('#'+id)
      await page.waitForFunction(v=>document.querySelector('#value').innerText===v,value)
    }
    const before=mcp('inspect')
    start('Atto-Hot-Upgrade')
    await show('A $45 basket pays $5 shipping. Watch the receipt count and process ID.',4)
    await click('canary','10%')
    await show('Canary release  •  10% of orders now use the new compiled pricing rule.',5)
    await click('promote','100%')
    await show('Full rollout  •  Shipping drops to $0. The same process keeps serving orders.',5)
    await click('rollback','0%')
    await show('Rollback  •  The $5 fee returns. The order ledger stays intact.',5)
    await finish()
    await click('two','Running')
    await page.waitForSelector('#line-4')
    start('Atto-Live-Breakpoints')
    await show('Free shipping starts at $50. Why was this customer charged $55?',4)
    await click('line-4','Paused')
    await show('Line 4  •  Both values are 5,000 cents. The strict > comparison excludes equality.',6)
    await click('resume','Running')
    await show('Resume the order. Now an MCP client will set the next breakpoint live.',4)
    const site=mcp('inspect').debug.sites.find(s=>s.line===8)
    mcp('arm',{line:site.line,build:site.build})
    await page.waitForFunction(()=>document.querySelector('#value').innerText==='Paused')
    const paused=mcp('inspect')
    assert.equal(paused.debug.frame.line,8)
    assert.equal(paused.debug.frame.fee,500)
    await show('MCP  •  Line 8 confirms a $5 fee. Other orders are still completing.',6)
    const resumed=mcp('resume')
    assert.equal(before.pid,resumed.pid)
    assert.ok(resumed.received>paused.received)
    await show('MCP  •  Resumed in the same process. The rule needs >= to include $50.',4)
    await finish()
  }finally{await browser.close()}
}
record().catch(e=>{console.error(e);process.exit(1)})
