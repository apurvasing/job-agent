'use strict';
const {chromium}=require('playwright');
(async()=>{
 const b=await chromium.connectOverCDP('http://127.0.0.1:9222',{timeout:8000});
 try{
  const pages=b.contexts().flatMap(c=>c.pages()).filter(p=>p.url().startsWith('https://careers.kula.ai/wadhwani-ai/34399-'));
  if(pages.length!==1)throw Error('Expected one matching Kula tab; found '+pages.length);
  const p=pages[0];
  const title=await p.title();
  if(!title.includes('AI Transformation Lead - Health')||!title.includes('Wadhwani AI Global'))throw Error('Job mismatch');
  const result=await p.evaluate(()=>{
   const fields=['Add phone number','Search institution','Search discipline','Search degree','Search company','Search industry','Select date'];
   const summarize=e=>{
    const outer=e.parentElement?.parentElement;
    const input={tag:e.tagName.toLowerCase(),type:e.getAttribute('type'),role:e.getAttribute('role'),inputmode:e.getAttribute('inputmode'),autocomplete:e.getAttribute('autocomplete'),ariaControls:!!e.getAttribute('aria-controls'),ariaExpanded:e.getAttribute('aria-expanded'),disabled:e.disabled,readOnly:e.readOnly};
    const near=[e.parentElement,outer].filter(Boolean);
    return {...input,parentTags:near.map(n=>n.tagName.toLowerCase()),parentRoles:near.map(n=>n.getAttribute('role')),relatedButtons:outer?[...outer.querySelectorAll('button')].map(x=>({ariaLabel:x.getAttribute('aria-label')||'',type:x.type||''})).slice(0,4):[]};
   };
   return fields.map(placeholder=>({placeholder,controls:[...document.querySelectorAll('input')].filter(e=>e.placeholder===placeholder).map(summarize)}));
  });
  console.log(JSON.stringify(result,null,2));
  console.log('READ_ONLY: field values and phone digits never printed; no changes or submission');
 }finally{await b.close()}
})().catch(e=>{console.error('STOPPED:',e.message);process.exitCode=1});
