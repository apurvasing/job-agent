'use strict';
const {chromium}=require('playwright');
const CDP=process.env.JOB_AGENT_CDP || 'http://127.0.0.1:9222';
async function readSavedJobs(){
  const browser=await chromium.connectOverCDP(CDP,{noDefaults:true});
  try{
    const pages=browser.contexts().flatMap(context=>context.pages()).filter(page=>!page.isClosed());
    const candidates=pages.filter(page=>{
      let url;
      try{url=new URL(page.url());}catch{return false;}
      return /(^|\.)linkedin\.com$/i.test(url.hostname) &&
        (/\/my-items\/saved-jobs/i.test(url.pathname) || /\/jobs-tracker\/?$/i.test(url.pathname) || /saved jobs/i.test(page.url()));
    });
    if(candidates.length!==1)
      throw new Error(candidates.length===0
        ? 'Open LinkedIn Saved Jobs in the Chrome window connected to CDP 9222.'
        : 'More than one Saved Jobs tab is open. Leave exactly one active.');
    const page=candidates[0];
    const result=await page.evaluate(()=>{
      const visible=e=>!!e.getClientRects().length && getComputedStyle(e).visibility!=='hidden';
      const tidy=s=>String(s||'').replace(/\s+/g,' ').trim();
      const anchors=[...document.querySelectorAll('a[href*="/jobs/view/"]')].filter(visible);
      const found=new Map();
      for(const anchor of anchors){
        const match=anchor.href.match(/\/jobs\/view\/(\d{6,20})/);
        if(!match) continue;
        let card=anchor;
        for(let i=0;i<6 && card.parentElement;i++){
          const text=tidy(card.innerText);
          if(text.length>35 && text.length<1800 && card.querySelector('a[href*="/jobs/view/"]')) break;
          card=card.parentElement;
        }
        const text=tidy(card.innerText || anchor.innerText);
        const title=tidy(anchor.innerText) || tidy(card.querySelector('strong,h3,h2')?.innerText);
        const companyLink=[...card.querySelectorAll('a')].find(a=>a!==anchor && !a.href.includes('/jobs/view/'));
        const company=tidy(companyLink?.innerText) ||
          (text.replace(title,'').split(' · ')[0] || '').slice(0,120);
        const easyApply=/\beasy apply\b/i.test(text);
        const expired=/no longer accepting applications|job is no longer available|position has been filled/i.test(text);
        const alreadyApplied=/\b(applied|application submitted)\b/i.test(text);
        if(!found.has(match[1]) || text.length>(found.get(match[1])._textLength||0)){
          found.set(match[1],{jobId:match[1],title:title.slice(0,180),company:company.slice(0,140),
            url:'https://www.linkedin.com/jobs/view/'+match[1]+'/',easyApply,expired,alreadyApplied,
            _textLength:text.length});
        }
      }
      return {jobs:[...found.values()].map(({_textLength,...job})=>job),
        pageTitle:document.title, pageUrl:location.href,
        visibleJobLinks:anchors.length};
    });
    if(!result.jobs.length)
      throw new Error('No saved job cards were detected. No queue changes were made; LinkedIn layout may have changed.');
    return result;
  }finally{await browser.close().catch(()=>{});}
}
module.exports={readSavedJobs};
