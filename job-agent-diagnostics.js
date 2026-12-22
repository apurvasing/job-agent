'use strict';
// Private, local diagnostics: never write answers, tokens, full page HTML or PII.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const safe=x=>String(x||'').slice(0,160);
async function capture(page,base,identity,reason){
 const id=String(identity?.key||'unknown').replace(/[^a-z0-9_-]/gi,'_');
 const directory=path.join(base,'application_sessions','universal',id);
 fs.mkdirSync(directory,{recursive:true,mode:0o700});
 const state=await page.evaluate(()=>{
  const visible=e=>!!e.getClientRects().length;
  const tidy=x=>String(x||'').replace(/\s+/g,' ').trim();
  const label=e=>[...(e.labels||[])].map(x=>tidy(x.innerText)).join(' ')||
    tidy(e.getAttribute('aria-label'))||tidy(e.getAttribute('placeholder'))||
    tidy(e.closest('[data-test-form-element],.fb-dash-form-element')?.querySelector('label')?.innerText);
  const dialogs=[...document.querySelectorAll('dialog[open],[role=dialog],.jobs-easy-apply-modal')]
    .filter(visible).map(e=>({type:e.tagName,cls:String(e.className||'').slice(0,100),
      headings:[...e.querySelectorAll('h2,h3,[role=heading]')].filter(visible)
        .map(h=>tidy(h.innerText).slice(0,90)).slice(0,5)}));
  const fields=[...document.querySelectorAll('input,select,textarea')].filter(visible)
    .filter(e=>!['password','hidden'].includes(e.type)).slice(0,90)
    .map(e=>({label:label(e).slice(0,120),type:e.type||e.tagName,
      required:e.required||e.getAttribute('aria-required')==='true',
      empty:!String(e.value||'').trim(),invalid:e.getAttribute('aria-invalid')==='true'}));
  const errors=[...document.querySelectorAll('[role=alert],[aria-live=assertive],.artdeco-inline-feedback--error')]
    .filter(visible).map(e=>tidy(e.innerText)).filter(Boolean).slice(0,10);
  const buttons=[...document.querySelectorAll('button')].filter(visible)
    .map(e=>tidy(e.innerText||e.getAttribute('aria-label'))).filter(Boolean).slice(-30);
  return {dialogs,fields,errors,buttons};
 }).catch(e=>({captureError:String(e.message||e).slice(0,180)}));
 const report={at:new Date().toISOString(),jobKey:id,reason:safe(reason),...state};
 const file=path.join(directory,'last_diagnostic.json');
 fs.writeFileSync(file,JSON.stringify(report,null,2),{mode:0o600});
 const missing=(state.fields||[]).filter(e=>e.required&&e.empty).map(e=>e.label);
 console.log('SELF-DIAGNOSTIC:',JSON.stringify({reason:safe(reason),missing,
  validationErrors:state.errors||[],file,submitted:false}));
 return {file,missing,validationErrors:state.errors||[]};
}
module.exports={capture};
