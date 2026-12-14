'use strict';
const {chromium}=require('playwright');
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
  await page.waitForTimeout(1200);
  const launch=await page.evaluate(()=>{
   const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
   const buttons=[...document.querySelectorAll('button')].filter(visible);
   const matches=buttons.filter(b=>/^easy apply$/i.test(String(b.innerText||b.getAttribute('aria-label')||'').trim()));
   return {count:matches.length,labels:buttons.map(b=>String(b.innerText||'').trim()).filter(x=>/easy apply/i.test(x)).slice(0,5)};
  });
  if(launch.count!==1) return {status:'NEEDS_INPUT',reason:'Easy Apply button is not unique on this job page.',launch};
  await page.getByRole('button',{name:/^Easy Apply$/i}).click({timeout:6000});
  await page.waitForTimeout(900);
  const form=await page.evaluate(()=>{
   const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
   const tidy=s=>String(s||'').replace(/\s+/g,' ').trim();
   const dialogs=[...document.querySelectorAll('[role="dialog"],dialog[open],.jobs-easy-apply-modal')].filter(visible);
   const matches=dialogs.filter(d=>{
    const text=tidy(d.innerText);
    return /apply to/i.test(text)&&(/page\s*\d+\s*of\s*\d+/i.test(text)||d.querySelector('input,select,textarea')||/submit application/i.test(text));
   });
   if(matches.length!==1)return {verified:false,dialogs:dialogs.length,matches:matches.length};
   const root=matches[0];
   const fields=[...root.querySelectorAll('input,select,textarea')].filter(visible).filter(e=>e.type!=='hidden').map((e,i)=>{
    const label=tidy([...(e.labels||[])].map(x=>x.innerText).join(' ')||e.getAttribute('aria-label')||e.closest('.fb-dash-form-element')?.querySelector('label')?.innerText);
    return {index:i,label,type:e.type||e.tagName.toLowerCase(),required:e.required||e.getAttribute('aria-required')==='true',hasValue:!!e.value};
   });
   const heading=tidy(root.querySelector('h1,h2,h3,[role="heading"]')?.innerText);
   const buttons=[...root.querySelectorAll('button')].filter(visible).map(b=>tidy(b.innerText||b.getAttribute('aria-label'))).filter(Boolean);
   return {verified:true,heading,fields,buttons,progress:(tidy(root.innerText).match(/\b\d+\s*of\s*\d+\s*pages?\b/i)||[])[0]||null};
  });
  return form.verified?{status:'INSPECTED',jobId,form}:{status:'NEEDS_INPUT',jobId,form};
 }finally{
  if(page&&!page.isClosed())await page.close().catch(()=>{});
  await browser.close().catch(()=>{});
 }
}
module.exports={inspectEasyApply};
