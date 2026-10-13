'use strict';
// Safe Workday Education field inspection and audited-CV-backed simple text entry.
// Never invent dates, choose ambiguous dropdowns, create duplicate records or navigate.
const fs=require('node:fs'),path=require('node:path');
const norm=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
async function fillEducation(page){
 const cv=JSON.parse(fs.readFileSync(path.join(__dirname,'tailored_cv.json'),'utf8'));
 const audit=JSON.parse(fs.readFileSync(path.join(__dirname,'cv_audit.json'),'utf8'));
 if(audit.status!=='PASS'||(audit.unsupportedClaims||[]).length)throw Error('CV audit invalid');
 const educations=Array.isArray(cv.education)?cv.education:[];
 const mapped=await page.evaluate(()=>{
  const vis=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
  const tidy=v=>String(v||'').replace(/\s+/g,' ').trim();
  const fields=[...document.querySelectorAll('input,textarea,select')].filter(vis).map(e=>{
   const labels=[...(e.labels||[])].map(l=>tidy(l.innerText)).filter(Boolean);
   return {label:labels[0]||tidy(e.getAttribute('aria-label')),value:tidy(e.value),
     kind:e.tagName.toLowerCase(),type:e.type||'',placeholder:tidy(e.placeholder)};
  }).filter(f=>/school|university|institution|degree|field of study|major|education|graduation|year|gpa/i.test(f.label));
  return fields;
 });
 const discovery=await page.evaluate(()=>{
   const vis=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
   const tidy=v=>String(v||'').replace(/\s+/g,' ').trim();
   const controls=[...document.querySelectorAll('input:not([type="hidden"]),textarea,select,[role="combobox"],[role="textbox"],button')].filter(vis);
   const label=e=>{
     const native=[...(e.labels||[])].map(x=>tidy(x.innerText)).filter(Boolean);
     const by=t=>t&&document.getElementById(t)?.innerText;
     const texts=[...native,e.getAttribute('aria-label'),by(e.getAttribute('aria-labelledby')),e.getAttribute('placeholder')];
     for(let p=e.parentElement,i=0;p&&i<4;p=p.parentElement,i++){
       const ls=[...p.querySelectorAll('label')].filter(vis);
       if(ls.length===1 && p.querySelectorAll('input,textarea,select,[role="combobox"]').length===1)texts.push(ls[0].innerText);
     }
     return texts.map(tidy).find(Boolean)||'';
   };
   const relevant=controls.map((e,i)=>({i,tag:e.tagName,role:e.getAttribute('role')||'',
     type:e.getAttribute('type')||'',automation:e.getAttribute('data-automation-id')||'',
     label:label(e).slice(0,100),filled:!!tidy(e.value),buttonsText:e.tagName==='BUTTON'?tidy(e.innerText).slice(0,80):undefined}))
     .filter(x=>/school|college|university|institution|degree|field|study|education|major|graduation/i.test(x.label+' '+x.automation+' '+(x.buttonsText||''))).slice(0,60);
   const headings=[...document.querySelectorAll('h2,h3,h4,h5,legend,[role="heading"]')].filter(vis).map(e=>tidy(e.innerText))
     .filter(x=>/education|school|degree|university/i.test(x)).slice(0,20);
   return {relevant,headings,visibleControlCount:controls.length};
 });
 const results={records:educations.length,fields:mapped,filled:[],unresolved:[],discovery};
 if(!educations.length)results.unresolved.push('No audited education records');
 if(!mapped.length)results.unresolved.push({reason:'No native-label Education inputs detected; inspect EDUCATION FIELD DISCOVERY'});
 console.log('EDUCATION FIELD DISCOVERY:',JSON.stringify(discovery));
 console.log('EDUCATION MATCH STATUS:',JSON.stringify({records:educations.length,nativeFields:mapped.length,controls:discovery.visibleControlCount,relevant:discovery.relevant.length}));
 // Multiple cards with identical labels require an explicit card mapping
 // before writing. Never fill school A in school B's card.
 for(const [idx,record] of educations.entries()){
  const values=[
    {match:/^(school|university|institution)(?: name)?\*?$/i,value:record.school||record.institution||record.university},
    {match:/^degree\*?$/i,value:record.degree},
    {match:/^(field of study|major)\*?$/i,value:record.fieldOfStudy||record.field_of_study||record.major}
  ];
  for(const item of values){
   if(!item.value)continue;
   const fields=await page.evaluate(pattern=>{
    const re=new RegExp(pattern,'i'),vis=e=>!!e.getClientRects().length;
    return [...document.querySelectorAll('input:not([type="hidden"]),textarea')].filter(vis)
      .filter(e=>[...(e.labels||[])].some(l=>re.test(l.innerText.trim())) ||
       re.test(e.getAttribute('aria-label')||'')).map(e=>({label:e.labels?.[0]?.innerText||e.getAttribute('aria-label'),value:e.value}));
   },item.match.source);
   // When Workday renders two Education editors, map only by a previously
   // filled and uniquely matching school. Never guess card order.
   if(fields.length!==1||educations.length!==1){
    results.unresolved.push({education:idx+1,field:item.match.source,
      reason:'Education card not uniquely mapped; preserving existing data',
      observedFields:fields.map(f=>({label:f.label,filled:!!f.value}))});
    continue;
   }
   const current=fields[0].value.trim();
   if(current&&norm(current)!==norm(item.value)){
    results.unresolved.push({education:idx+1,field:fields[0].label,reason:'Conflicting existing value preserved'});
    continue;
   }
   if(current)continue;
   const locator=page.getByLabel(item.match);
   if(await locator.count()!==1){results.unresolved.push({field:item.match.source,reason:'Label locator not unique'});continue;}
   await locator.fill(String(item.value));
   const retained=await locator.inputValue();
   if(norm(retained)===norm(item.value))results.filled.push(fields[0].label);
   else results.unresolved.push({field:fields[0].label,reason:'Value not retained'});
  }
 }
 console.log('EDUCATION FILL REVIEW:',JSON.stringify(results));
 return results;
}
module.exports={fillEducation};
