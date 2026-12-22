'use strict';
// Add only skills explicitly supported by audited CV and uniquely suggested by Workday.
const norm=x=>String(x||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
async function locateSkillsInput(page){
 const result=await page.evaluate(()=>{
  const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
  const trim=v=>String(v||'').replace(/\s+/g,' ').trim();
  const matchesLabel=e=>{
   const texts=[e.getAttribute('placeholder'),e.getAttribute('aria-label'),
    ...[...(e.labels||[])].map(l=>l.innerText)];
   for(let p=e.parentElement,n=0;p&&n<4;p=p.parentElement,n++){
    const labs=[...p.querySelectorAll('label')].filter(visible);
    if(labs.length===1 && p.querySelectorAll('input,textarea').length===1)
      texts.push(labs[0].innerText);
  }
   return texts.some(t=>/^type to add skills\s*\*?$/i.test(trim(t)));
  };
  document.querySelectorAll('[data-jobagent-skills-input]').forEach(e=>e.removeAttribute('data-jobagent-skills-input'));
  const items=[...document.querySelectorAll('input:not([type="hidden"]),textarea')].filter(visible);
  const hits=items.filter(matchesLabel);
  if(hits.length===1)hits[0].setAttribute('data-jobagent-skills-input','1');
  return {count:hits.length,visibleInputs:items.map(e=>({
   type:e.type||e.tagName.toLowerCase(),placeholder:trim(e.placeholder).slice(0,75),
   ariaLabel:trim(e.getAttribute('aria-label')).slice(0,75),
   labels:[...(e.labels||[])].map(l=>trim(l.innerText).slice(0,75))
  })).slice(-12)};
 });
 return result;
}
async function selectSkills(page,candidates){
 const results={added:[],alreadyPresent:[],unresolved:[]};
 const mapped=await locateSkillsInput(page);
 if(mapped.count!==1){
   results.unresolved.push({reason:'Skills input identification failed',diagnostic:mapped});
   console.log('SKILLS SELECTION RESULTS:',JSON.stringify(results));
   return results;
 }
 for(const skill of candidates){
  try{
   const input=page.locator('[data-jobagent-skills-input="1"]');
   if(await input.count()!==1 || !await input.isVisible()){
    const remapped=await locateSkillsInput(page);
    if(remapped.count!==1)throw Error('Skills input changed: '+JSON.stringify(remapped));
   }
   const present=await page.evaluate(name=>{
     const n=x=>String(x||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
     const e=document.querySelector('[data-jobagent-skills-input="1"]');
     const root=e?.closest('[data-automation-id="multiSelectContainer"]');
     if(!root)return false;
     const search=e.closest('[data-automation-id="monikerSearchBox"]');
     const selections=[...root.querySelectorAll('[data-automation-id*="moniker"],[data-automation-id*="selected"],[data-automation-id*="pill"],[data-automation-id*="tag"]')]
       .filter(x=>!search?.contains(x));
     // Workday selections may instead be bare text in multiselectInputContainer.
     const text=(root.querySelector('[data-automation-id="multiselectInputContainer"]')||root).innerText||'';
     const tokens=text.split(/\\n+/).map(n).filter(Boolean);
     return selections.some(x=>n(x.innerText)===n(name)) || tokens.includes(n(name));
   },skill);
   if(present){results.alreadyPresent.push(skill);continue;}
   await input.fill(skill,{timeout:4000});
   // Verified manually on this Workday tenant: pressing Enter after typing
   // triggers the skill options. Do this BEFORE polling the suggestions.
   await input.press('Enter',{timeout:3000});
   await page.waitForTimeout(250);
   // Workday suggestions arrive asynchronously. Poll the live popup instead
   // of racing it with a fixed 350 ms sleep.
   let target=0,diagnostic=null,noItemsSeen=0;
   for(let attempt=0;attempt<16;attempt++){
     diagnostic=await page.evaluate(name=>{
       const n=x=>String(x||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
       const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
       document.querySelectorAll('[data-jobagent-skill-match]').forEach(e=>e.removeAttribute('data-jobagent-skill-match'));
       const selectors='[role="option"],[data-automation-id*="promptOption"],[data-automation-id*="suggestion"],[role="listbox"] li,[data-automation-id*="searchResult"],[data-automation-id*="menuItem"]';
       const items=[...document.querySelectorAll(selectors)].filter(visible);
       const exact=items.filter(e=>n(e.innerText||e.getAttribute('aria-label'))===n(name));
       // Workday nests several selector elements with the same text inside
       // ONE suggestion. Collapse ancestor/descendant duplicates, but never
       // collapse separate sibling options with identical text.
       const leaves=exact.filter(e=>!exact.some(other=>other!==e&&e.contains(other)));
       const targets=[];
       for(const leaf of leaves){
         const option=leaf.closest('[role="option"],[data-automation-id*="promptOption"],[data-automation-id*="searchResult"],[data-automation-id*="menuItem"],li')||leaf;
         if(!targets.some(e=>e===option))targets.push(option);
       }
       if(targets.length===1)targets[0].setAttribute('data-jobagent-skill-match','1');
       return {count:targets.length,rawMatches:exact.length,visibleSuggestions:items.map(e=>(e.innerText||e.getAttribute('aria-label')||'').trim().slice(0,80)).filter(Boolean).slice(0,10)};
     },skill);
     target=diagnostic.count;
     if(target===1||target>1)break;
     noItemsSeen=(diagnostic.visibleSuggestions||[]).some(x=>/^No Items\.?$/i.test(x))?noItemsSeen+1:0;
     if(noItemsSeen>=3)break;
     await page.waitForTimeout(350);
   }
   if(target!==1){
     // Workday sometimes allows a typed custom skill with Enter even when its
     // autocomplete has no matching catalog item. Probe this behavior ONCE;
     // never assume Enter means the skill was selected.
     const noItems=(diagnostic?.visibleSuggestions||[]).some(x=>/^No Items\\.?$/i.test(x));
     if(noItems && !results.customEntryProbed){
       results.customEntryProbed=true;
       const before=await page.evaluate(name=>{
         const n=x=>String(x||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
         const e=document.querySelector('[data-jobagent-skills-input="1"]');
         if(!e)return 0;
         let p=e;for(let i=0;i<5&&p;i++,p=p.parentElement){
           const chips=[...p.querySelectorAll('button,[role="listitem"],[data-automation-id*="selected"],[data-automation-id*="pill"],[data-automation-id*="tag"]')];
           const count=chips.filter(c=>n(c.innerText||c.getAttribute('aria-label'))===n(name)).length;
           if(count)return count;
         }
         return 0;
       },skill);
       await input.press('Enter',{timeout:3000}).catch(()=>{});
       await page.waitForTimeout(400);
       const after=await page.evaluate(name=>{
         const n=x=>String(x||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
         const e=document.querySelector('[data-jobagent-skills-input="1"]');
         if(!e)return {count:0,value:null};
         let count=0;let p=e;
         for(let i=0;i<5&&p;i++,p=p.parentElement){
           const chips=[...p.querySelectorAll('button,[role="listitem"],[data-automation-id*="selected"],[data-automation-id*="pill"],[data-automation-id*="tag"]')];
           count=Math.max(count,chips.filter(c=>n(c.innerText||c.getAttribute('aria-label'))===n(name)).length);
         }
         return {count,value:e.value};
       },skill);
       if(after.count>before && !after.value?.trim()){
         results.added.push(skill);
         console.log('SKILL VERIFIED (Enter):',skill);
         continue;
       }
       results.unresolved.push({skill,reason:'Workday shows No Items; Enter did not create a verifiable skill chip',diagnostic,after});
       console.log('SKILLS: No Items/custom Enter was not verified; skipping further custom-entry probes.');
     }else results.unresolved.push({skill,reason:noItems?'Workday catalog returned No Items':'No unique exact Workday suggestion',diagnostic});
     await input.fill('').catch(()=>{});
     continue;
   }
   const option=page.locator('[data-jobagent-skill-match="1"]');
   await option.click({timeout:4000});
   let verification=null;
   for(let attempt=0;attempt<8;attempt++){
     verification=await page.evaluate(name=>{
       const n=x=>String(x||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
       const input=document.querySelector('[data-jobagent-skills-input="1"]');
       const root=input?.closest('[data-automation-id="multiSelectContainer"]');
       if(!root)return {verified:false,reason:'multiSelectContainer missing'};
       const region=root.querySelector('[data-automation-id="multiselectInputContainer"]')||root;
       const tokens=(region.innerText||'').split(/\\n+/).map(n).filter(Boolean);
       const selected=tokens.includes(n(name)) && !n(input.value);
       return {verified:selected,selectedCount:tokens.length,searchValue:input.value,
         selectedNames:tokens.filter(x=>x!=='expanded').slice(0,40)};
     },skill);
     if(verification.verified)break;
     await page.waitForTimeout(250);
   }
   if(verification?.verified){results.added.push(skill);console.log('SKILL VERIFIED:',skill);}
   else {
     const state=await page.evaluate(()=>{
       const input=document.querySelector('[data-jobagent-skills-input="1"]');
       const vis=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
       let p=input,levels=[];
       for(let i=0;p&&i<7;i++,p=p.parentElement){
         const buttons=[...p.querySelectorAll('button')].filter(vis)
           .map(e=>({text:(e.innerText||'').trim().slice(0,70),aria:e.getAttribute('aria-label')||'',auto:e.getAttribute('data-automation-id')||''})).slice(0,12);
         levels.push({depth:i,automation:p.getAttribute('data-automation-id')||'',
           text:(p.innerText||'').trim().slice(0,500),buttons});
       }
       return levels;
     });
     results.unresolved.push({skill,reason:'Suggestion clicked but selected chip not verified',verification,
       sectionDiagnostic:results.sectionDiagnostic?undefined:state});
     results.sectionDiagnostic=true;
     // Stop after first uncertain click: repeating all 32 risks duplicate
     // entries when Workday's selected-chip layout is unknown.
     console.log('SKILLS UNVERIFIED: stopped after first click for DOM review.');
     break;
   }
  }catch(e){results.unresolved.push({skill,reason:String(e.message||e).split('\n')[0]});}
 }
 console.log('SKILLS SELECTION RESULTS:',JSON.stringify(results));
 return results;
}
module.exports={selectSkills};
