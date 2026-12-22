'use strict';
const fs=require('node:fs'),path=require('node:path');
const {parseDateRange,mapWorkForm}=require('./workday-workfill');
const {chooseMonthYear}=require('./workday-date-controls');
const normalize=s=>String(s||'').replace(/\s+/g,' ').trim().toLowerCase();
async function fillFirstRecord(page,prepared){
 const cv=prepared.cv,work=prepared.work;
 if(!work||!Array.isArray(cv.experience)||!cv.experience.length)
   return {status:'blocked',reason:'No per-job audited employment source'};
 const master=fs.readFileSync(path.join(work,'master_cv.txt'),'utf8');
 const record=cv.experience[0];
 if(!['company','title','dates'].every(k=>typeof record[k]==='string'&&record[k].trim()))
   return {status:'blocked',reason:'Incomplete audited first employment record'};
 if(!['company','title','dates'].every(k=>normalize(master).includes(normalize(record[k]))))
   return {status:'blocked',reason:'First job employer/title/dates not exact in master CV; reconcile before entry'};
 const dates=parseDateRange(record.dates);
 if(!dates)return {status:'blocked',reason:'Unparseable date range'};
 // Workday's two Add controls share identical names. Find exactly one under
 // Work Experience rather than assuming that the first Add is employment.
 const discovery=await page.evaluate(()=>{
   const vis=e=>!!e.getClientRects().length;
   const t=e=>String(e.innerText||'').replace(/\s+/g,' ').trim();
   const headings=[...document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"],legend')]
     .filter(vis).filter(e=>/^(Work Experience|Education|Resume\/CV)$/i.test(t(e)));
   const adds=[...document.querySelectorAll('button,[role="button"]')]
     .filter(vis).filter(e=>/^Add$/i.test(t(e)));
   const matches=adds.filter(b=>{
     const h=headings.filter(e=>!!(e.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING)).at(-1);
     return h&&/^Work Experience$/i.test(t(h));
   });
   document.querySelectorAll('[data-jobagent-generic-work-add]').forEach(e=>e.removeAttribute('data-jobagent-generic-work-add'));
   if(matches.length===1)matches[0].setAttribute('data-jobagent-generic-work-add','yes');
   const open=[...document.querySelectorAll('input')].filter(vis).filter(e=>
     [...(e.labels||[])].some(l=>/^Job Title\s*\*?$/i.test(t(l))));
   return {matches:matches.length,open:open.length};
 });
 if(discovery.open>1)return {status:'blocked',reason:'Multiple existing Work Experience editors; cannot identify record'};
 if(discovery.open===0){
   if(discovery.matches!==1)return {status:'blocked',reason:'Work Experience Add not uniquely identified',discovery};
   try{
     await page.locator('[data-jobagent-generic-work-add="yes"]').click({timeout:6000});
   }catch(e){
     if(!process.stdin.isTTY)return {status:'partial',reason:'Work Experience Add could not be clicked; manual handoff requires interactive Terminal'};
     const readline=require('node:readline/promises');
     const rl=readline.createInterface({input:process.stdin,output:process.stdout});
     try{
       console.log('WORKDAY HUMAN HANDOFF: Click Add under Work Experience in Chrome. Do not click Submit.');
       const answer=await rl.question('When the blank Job Title editor is visible, press ENTER to resume (or type stop): ');
       if(/^(stop|quit|exit)$/i.test(answer.trim()))return {status:'partial',reason:'Manual Add handoff declined'};
     }finally{rl.close();}
   }
   await page.waitForTimeout(300);
 }
 // Workday mounts editor controls asynchronously after Add. Wait for the
 // actual labelled input rather than assuming 300ms is enough.
 try{
   await page.waitForFunction(()=>[...document.querySelectorAll('input')].some(e=>
     e.getClientRects().length && [...(e.labels||[])].some(l=>
       /^Job Title\s*\*?$/i.test((l.innerText||'').trim()))),null,{timeout:12000});
 }catch{
   return {status:'partial',reason:'Workday did not render a labelled Job Title input within 12s',
     diagnostic:await page.evaluate(()=>({
       visibleInputs:[...document.querySelectorAll('input')].filter(e=>e.getClientRects().length).length,
       headings:[...document.querySelectorAll('h2,h3,h4')].filter(e=>e.getClientRects().length).map(e=>e.innerText.trim()).slice(0,12)
     }))};
 }
 const fields=await mapWorkForm(page,false);
 for(const name of ['Job Title','Company','Role Description','I currently work here'])
   if(fields[name]?.count!==1)return {status:'partial',reason:'Opened work editor but '+name+' field not unique',fields};
 const set=async(name,value)=>{
   const key='[data-jobagent-work-'+name.toLowerCase().replace(/[^a-z]+/g,'-')+']';
   const el=page.locator(key);
   const existing=await el.inputValue();
   if(normalize(existing)&&normalize(existing)!==normalize(value))throw Error(name+' contains conflicting value');
   if(!normalize(existing))await el.fill(value);
   if(normalize(await el.inputValue())!==normalize(value))throw Error(name+' failed verification');
 };
 try{
   await set('Job Title',record.title);
   await set('Company',record.company);
   const description=(record.bullets||[]).join('\n').trim();
   if(description)await set('Role Description',description);
   const location=typeof record.location==='string'?record.location:
     typeof record.workLocation==='string'?record.workLocation:'';
   if(location&&normalize(master).includes(normalize(location))&&fields.Location?.count===1)
     await set('Location',location);
   const current=page.locator('[data-jobagent-work-i-currently-work-here]');
   await current.setChecked(dates.current);
   if((await current.isChecked())!==dates.current)throw Error('Current employment not retained');
   await mapWorkForm(page,false);
   const start=await chooseMonthYear(page,'start',dates.start);
   const end=dates.current?{done:true}:await chooseMonthYear(page,'end',dates.end);
   return {status:start.done&&end.done?'filled':'partial',
     employer:record.company,position:record.title,dates:record.dates,
     dateVerification:{start:start.done,end:end.done},submitted:false};
 }catch(e){return {status:'partial',reason:String(e.message||e),submitted:false};}
}
module.exports={fillFirstRecord};
