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
 // Resolve study fields only from explicit qualification wording in the
 // audited CV record. A degree label alone does not establish a specialization.
 const studyFromRecord=record=>{
   const direct=record.fieldOfStudy||record.field_of_study||record.major||
     record.specialization||record.discipline||record.field||record.subject;
   if(typeof direct==='string'&&direct.trim())return direct.trim();
   const joined=[record.degree,record.qualification,record.description,record.details]
     .filter(x=>typeof x==='string').join(' ');
   if(/computer science/i.test(joined))return 'Computer Science';
   if(/global management/i.test(joined))return 'Global Management';
   return null;
 };

 const yearFrom=value=>{
   if(typeof value==='number'&&value>=1950&&value<=2035)return String(value);
   if(typeof value==='string'){
     const m=value.match(/(?:19|20)\d{2}/);
     if(m)return m[0];
   }
   return null;
 };
 const educationYears=record=>{
   const dates=record.dates||record.duration||record.period||'';
   const range=typeof dates==='string'?[...dates.matchAll(/(?:19|20)\d{2}/g)].map(m=>m[0]):[];
   return {
     from:yearFrom(record.startYear||record.start_year||record.fromYear||record.from||record.startDate)||range[0]||null,
     to:yearFrom(record.endYear||record.end_year||record.toYear||record.to||record.endDate||record.graduationYear)||range[1]||null
   };
 };
 const cards=await page.evaluate(()=>{
   const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
   const tidy=v=>String(v||'').replace(/\s+/g,' ').trim();
   const label=e=>[...(e.labels||[])].map(l=>tidy(l.innerText)).join(' ')||tidy(e.getAttribute('aria-label'));
   document.querySelectorAll('[data-jobagent-education-card]').forEach(e=>e.removeAttribute('data-jobagent-education-card'));
   const schools=[...document.querySelectorAll('input')].filter(visible)
     .filter(e=>/^School or University\s*\*?$/i.test(label(e)));
   const studies=[...document.querySelectorAll('input')].filter(visible)
     .filter(e=>/^Field of Study\s*\*?$/i.test(label(e)));
   const degrees=[...document.querySelectorAll('button')].filter(visible)
     .filter(e=>[...(e.labels||[])].some(l=>/^Degree\s*\*?$/i.test(tidy(l.innerText))) ||
       /^(Masters-Science|Select One)$/i.test(tidy(e.innerText)));
   if(schools.length<1||schools.length>2||studies.length!==schools.length||degrees.length!==schools.length)
     return {cards:[],reason:'Education controls must be 1 or 2 complete field groups',
       counts:{schools:schools.length,studies:studies.length,degrees:degrees.length}};
   const cards=[];
   for(let i=0;i<schools.length;i++){
     const school=schools[i],study=studies[i],degree=degrees[i];
     let root=null;
     for(let p=school.parentElement,depth=0;p&&depth<15;p=p.parentElement,depth++){
       if(!p.contains(study)||!p.contains(degree))continue;
       if(schools.filter(e=>p.contains(e)).length!==1)break;
       if(studies.filter(e=>p.contains(e)).length!==1)break;
       if(degrees.filter(e=>p.contains(e)).length!==1)break;
       root=p;break;
     }
     if(!root)return {cards:[],reason:'Cannot isolate education field group',index:i+1};
     root.setAttribute('data-jobagent-education-card','education-'+(i+1));
     cards.push({number:i+1,key:'education-'+(i+1),
       labels:[{label:label(school),filled:!!tidy(school.value)},{label:label(study),filled:!!tidy(study.value)}],
       degreeText:[tidy(degree.innerText)]});
   }
   if(cards.length===2&&cards[0].key===cards[1].key)return {cards:[],reason:'Duplicate card identity'};
   return {cards,reason:null};
 });
 results.cards=cards.cards;
 if(cards.reason)results.unresolved.push({reason:cards.reason,detail:cards});
 if(cards.cards.length<1 || cards.cards.length>educations.length || new Set(cards.cards.map(c=>c.number)).size!==cards.cards.length){
   results.unresolved.push({reason:'Education 1/2 containers not uniquely detected',cards:cards.cards});
 }else{
   for(const [index,record] of educations.entries()){
     if(index>=cards.cards.length){
       results.unresolved.push({education:index+1,reason:'Education card not yet opened; first visible card can be completed independently'});
       continue;
     }
     const card=cards.cards.find(c=>c.number===index+1);
     if(!card){results.unresolved.push({education:index+1,reason:'Education card missing'});continue;}
     const root=page.locator('[data-jobagent-education-card="'+card.key+'"]');
     for(const [label,value] of [
       ['School or University',record.school||record.institution||record.university],
       ['Field of Study',studyFromRecord(record)]
     ]){
       if(!value){results.unresolved.push({education:index+1,field:label,reason:'No explicit audited CV value'});continue;}
       const fields=root.locator('input:visible');
       const candidates=[];
       for(let j=0;j<await fields.count();j++){
         const element=fields.nth(j);
         const match=await element.evaluate((e,requested)=>[...(e.labels||[])]
           .some(l=>l.innerText.trim().replace(/\*$/,'').trim().toLowerCase()===requested.toLowerCase()),label);
         if(match)candidates.push(element);
       }
       if(candidates.length!==1){results.unresolved.push({education:index+1,field:label,reason:'Card field not unique'});continue;}
       const input=candidates[0],before=await input.inputValue();
       if(before.trim()&&norm(before)!==norm(value)){
         results.unresolved.push({education:index+1,field:label,reason:'Conflicting existing value preserved'});continue;
       }
       try{
         if(!before.trim())await input.fill(String(value),{timeout:5000});
       }catch(e){
         results.unresolved.push({education:index+1,field:label,reason:'Input unavailable; other fields will still be attempted',error:String(e.message||e).split('\\n')[0]});
         continue;
       }
       const retained=await input.inputValue();
       if(norm(retained)===norm(value)){
         if(label==='School or University'){
           // A Workday search box displaying typed text is not confirmation
           // that a catalog institution was actually selected.
           const ui=await input.evaluate(e=>({
             searchBox:e.getAttribute('data-automation-id')==='searchBox',
             value:e.value,expanded:e.getAttribute('aria-expanded'),
             invalid:e.getAttribute('aria-invalid')
           }));
           // Workday search inputs need a committed suggestion, not text alone.
           // Enter triggers options in this tenant. Select only ONE exact
           // candidate, never a similar institution.
           let selected=false,options=[];
           // Do not repeatedly reopen a Workday search when the previously
           // entered university is already awaiting catalog resolution.
           if(ui.searchBox && !before.trim()){
             await input.press('Enter',{timeout:2500}).catch(()=>{});
             for(let retry=0;retry<10;retry++){
               const found=await page.evaluate(expected=>{
                 const n=x=>String(x||'').normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
                 const vis=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
                 document.querySelectorAll('[data-jobagent-edu-option]').forEach(e=>e.removeAttribute('data-jobagent-edu-option'));
                 const elements=[...document.querySelectorAll('[role="option"],[data-automation-id*="promptOption"],[data-automation-id*="searchResult"],[data-automation-id*="menuItem"]')].filter(vis);
                 const matches=elements.filter(e=>n(e.innerText||e.getAttribute('aria-label'))===n(expected));
                 const leaves=matches.filter(e=>!matches.some(o=>o!==e&&e.contains(o)));
                 const targets=[...new Set(leaves.map(e=>e.closest('[role="option"],[data-automation-id*="promptOption"],[data-automation-id*="searchResult"],[data-automation-id*="menuItem"]')||e))];
                 if(targets.length===1)targets[0].setAttribute('data-jobagent-edu-option','1');
                 return {count:targets.length,choices:elements.map(e=>(e.innerText||'').trim().slice(0,90)).filter(Boolean).slice(0,8)};
               },value);
               options=found.choices;
               if(found.count===1){
                 try{await page.locator('[data-jobagent-edu-option="1"]').click({timeout:3000});selected=true;}catch{}
                 break;
               }
               if(found.count>1||options.some(x=>/^No Items\\.?$/i.test(x)))break;
               await page.waitForTimeout(250);
             }
           }
           // A clicked suggestion is not proof. Inspect only this
           // Education card for a committed moniker after selection.
           const commitment=await root.evaluate((cardElement,expected)=>{
             const n=x=>String(x||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
             const search=cardElement.querySelector('input[data-automation-id="searchBox"]');
             const monikers=[...cardElement.querySelectorAll(
               '[data-automation-id*="moniker"],[data-automation-id*="selected"],[data-automation-id*="pill"]')]
               .filter(e=>!search?.contains(e));
             return {matched:monikers.some(e=>n(e.innerText)===n(expected)),
               monikerCount:monikers.length,searchValue:search?.value||''};
           },value).catch(()=>({matched:false,reason:'Card changed during selection'}));
           if(commitment.matched){
             results.filled.push({education:index+1,field:label,method:'selected Workday moniker'});
             continue;
           }
           // Report for review until positive selected state is found.
           results.unresolved.push({education:index+1,field:label,
             reason:selected?'Exact university suggestion clicked; persisted selection not verified':
               'University catalog selection unavailable or not confirmed; search text preserved',
             searchBox:ui.searchBox,options,commitment});
         }else results.filled.push({education:index+1,field:label});
       }
       else results.unresolved.push({education:index+1,field:label,reason:'Field value not retained'});
     }
     // Independent education dates: never let school autocomplete failure
     // prevent attempting the other CV-supported inputs.
     const years=educationYears(record);
     const yearInputs=await root.locator('input[aria-label="Year"]:visible').count();
     if(yearInputs!==2){
       results.unresolved.push({education:index+1,field:'Dates',reason:'Start/end year controls not uniquely mapped',yearInputs});
     }else{
       for(const [position,name,target] of [[0,'From',years.from],[1,'To',years.to]]){
         if(!target){results.unresolved.push({education:index+1,field:name+' Year',reason:'No explicit audited year'});continue;}
         try{
           const input=root.locator('input[aria-label="Year"]:visible').nth(position);
           const before=await input.inputValue();
           if(before.trim()&&before.trim()!==target){
             results.unresolved.push({education:index+1,field:name+' Year',reason:'Conflicting year preserved',observed:before,expected:target});continue;
           }
           if(!before.trim()){await input.fill(target,{timeout:4000});await input.press('Tab',{timeout:3000});}
           const retained=await input.inputValue();
           if(retained.trim()===target)results.filled.push({education:index+1,field:name+' Year'});
           else results.unresolved.push({education:index+1,field:name+' Year',reason:'Year not retained',expected:target,observed:retained});
         }catch(e){results.unresolved.push({education:index+1,field:name+' Year',reason:String(e.message||e).split('\\n')[0]});}
       }
     }
     // Inspect the bounded Degree dropdown, but do not choose an unverified
     // equivalence (e.g. Masters-Science is not Global Management).
     let degreeOptions=[];
     try{
       const buttons=root.locator('button:visible');
       const matches=[];
       for(let j=0;j<await buttons.count();j++){
         const candidate=buttons.nth(j);
         const ok=await candidate.evaluate(e=>[...(e.labels||[])]
           .some(l=>/^Degree\\s*\\*?$/i.test(l.innerText.trim())));
         if(ok)matches.push(candidate);
       }
       if(matches.length===1){
         await matches[0].click({timeout:3500});
         await page.waitForTimeout(250);
         degreeOptions=await page.evaluate(()=>{
           const vis=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
           return [...document.querySelectorAll('[role="option"],[role="menuitem"],[data-automation-id*="promptOption"]')]
             .filter(vis).map(e=>(e.innerText||'').trim()).filter(Boolean).slice(0,50);
         });
         await matches[0].press('Escape').catch(()=>{});
       }
     }catch(e){degreeOptions=[String(e.message||e).split('\\n')[0]];}
     results.unresolved.push({education:index+1,field:'Degree',reason:'Dropdown needs verified qualification match; current selection preserved',
       cvDegree:record.degree||record.qualification||null,currentOptions:card.degreeText,availableOptions:degreeOptions});
   }
 }
 console.log('EDUCATION FILL REVIEW:',JSON.stringify(results));
 console.log('EDUCATION NEXT ACTIONS:',JSON.stringify(results.unresolved));
 return results;
}
module.exports={fillEducation};
