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
 // Workday groups controls under Education 1 / Education 2 headings.
 // Match each distinct card by its visible heading and its own input fields.
 // Do not infer that a saved degree (Masters-Science) belongs to the MBA.
 const cards=await page.evaluate(()=>{
   const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
   const tidy=v=>String(v||'').replace(/\\s+/g,' ').trim();
   const titles=[...document.querySelectorAll('h2,h3,h4,h5,legend,[role="heading"],div,span')]
     .filter(visible).filter(e=>/^Education\\s+\\d+$/i.test(tidy(e.innerText)));
   const unique=[];
   for(const t of titles){
     if(unique.some(x=>x.contains(t)))continue;
     unique.push(t);
   }
   const result=[];
   for(const h of unique){
     let parent=null;
     for(let p=h.parentElement,level=0;p&&level<10;p=p.parentElement,level++){
       const fields=[...p.querySelectorAll('input')].filter(visible)
         .filter(e=>[...(e.labels||[])].some(l=>/^School or University\\s*\\*?$/i.test(tidy(l.innerText))));
       if(fields.length===1){parent=p;break;}
       if(fields.length>1)break;
     }
     if(!parent)continue;
     const number=Number(tidy(h.innerText).match(/\\d+/)?.[0]);
     const key='education-'+number;
     parent.setAttribute('data-jobagent-education-card',key);
     const labels=[...parent.querySelectorAll('input')].filter(visible)
       .map(e=>({labels:[...(e.labels||[])].map(l=>tidy(l.innerText)),filled:!!tidy(e.value)}));
     const degree=[...parent.querySelectorAll('button')].filter(visible)
       .filter(b=>[...(b.labels||[])].some(l=>/^Degree\\s*\\*?$/i.test(tidy(l.innerText))) ||
         /^(Masters-Science|Select One)$/i.test(tidy(b.innerText)));
     result.push({number,key,labels,degreeText:degree.map(b=>tidy(b.innerText)).slice(0,3)});
   }
   return result;
 });
 results.cards=cards;
 if(cards.length!==educations.length || new Set(cards.map(c=>c.number)).size!==educations.length){
   results.unresolved.push({reason:'Education 1/2 containers not uniquely detected',cards});
 }else{
   for(const [index,record] of educations.entries()){
     const card=cards.find(c=>c.number===index+1);
     if(!card){results.unresolved.push({education:index+1,reason:'Education card missing'});continue;}
     const root=page.locator('[data-jobagent-education-card="'+card.key+'"]');
     for(const [label,value] of [
       ['School or University',record.school||record.institution||record.university],
       ['Field of Study',record.fieldOfStudy||record.field_of_study||record.major]
     ]){
       if(!value){results.unresolved.push({education:index+1,field:label,reason:'No explicit audited CV value'});continue;}
       const fields=root.locator('input').filter({visible:true});
       const candidates=[];
       for(let j=0;j<await fields.count();j++){
         const element=fields.nth(j);
         const match=await element.evaluate((e,requested)=>[...(e.labels||[])]
           .some(l=>l.innerText.trim().replace(/\\*$/,'').trim().toLowerCase()===requested.toLowerCase()),label);
         if(match)candidates.push(element);
       }
       if(candidates.length!==1){results.unresolved.push({education:index+1,field:label,reason:'Card field not unique'});continue;}
       const input=candidates[0],before=await input.inputValue();
       if(before.trim()&&norm(before)!==norm(value)){
         results.unresolved.push({education:index+1,field:label,reason:'Conflicting existing value preserved'});continue;
       }
       if(!before.trim())await input.fill(String(value),{timeout:5000});
       const retained=await input.inputValue();
       if(norm(retained)===norm(value))results.filled.push({education:index+1,field:label});
       else results.unresolved.push({education:index+1,field:label,reason:'Field value not retained'});
     }
     results.unresolved.push({education:index+1,field:'Degree',reason:'Dropdown requires verified degree-option mapping',currentOptions:card.degreeText});
   }
 }
 console.log('EDUCATION FILL REVIEW:',JSON.stringify(results));
 return results;
}
module.exports={fillEducation};
