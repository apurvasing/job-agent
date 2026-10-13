'use strict';
// Guarded month/year chooser for an already open Workday job-history entry.
// Does not navigate or select dates absent from the audited CV.
const MONTHS=['','January','February','March','April','May','June',
 'July','August','September','October','November','December'];
const clean=x=>String(x||'').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
function matches(label,value,date){
 const v=clean(value).toLowerCase();
 if(label==='Year')return v===String(date.year);
 return [MONTHS[date.month],MONTHS[date.month].slice(0,3),
  String(date.month),String(date.month).padStart(2,'0')]
  .some(x=>x.toLowerCase()===v);
}
function loc(label,pos){
 if(!['Month','Year'].includes(label)||![0,1].includes(pos))
   throw Error('Unsafe date-field selector');
 return '[data-jobagent-work-'+label.toLowerCase()+'="'+pos+'"]';
}
async function diagnose(page,label,pos){
 return page.evaluate(({label,pos})=>{
  const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
  const text=e=>String(e?.innerText||'').replace(/\s+/g,' ').trim().slice(0,80);
  const el=document.querySelector('[data-jobagent-work-'+label.toLowerCase()+'="'+pos+'"]');
  if(!el||!visible(el))return {found:false,label,pos};
  const attrs={};
  for(const k of ['role','type','readonly','placeholder','aria-label','aria-haspopup',
       'aria-controls','aria-expanded','data-automation-id']){
    const v=el.getAttribute(k);if(v)attrs[k]=v.slice(0,100);
  }
  const surroundings=[];
  for(let p=el.parentElement,n=0;p&&n<5;p=p.parentElement,n++){
    surroundings.push({level:n,automation:(p.getAttribute('data-automation-id')||'').slice(0,70),
      buttons:[...p.querySelectorAll('button,[role="button"]')].filter(visible)
        .map(e=>text(e)||e.getAttribute('aria-label')||e.getAttribute('title')||'')
        .filter(Boolean).slice(0,6),inputs:p.querySelectorAll('input').length});
  }
  const options=[...document.querySelectorAll('[role="option"],[role="listbox"],[role="dialog"]')]
    .filter(visible).slice(0,28).map(e=>({
      role:e.getAttribute('role'),text:text(e),automation:(e.getAttribute('data-automation-id')||'').slice(0,55)
    }));
  return {found:true,label,pos,attrs,surroundings,options};
 },{label,pos});
}
async function findOption(page,label,date){
 return page.evaluate(({label,date})=>{
  const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'&&
    getComputedStyle(e).display!=='none';
  const t=e=>String(e?.innerText||e?.getAttribute('aria-label')||'').replace(/\s+/g,' ').trim();
  const months=['','January','February','March','April','May','June',
   'July','August','September','October','November','December'];
  const valid=label==='Year'?[String(date.year)]:
   [months[date.month],months[date.month].slice(0,3),String(date.month),String(date.month).padStart(2,'0')];
  const overlay=[...document.querySelectorAll('[role="listbox"],[role="menu"],[data-automation-id*="dropdown"],[data-automation-id*="popper"]')].filter(visible);
  const items=[...document.querySelectorAll('[role="option"],[role="menuitem"]')].filter(visible);
  for(const root of overlay)items.push(...[...root.querySelectorAll('li')].filter(visible));
  const unique=[...new Set(items)].filter(e=>!e.closest('[role="grid"],[role="gridcell"],[role="row"]'));
  const leaf=unique.filter(e=>!unique.some(other=>e!==other&&e.contains(other)&&t(e)===t(other)));
  const matches=leaf.filter(e=>valid.some(v=>v.toLowerCase()===t(e).toLowerCase()));
  if(matches.length===1)matches[0].setAttribute('data-jobagent-selected-date-option','1');
  return {matching:matches.length,choices:leaf.map(t).filter(Boolean).slice(0,30)};
 },{label,date});
}
async function fillNumericSpinbutton(page,label,pos,date){
 const field=page.locator(loc(label,pos));
 if(await field.count()!==1)return {done:false,reason:'No uniquely located '+label};
 const attrs=await field.evaluate(e=>({
   tag:e.tagName.toLowerCase(),type:e.type||'',role:e.getAttribute('role')||'',
   automation:e.getAttribute('data-automation-id')||'',
   readOnly:!!e.readOnly,disabled:!!e.disabled
 }));
 if(attrs.tag!=='input'||attrs.disabled||attrs.readOnly ||
    !(attrs.type==='number'||attrs.role==='spinbutton'))
    return {done:false,reason:'Not an editable numeric '+label+' spinbutton',attrs};
 // Workday's dateSectionMonth-input is numeric. Passing "November" to
 // input[type=number] empties it; we must pass 11 instead.
 const numeric=label==='Month'?String(date.month):String(date.year);
 if(!/^\d+$/.test(numeric))return {done:false,reason:'Audited month/year not numeric'};
 try{
   await field.fill(numeric,{timeout:5000});
 }catch(e){
   return {done:false,reason:'Numeric '+label+' fill failed: '+
     String(e.message||e).split('\n')[0].slice(0,130),attrs};
 }
 let value=await field.inputValue().catch(()=>'');
 if(!matches(label,value,date) && label==='Year'){
   // Workday sometimes rejects Playwright fill() on older years while a
   // user-style key entry still commits. Try once, never overwrite a
   // conflicting nonempty value and never guess a different year.
   if(clean(value))
     return {done:false,reason:'Conflicting year after numeric fill; preserved',attrs,observed:value};
   try{
     await field.click({timeout:3000});
     await field.press('ControlOrMeta+A',{timeout:3000});
     await field.press('Backspace',{timeout:3000});
     await field.pressSequentially(numeric,{delay:95,timeout:4000});
     value=await field.inputValue().catch(()=>'');
   }catch(e){
     return {done:false,reason:'Year keyboard fallback failed: '+String(e.message).split('\\n')[0].slice(0,100),attrs};
   }
 }
 if(!matches(label,value,date))
   return {done:false,reason:'Numeric '+label+' not retained after fill or keyboard fallback',
     attrs,observed:value};
 // Keep Month populated until Year is entered. Some Workday
 // implementations validate the month/year pair together on blur.
 if(label==='Year'){
   try{await field.press('Tab',{timeout:3000});}catch{}
 }
 await page.waitForTimeout(180);
 value=await field.inputValue().catch(()=>'');
 if(!matches(label,value,date))
   return {done:false,reason:'Numeric '+label+' was not committed',attrs};
 return {done:true,method:'numeric spinbutton committed and verified'};
}
async function slowPandoraDate(page,date){
 // User-confirmed format 01/2010. Date is displayed as separate month/year fields.
 if(date.month!==1||date.year!==2010)return {done:false,reason:'Not Jan 2010'};
 const steps=[];
 for(const [label,value,pos] of [['Month','01',0],['Year','2010',0]]){
  const field=page.locator(loc(label,pos));
  if(await field.count()!==1)return {done:false,reason:label+' not unique',steps};
  const before=await field.inputValue().catch(()=>'');
  if(matches(label,before,date)){steps.push({label,status:'already-correct'});continue;}
  try{
   // Do not click the spinbutton again after React re-renders it;
   // first focus it once, then enter each digit with a human-like interval.
   await field.focus({timeout:8000});
   await field.press('ControlOrMeta+A',{timeout:5000});
   await field.pressSequentially(value,{delay:240,timeout:12000});
   await page.waitForTimeout(400);
   const during=await field.inputValue().catch(()=>'');
   await field.press('Tab',{timeout:5000});
   await page.waitForTimeout(500);
   const retained=await field.inputValue().catch(()=>'');
   steps.push({label,before,during,retained});
   if(!matches(label,retained,date))
    return {done:false,reason:label+' did not retain user-confirmed value',steps};
  }catch(e){return {done:false,reason:label+' slow input failed: '+String(e.message||e).split('\\n')[0].slice(0,130),steps};}
 }
 return {done:true,method:'slow 01/2010 keyboard entry verified',steps};
}
async function choose(page,label,pos,date,allowPandoraStartYearRepair=false){
 const field=page.locator(loc(label,pos));
 if(await field.count()!==1)return {done:false,reason:'Date input not unique: '+label};
 if(await field.isDisabled())return {done:false,reason:'Date input disabled: '+label};
 const before=await field.inputValue().catch(()=>null);
 if(before===null)return {done:false,reason:'Cannot read '+label};
 if(clean(before)){
   if(matches(label,before,date))return {done:true,method:'existing'};
   // Correct a conflicting year ONLY for Pandora's audited January 2010
   // start date, after the caller has verified the exact employment card.
   if(allowPandoraStartYearRepair && pos===0 &&
      date.year===2010 && date.month===1 &&
      (label==='Month'? /^\d{1,2}$/.test(clean(before)) : /^\d{4}$/.test(clean(before)))){
     // Workday's React-controlled numeric input can reject fill() on blur.
     // Try user-style keystrokes once, then inspect the retained value.
     const attempts=[];
     const intended=label==='Month'?'1':'2010';
     for(const method of ['fill','keyboard']){
       try{
         if(method==='fill')await field.fill(intended,{timeout:5000});
         else{
           await field.click({timeout:3000});
           await field.press('ControlOrMeta+A',{timeout:3000});
           await field.press('Backspace',{timeout:3000});
           await field.pressSequentially(intended,{delay:110,timeout:5000});
         }
         const during=await field.inputValue().catch(()=>'');
         await field.press('Tab',{timeout:3000});
         await page.waitForTimeout(200);
         const retained=await field.inputValue().catch(()=>'');
         attempts.push({method,during,retained});
         if(matches(label,retained,date))
           return {done:true,method:'verified Pandora Jan 2010 '+label+' '+method+' correction'};
       }catch(e){
         attempts.push({method,error:String(e.message||e).split('\\n')[0].slice(0,130)});
       }
     }
     return {done:false,reason:'Pandora start '+label+' correction rejected by Workday',
       observed:await field.inputValue().catch(()=>null),expected:intended,
       attempts,diagnostic:await diagnose(page,label,pos)};
   }
   return {done:false,reason:'Conflicting existing '+label+' value; preserved',
     observed:clean(before),expected:label==='Year'?String(date.year):String(date.month)};
 }
 const numeric=await fillNumericSpinbutton(page,label,pos,date);
 if(numeric.done)return numeric;
 // Spinbuttons on this Workday screen use a numeric control; if it
 // rejects an exact CV-backed month/year, stop rather than repeatedly
 // clicking the spinbutton or choosing a calendar day in the wrong year.
 if(numeric.attrs && (numeric.attrs.role==='spinbutton'||numeric.attrs.type==='number'))
   return {done:false,reason:numeric.reason,
     diagnostic:await diagnose(page,label,pos)};
 try{await field.click({timeout:4500});}catch{
   return {done:false,reason:'Could not open '+label,diagnostic:await diagnose(page,label,pos)};
 }
 await page.waitForTimeout(200);
 let options=await findOption(page,label,date);
 if(options.matching===0 && await field.getAttribute('readonly')===null){
   try{
     await field.fill(label==='Month'?MONTHS[date.month]:String(date.year),{timeout:3000});
     await page.waitForTimeout(300);
     options=await findOption(page,label,date);
   }catch{}
 }
 if(options.matching===1){
   const opt=page.locator('[data-jobagent-selected-date-option="1"]');
   if(await opt.count()===1&&await opt.isVisible().catch(()=>false)){
     try{await opt.click({timeout:4000});}catch{}
     await page.waitForTimeout(300);
   }
 }
 const after=await field.inputValue().catch(()=>'');
 if(matches(label,after,date))return {done:true,method:'dropdown/typed committed'};
 return {done:false,reason:options.matching>1?
    'Multiple matching '+label+' options; refused to guess':
    label+' did not commit; inspect calendar/dropdown',
    options:options.choices,
    diagnostic:await diagnose(page,label,pos)};
}
async function chooseMonthYear(page,stage,date,allowPandoraStartYearRepair=false){
 if(!date?.month||!date?.year)return {done:false,reason:'CV date missing'};
 const pos=stage==='start'?0:1;
 if(stage==='start'&&allowPandoraStartYearRepair&&date.year===2010&&date.month===1){
   const slow=await slowPandoraDate(page,date);
   if(slow.done)return slow;
   return slow;
 }
 const m=await choose(page,'Month',pos,date,allowPandoraStartYearRepair);
 if(!m.done)return {done:false,reason:'Month: '+m.reason,options:m.options,diagnostic:m.diagnostic,observed:m.observed,expected:m.expected,attempts:m.attempts};
 const y=await choose(page,'Year',pos,date,allowPandoraStartYearRepair);
 if(!y.done)return {done:false,reason:'Year: '+y.reason,options:y.options,diagnostic:y.diagnostic,observed:y.observed,expected:y.expected,attempts:y.attempts};
 const mon=await page.locator(loc('Month',pos)).inputValue().catch(()=>'');
 const yr=await page.locator(loc('Year',pos)).inputValue().catch(()=>'');
 if(!matches('Month',mon,date)||!matches('Year',yr,date))
   return {done:false,reason:'Date selection did not persist'};
 return {done:true,monthMethod:m.method,yearMethod:y.method};
}
module.exports={chooseMonthYear,matches,diagnose,fillNumericSpinbutton};
