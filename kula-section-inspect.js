'use strict';
// Read-only snapshot of Kula's repeating sections, dropdown choices and date controls.
// No personal field values are printed and no application fields are modified.
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.connectOverCDP('http://127.0.0.1:9222',{timeout:8000});
 try{
  const matches=browser.contexts().flatMap(c=>c.pages()).filter(p=>p.url().startsWith('https://careers.kula.ai/wadhwani-ai/34399-'));
  if(matches.length!==1)throw Error('Expected one Kula tab; found '+matches.length);
  const page=matches[0],title=await page.title();
  if(!title.includes('AI Transformation Lead - Health')||!title.includes('Wadhwani AI Global'))throw Error('Wrong job');
  const data=await page.evaluate(()=>{
   const names=['Search institution','Search discipline','Search degree','Search company','Search industry','Enter title','Select date','Search city, state or country','Enter summary'];
   const controls=names.map(placeholder=>({placeholder,instances:[...document.querySelectorAll('input,textarea')].filter(e=>e.getAttribute('placeholder')===placeholder).map(e=>({
    tag:e.tagName.toLowerCase(),role:e.getAttribute('role'),readOnly:e.readOnly,disabled:e.disabled,
    expanded:e.getAttribute('aria-expanded'),controls:e.getAttribute('aria-controls')?'yes':'no',
    parent:e.parentElement?.tagName.toLowerCase(),grandparent:e.parentElement?.parentElement?.tagName.toLowerCase()
   }))}));
   const buttons=[...document.querySelectorAll('button')].map(e=>({label:(e.innerText||e.getAttribute('aria-label')||'').trim().replace(/\s+/g,' ').slice(0,80),type:e.type})).filter(x=>/add|education|experience|employment|date|month|year|present/i.test(x.label)).slice(0,35);
   return {controls,buttons};
  });
  console.log(JSON.stringify(data,null,2));
  console.log('READ ONLY: no private values, no changes, no submission');
 }finally{await browser.close()}
})().catch(e=>{console.error('STOPPED:',e.message);process.exitCode=1});
