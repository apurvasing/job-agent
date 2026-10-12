'use strict';
// Add only skills explicitly supported by audited CV and uniquely suggested by Workday.
const norm=x=>String(x||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
async function selectSkills(page,candidates){
 const results={added:[],alreadyPresent:[],unresolved:[]};
 for(const skill of candidates){
  try{
   const input=page.locator('input[placeholder="Type to Add Skills"],input[aria-label="Type to Add Skills"]');
   if(await input.count()!==1 || !await input.isVisible())throw Error('Skills input not unique or visible');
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
   await page.waitForTimeout(350);
   const target=await page.evaluate(name=>{
    const n=x=>String(x||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
    const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
    const items=[...document.querySelectorAll('[role="option"],[data-automation-id*="promptOption"],[data-automation-id*="suggestion"],[role="listbox"] li')].filter(visible);
    const exact=items.filter(e=>n(e.innerText)===n(name));
    if(exact.length===1)exact[0].setAttribute('data-jobagent-skill-match','1');
    return exact.length;
   },skill);
   if(target!==1){await input.fill('').catch(()=>{});results.unresolved.push({skill,reason:'No unique exact Workday suggestion'});continue;}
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
