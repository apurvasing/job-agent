'use strict';
// Conservative Workday Skills entry; never invent skills or disturb filled cards.
const fs=require('node:fs'),path=require('node:path');
const norm=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
async function fillSkills(page,prepared){
 if(!prepared?.work||!Array.isArray(prepared.cv?.coreSkills))return {status:'blocked',reason:'Audited skills unavailable'};
 const master=fs.readFileSync(path.join(prepared.work,'master_cv.txt'),'utf8');
 // Skills are often grouped as "SQL | Analytics | A/B Testing".
 // Split only explicit separators; verify every term against master CV.
 const tokens=prepared.cv.coreSkills.flatMap(s=>typeof s==='string'?s.split(/\s*[|;,]\s*/):[])
   .map(s=>s.trim()).filter(s=>s.length>=3);
 const verified=[...new Map(tokens.filter(s=>norm(master).includes(norm(s)))
   .map(s=>[norm(s),s])).values()].slice(0,30);
 const remaining=[],added=[];
 let manualHandoffs=0;
 if(!verified.length)return {status:'blocked',reason:'No verbatim master-CV skills safely match'};
 for(const skill of verified){
  const state=await page.evaluate(()=>{
   const vis=e=>!!e.getClientRects().length;
   const controls=[...document.querySelectorAll('input')].filter(vis).filter(e=>
     /type to add skills/i.test([e.getAttribute('placeholder'),e.getAttribute('aria-label'),...[...(e.labels||[])].map(l=>l.innerText)].join(' ')));
   document.querySelectorAll('[data-jobagent-skill-input]').forEach(e=>e.removeAttribute('data-jobagent-skill-input'));
   if(controls.length===1)controls[0].setAttribute('data-jobagent-skill-input','1');
   return {count:controls.length};
  });
  if(state.count!==1){remaining.push({skill,reason:'Skills input not unique'});break;}
  const input=page.locator('[data-jobagent-skill-input="1"]');
  const known=await page.evaluate(s=>[...document.querySelectorAll('body *')].some(e=>
    e.children.length===0&&e.getClientRects().length&&e.innerText?.trim().toLowerCase()===s.toLowerCase()),skill);
  if(known)continue;
  try{
   await input.click({timeout:4500});
   await input.pressSequentially(skill,{delay:95,timeout:12000});
   await page.waitForTimeout(450);
   // Workday skills are catalog entries; require a unique exact dropdown option.
   const matches=await page.evaluate(s=>{
    const n=v=>String(v||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
    const visible=e=>!!e.getClientRects().length;
    document.querySelectorAll('[data-jobagent-skill-option]').forEach(e=>e.removeAttribute('data-jobagent-skill-option'));
    const choices=[...document.querySelectorAll('[role="option"],[data-automation-id*="promptOption"],li[role="button"]')]
      .filter(visible).filter(e=>n(e.innerText)===n(s));
    if(choices.length===1)choices[0].setAttribute('data-jobagent-skill-option','1');
    return choices.length;
   },skill);
   if(matches===1){
    await page.locator('[data-jobagent-skill-option="1"]').click({timeout:4500});
    await page.waitForTimeout(450);
    added.push(skill);
   }else{
    const suggestions=await page.evaluate(()=>[...document.querySelectorAll('[role="option"],[data-automation-id*="promptOption"],li[role="button"]')]
      .filter(e=>e.getClientRects().length).map(e=>(e.innerText||'').trim()).filter(Boolean).slice(0,8));
    remaining.push({skill,reason:matches?'Ambiguous catalog matches':'No exact catalog match',suggestions});
    await input.press('Escape').catch(()=>{});
    await input.fill('').catch(()=>{});
    continue;
   }
  }catch(e){remaining.push({skill,reason:String(e.message||e).split('\n')[0]});break;}
 }
 if(!added.length && process.stdin.isTTY && manualHandoffs<1){
  const readline=require('node:readline/promises');
  const rl=readline.createInterface({input:process.stdin,output:process.stdout});
  try{
   console.log('WORKDAY SKILLS HANDOFF: No exact skill catalog matches were confirmed. Add supported skills manually in Chrome.');
   console.log('Suggested verified skills:',verified.slice(0,12).join(' | '));
   const response=await rl.question('After adding skills in Chrome, press ENTER to resume (or type stop): ');
   if(!/^(stop|quit|exit)$/i.test(response.trim()))manualHandoffs++;
  }finally{rl.close();}
 }
 return {status:remaining.length?'partial':'filled',added,remaining,manualHandoff:manualHandoffs>0,submitted:false};
}
module.exports={fillSkills};
