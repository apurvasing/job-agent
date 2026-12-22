'use strict';
const {chromium}=require('playwright');
async function inspect(){
 const browser=await chromium.connectOverCDP('http://127.0.0.1:9222',{timeout:8000});
 try{
  const pages=browser.contexts().flatMap(c=>c.pages()).filter(p=>/^https?:/.test(p.url()));
  for(const page of pages){
   const url=page.url();
   if(!/careers|workday|greenhouse|lever|smartrecruiters|ashby|kula|naukri/i.test(url))continue;
   const fields=await page.locator('input,select,textarea').evaluateAll(els=>els.map((e,i)=>({
    index:i,tag:e.tagName.toLowerCase(),type:e.type||'',name:e.name||'',placeholder:e.placeholder||'',
    label:[...(e.labels||[])].map(x=>x.textContent.trim()).join(' '),
    visible:!!e.getClientRects().length,required:e.required,
    filled:!!e.value,options:e.tagName==='SELECT'?[...e.options].slice(0,20).map(o=>o.text):undefined
   })));
   console.log(JSON.stringify({url,title:await page.title(),fields},null,2));
  }
 }finally{await browser.close()}
}
if(require.main===module)inspect().catch(e=>{console.error(e.message);process.exitCode=1});
module.exports={inspect};
