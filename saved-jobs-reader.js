'use strict';
const {chromium}=require('playwright');
const {parseSavedJobCard}=require('./saved-jobs-parser');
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
        // LinkedIn renders separate anchors for the job details and the Easy Apply action.
        // Only the details anchor contains structured title/company paragraphs.
        const anchors=[...document.querySelectorAll('a[href*="/jobs/view/"]')]
          .filter(a=>visible(a)&&a.querySelector('p'));
        for(const anchor of anchors){
          const match=anchor.href.match(/\/jobs\/view\/(\d{6,20})/);
          if(!match)continue;
          const paragraphs=[...anchor.querySelectorAll('p')];
          const titleParagraph=paragraphs[0];
          const accessibleTitle=titleParagraph?.querySelector('span[aria-hidden="true"]')?.innerText || '';
          const titleText=tidy(titleParagraph?.innerText).replace(/\s*\(Verified job\)\s*/i,' ').trim();
          const companyText=tidy(paragraphs[1]?.innerText);
          let card=anchor.parentElement;
          for(let i=0;i<3&&card?.parentElement;i++,card=card.parentElement){
            if(card.querySelector('button[aria-label^="More options for "]'))break;
          }
          const more=card?.querySelector('button[aria-label^="More options for "]')?.getAttribute('aria-label')||'';
          const easyApply=/\beasy apply\b/i.test(tidy(card?.innerText));
          const text=tidy(card?.innerText);
          const record={
            jobId:match[1],
            title:tidy(accessibleTitle||titleText),
            company:companyText.split(' · ')[0].trim(),
            url:'https://www.linkedin.com/jobs/view/'+match[1]+'/',
            easyApply,
            expired:/no longer accepting applications|job is no longer available|position has been filled/i.test(text),
            alreadyApplied:/\b(applied|application submitted)\b/i.test(text),
            _length:text.length,
            _accessibleTitle:more.replace(/^More options for\s*/i,'')
          };
          // Fail closed if LinkedIn's title/company structure is not recognizable.
          if(!record.title||!record.company)continue;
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
      return {jobs:[...found.values()].map(({_length,_accessibleTitle,...job})=>job),
        pageTitle:document.title,pageUrl:location.href,visibleJobLinks:visibleLinks,
        scrollSteps:steps,complete:reachedEnd,scrollContainer:scroller===document.scrollingElement?'document':scroller.tagName.toLowerCase()};
    });
    if(!result.jobs.length)throw new Error('No structured Saved Jobs cards were detected. No queue changes were made; LinkedIn layout may have changed.');
    return result;
  }finally{await browser.close().catch(()=>{});}
}
module.exports={readSavedJobs};
