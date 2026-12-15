'use strict';
const {chromium}=require('playwright');
const CDP=process.env.JOB_AGENT_CDP||'http://127.0.0.1:9222';

async function inspectEasyApply(jobId){
 if(!/^\\d{6,20}$/.test(String(jobId||''))) throw new Error('Verified LinkedIn job ID required.');
 const browser=await chromium.connectOverCDP(CDP);
 let page;
 try{
  const context=browser.contexts()[0];
  if(!context) throw new Error('No Chrome context available.');
  page=await context.newPage();
  await page.goto('https://www.linkedin.com/jobs/view/'+jobId+'/',{waitUntil:'domcontentloaded',timeout:45000});
  await page.waitForTimeout(1500);

  // LinkedIn may expose the button's accessible name differently across page variants.
  const easyApplyButtons=page.locator('button').filter({hasText:/\\bEasy Apply\\b/i});
  const buttonCount=await easyApplyButtons.count();
  if(buttonCount!==1){
   const diagnostics=await page.locator('button').evaluateAll(buttons=>buttons
    .filter(b=>b.getClientRects().length)
    .map(b=>(b.innerText||b.getAttribute('aria-label')||'').replace(/\\s+/g,' ').trim())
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

  const form=await page.evaluate(()=>{
   const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'&&getComputedStyle(e).display!=='none';
   const tidy=s=>String(s||'').replace(/\\s+/g,' ').trim();
   const dialogs=[...document.querySelectorAll('[role="dialog"],dialog[open],.jobs-easy-apply-modal')].filter(visible);
   const matches=dialogs.filter(d=>{
    const text=tidy(d.innerText);
    return /apply to/i.test(text)&&(/\\b\\d+\\s*\\/\\s*\\d+\\s*pages?\\b/i.test(text)||d.querySelector('input,select,textarea')||/submit application/i.test(text));
   });
   if(matches.length!==1){
    const titles=dialogs.map(d=>tidy(d.innerText).slice(0,180));
    return {verified:false,dialogs:dialogs.length,matches:matches.length,titles};
   }
   const root=matches[0];
   const fields=[...root.querySelectorAll('input,select,textarea')].filter(visible).filter(e=>e.type!=='hidden').map((e,i)=>{
    const nearby=e.closest('.fb-dash-form-element,.artdeco-text-input--container,.jobs-easy-apply-form-section__group')||e.parentElement;
    const label=tidy([...(e.labels||[])].map(x=>x.innerText).join(' ')||e.getAttribute('aria-label')||nearby?.querySelector('label')?.innerText||nearby?.innerText);
    return {index:i,label:label.slice(0,120),type:e.type||e.tagName.toLowerCase(),required:e.required||e.getAttribute('aria-required')==='true'||!!nearby?.innerText?.includes('*'),hasValue:!!e.value};
   });
   const heading=tidy(root.querySelector('h1,h2,h3,[role="heading"]')?.innerText);
   const buttons=[...root.querySelectorAll('button')].filter(visible).map(b=>tidy(b.innerText||b.getAttribute('aria-label'))).filter(Boolean);
   const progress=(tidy(root.innerText).match(/\\b\\d+\\s*\\/\\s*\\d+\\s*pages?\\b/i)||[])[0]||null;
   return {verified:true,heading,fields,buttons,progress};
  });
  return form.verified?{status:'INSPECTED',jobId,form}:{status:'NEEDS_INPUT',jobId,form};
 }finally{
  if(page&&!page.isClosed())await page.close().catch(()=>{});
  await browser.close().catch(()=>{});
 }
}
module.exports={inspectEasyApply};
