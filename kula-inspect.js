'use strict';
const {chromium}=require('playwright');
(async()=>{
 const b=await chromium.connectOverCDP('http://127.0.0.1:9222');
 try{
  const p=b.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith('https://careers.kula.ai/wadhwani-ai/34399-'));
  if(!p)throw Error('Kula job tab not found');
  if(!/AI Transformation Lead - Health.*Wadhwani AI Global/i.test(await p.title()))throw Error('Wrong job tab');
  const fields=await p.locator('input,textarea,select').evaluateAll(es=>es.filter(e=>e.type!=='hidden').map(e=>({type:e.type,placeholder:e.placeholder||'',label:[...(e.labels||[])].map(x=>x.innerText).join(' '),required:e.required})));
  console.log(JSON.stringify({url:p.url(),fields},null,2));
  console.log('READ ONLY: nothing entered or submitted');
 }finally{await b.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1});