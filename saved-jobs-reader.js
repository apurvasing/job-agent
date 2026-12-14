'use strict';
const {chromium}=require('playwright');
const CDP=process.env.JOB_AGENT_CDP || 'http://127.0.0.1:9222';

async function readSavedJobs(){
  const browser=await chromium.connectOverCDP(CDP);
  try{
    const pages=browser.contexts().flatMap(context=>context.pages()).filter(page=>!page.isClosed());
    const candidates=pages.filter(page=>{
      let url; try{url=new URL(page.url());}catch{return false;}
      return /(^|\.)linkedin\.com$/i.test(url.hostname) &&
        (/\/my-items\/saved-jobs/i.test(url.pathname) || /\/jobs-tracker\/?$/i.test(url.pathname) || /saved jobs/i.test(page.url()));
    });
    if(candidates.length!==1) throw new Error(candidates.length===0
      ? 'Open LinkedIn Saved Jobs in the Chrome window connected to CDP 9222.'
      : 'More than one Saved Jobs tab is open. Leave exactly one active.');
    const page=candidates[0];
    const result=await page.evaluate(async()=>{
      const visible=e=>!!e.getClientRects().length && getComputedStyle(e).visibility!=='hidden';
      const tidy=s=>String(s||'').replace(/\s+/g,' ').trim();
      const found=new Map();
      const collect=()=>{
        const anchors=[...document.querySelectorAll('a[href*="/jobs/view/"]')].filter(visible);
        for(const anchor of anchors){
          const match=anchor.href.match(/\/jobs\/view\/(\d{6,20})/);
          if(!match)continue;
          let card=anchor;
          for(let i=0;i<7&&card.parentElement;i++){
            const text=tidy(card.innerText);
            if(text.length>35&&text.length<2200&&card.querySelector('a[href*="/jobs/view/"]'))break;
            card=card.parentElement;
          }
          const text=tidy(card.innerText||anchor.innerText);
          const title=tidy(anchor.innerText)||tidy(card.querySelector('strong,h3,h2')?.innerText);
          const companyLink=[...card.querySelectorAll('a')].find(a=>a!==anchor&&!a.href.includes('/jobs/view/'));
          const company=tidy(companyLink?.innerText)||(text.replace(title,'').split(' · ')[0]||'').slice(0,120);
          const record={jobId:match[1],title:title.slice(0,180),company:company.slice(0,140),
            url:'https://www.linkedin.com/jobs/view/'+match[1]+'/',
            easyApply:/\beasy apply\b/i.test(text),
            expired:/no longer accepting applications|job is no longer available|position has been filled/i.test(text),
            alreadyApplied:/\b(applied|application submitted)\b/i.test(text),_length:text.length};
          if(!found.has(match[1])||record._length>found.get(match[1])._length)found.set(match[1],record);
        }
        return anchors.length;
      };
      let visibleLinks=collect(),stable=0,last=found.size,steps=0,reachedEnd=false;
      const scrollables=[...document.querySelectorAll('body *')].filter(e=>{
        if(!visible(e))return false;
        const s=getComputedStyle(e);
        return /(auto|scroll)/.test(s.overflowY)&&e.scrollHeight>e.clientHeight+120&&e.clientHeight>180;
      }).sort((a,b)=>b.clientHeight-a.clientHeight);
      const scroller=scrollables.find(e=>e.querySelector('a[href*="/jobs/view/"]'))||scrollables[0]||document.scrollingElement;
      while(steps<45&&stable<4){
        steps++;
        if(scroller===document.scrollingElement||scroller===document.body)window.scrollTo(0,document.body.scrollHeight);
        else scroller.scrollTop=Math.min(scroller.scrollTop+Math.max(500,scroller.clientHeight*0.8),scroller.scrollHeight);
        await new Promise(resolve=>setTimeout(resolve,650));
        visibleLinks=collect();
        if(found.size===last)stable++;else stable=0;
        last=found.size;
        const atBottom=scroller===document.scrollingElement||scroller===document.body
          ? window.scrollY+window.innerHeight>=document.documentElement.scrollHeight-8
          : scroller.scrollTop+scroller.clientHeight>=scroller.scrollHeight-8;
        if(atBottom&&stable>=2){reachedEnd=true;break;}
      }
      return {jobs:[...found.values()].map(({_length,...job})=>job),
        pageTitle:document.title,pageUrl:location.href,visibleJobLinks:visibleLinks,
        scrollSteps:steps,complete:reachedEnd,scrollContainer:scroller===document.scrollingElement?'document':scroller.tagName.toLowerCase()};
    });
    if(!result.jobs.length)throw new Error('No saved job cards were detected. No queue changes were made; LinkedIn layout may have changed.');
    return result;
  }finally{await browser.close().catch(()=>{});}
}
module.exports={readSavedJobs};
