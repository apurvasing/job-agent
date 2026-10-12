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
    const input=[...document.querySelectorAll('input')].find(e=>/type to add skills/i.test(e.getAttribute('placeholder')||'')||[...(e.labels||[])].some(l=>/type to add skills/i.test(l.innerText)));
    if(!input)return false;
    let p=input.parentElement;for(let i=0;i<6&&p;i++,p=p.parentElement){
     const tags=[...p.querySelectorAll('[data-automation-id*="skill"],[role="listitem"],[data-automation-id*="tag"],button')];
     if(tags.some(x=>n(x.innerText)===n(name)))return true;
    }
    return false;
   },skill);
   if(present){results.alreadyPresent.push(skill);continue;}
   await input.fill(skill,{timeout:4000});
   // Workday suggestions arrive asynchronously. Poll the live popup instead
   // of racing it with a fixed 350 ms sleep.
   let target=0,diagnostic=null;
   for(let attempt=0;attempt<16;attempt++){
     diagnostic=await page.evaluate(name=>{
       const n=x=>String(x||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
       const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
       document.querySelectorAll('[data-jobagent-skill-match]').forEach(e=>e.removeAttribute('data-jobagent-skill-match'));
       const selectors='[role="option"],[data-automation-id*="promptOption"],[data-automation-id*="suggestion"],[role="listbox"] li,[data-automation-id*="searchResult"],[data-automation-id*="menuItem"]';
       const items=[...document.querySelectorAll(selectors)].filter(visible);
       const exact=items.filter(e=>n(e.innerText||e.getAttribute('aria-label'))===n(name));
       if(exact.length===1)exact[0].setAttribute('data-jobagent-skill-match','1');
       return {count:exact.length,visibleSuggestions:items.map(e=>(e.innerText||e.getAttribute('aria-label')||'').trim().slice(0,80)).filter(Boolean).slice(0,10)};
     },skill);
     target=diagnostic.count;
     if(target===1||target>1)break;
     await page.waitForTimeout(350);
   }
   if(target!==1){await input.fill('').catch(()=>{});results.unresolved.push({skill,reason:'No unique exact Workday suggestion after waiting',diagnostic});continue;}
   const option=page.locator('[data-jobagent-skill-match="1"]');
   await option.click({timeout:4000});
   await page.waitForTimeout(250);
   // Selection must clear the search field or materialize an exact skill chip.
   const verified=await page.evaluate(name=>{
    const n=x=>String(x||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
    const controls=[...document.querySelectorAll('[data-automation-id*="skill"],[data-automation-id*="tag"],[role="listitem"]')];
    return controls.some(e=>n(e.innerText)===n(name));
   },skill);
   if(verified){results.added.push(skill);console.log('SKILL VERIFIED:',skill);}
   else results.unresolved.push({skill,reason:'Suggestion clicked but selected chip not verified'});
  }catch(e){results.unresolved.push({skill,reason:String(e.message||e).split('\n')[0]});}
 }
 console.log('SKILLS SELECTION RESULTS:',JSON.stringify(results));
 return results;
}
module.exports={selectSkills};
