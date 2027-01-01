const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
async function check(){
  const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome'})
  try{
    const page=await browser.newPage()
    page.setDefaultTimeout(6000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.goto('http://127.0.0.1:7421')
    for(const [button,value] of [['canary','10%'],['promote','100%'],['rollback','0%'],['two','Running'],['arm','Paused'],['resume','Running']]){
      await page.click('#'+button)
      await page.waitForFunction(v=>document.getElementById('value').textContent===v,value)
    }
    await page.setViewportSize({width:375,height:812})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    assert.deepEqual(errors,[])
  }finally{await browser.close()}
}
check().catch(e=>{console.error(e);process.exitCode=1})
