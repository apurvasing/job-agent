'use strict';
const {chromium}=require('playwright');
const {inspectEasyApplyDialog}=require('./v2-form-inspector-dom');
const CDP=process.env.JOB_AGENT_CDP||'http://127.0.0.1:9222';

async function inspectEasyApply(jobId){
 if(!/^\d{6,20}$/.test(String(jobId||''))) throw new Error('Verified LinkedIn job ID required.');
 const browser=await chromium.connectOverCDP(CDP);
 let page;
 try{
  const context=browser.contexts()[0];
  if(!context) throw new Error('No Chrome context available.');
  page=await context.newPage();
  await page.goto('https://www.linkedin.com/jobs/view/'+jobId+'/',{waitUntil:'domcontentloaded',timeout:45000});
  await page.waitForTimeout(1500);

  // LinkedIn may expose the button's accessible name differently across page variants.
  const easyApplyButtons=page.locator('button').filter({hasText:/\bEasy Apply\b/i});
  const buttonCount=await easyApplyButtons.count();
  if(buttonCount!==1){
   const diagnostics=await page.locator('button').evaluateAll(buttons=>buttons
    .filter(b=>b.getClientRects().length)
    .map(b=>(b.innerText||b.getAttribute('aria-label')||'').replace(/\s+/g,' ').trim())
    .filter(t=>/easy apply|apply/i.test(t)).slice(0,12));
   return {status:'NEEDS_INPUT',reason:'Easy Apply button is not unique on the job page.',buttonCount,diagnostics};
  }
  await easyApplyButtons.click({timeout:10000});
  await page.waitForTimeout(700);

  // First-time LinkedIn flows can show a safety reminder before the application modal.
  const reminder=page.locator('[role="dialog"],dialog[open]').filter({hasText:/Job search safety reminder/i});
  if(await reminder.count()){
   const continueButton=reminder.getByRole('button',{name:/Continue applying/i});
   if(await continueButton.count()!==1){
    return {status:'NEEDS_INPUT',reason:'Safety reminder is present but Continue applying is not uniquely identifiable.'};
   }
   await continueButton.click({timeout:8000});
   await page.waitForTimeout(1000);
  }

  const form=await page.evaluate(source=>eval(`(${source})(document)`),inspectEasyApplyDialog.toString());
  return form.verified?{status:'INSPECTED',jobId,form}:{status:'NEEDS_INPUT',jobId,form};
 }finally{
  if(page&&!page.isClosed())await page.close().catch(()=>{});
  await browser.close().catch(()=>{});
 }
}
module.exports={inspectEasyApply};
