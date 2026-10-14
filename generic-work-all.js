'use strict';
// Resume Workday work cards by verified company/title. No navigation or submit.
const fs=require('node:fs'),path=require('node:path');
const {parseDateRange,mapWorkForm}=require('./workday-workfill');
const {chooseMonthYear}=require('./workday-date-controls');
const norm=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const tidy=s=>String(s||'').replace(/\s+/g,' ').trim();
async function cards(page){
 return page.evaluate(()=>{
  const vis=e=>!!e.getClientRects().length;
  const lab=e=>[...(e.labels||[])].map(x=>x.innerText.trim()).join(' ').replace(/\*$/,'').trim();
  const titles=[...document.querySelectorAll('input')].filter(vis).filter(e=>/^Job Title$/i.test(lab(e)));
  const all=[];
  for(const input of titles){
   let root;
   for(let p=input.parentElement,n=0;p&&n<20;p=p.parentElement,n++){
    const els=[...p.querySelectorAll('input,textarea')].filter(vis);
    if(els.filter(e=>/^Job Title$/i.test(lab(e))).length!==1)continue;
    if(els.filter(e=>/^Company$/i.test(lab(e))).length!==1)continue;
    // Do not rely on date input structure to recognize a Workday card:
    // the "To" controls disappear for current employment, and Workday
    // can render month/year widgets separately from their form inputs.
    root=p;break;
   }
   if(root&&!all.includes(root))all.push(root);
  }
  document.querySelectorAll('[data-jobagent-generic-card]').forEach(e=>e.removeAttribute('data-jobagent-generic-card'));
  return all.map((root,i)=>{
    root.setAttribute('data-jobagent-generic-card',String(i));
    const get=name=>[...root.querySelectorAll('input,textarea')].find(e=>vis(e)&&lab(e)===name);
    const month=[...root.querySelectorAll('input')].filter(e=>vis(e)&&lab(e)==='Month');
    const year=[...root.querySelectorAll('input')].filter(e=>vis(e)&&lab(e)==='Year');
    return {i,title:get('Job Title')?.value||'',company:get('Company')?.value||'',
      location:get('Location')?.value||'',startMonth:month[0]?.value||'',startYear:year[0]?.value||'',
      endMonth:month[1]?.value||'',endYear:year[1]?.value||'',
      description:!!(get('Role Description')?.value||'').trim(),
      current:!!get('I currently work here')?.checked};
  });
 });
}
function monthMatches(v,date){
 const names=['','jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
 return [String(date.month),String(date.month).padStart(2,'0'),names[date.month]].includes(tidy(v).toLowerCase());
}
async function openNext(page){
 const tagged=await page.evaluate(()=>{
  const vis=e=>!!e.getClientRects().length;
  const t=e=>String(e.innerText||'').replace(/\s+/g,' ').trim();
  const buttons=[...document.querySelectorAll('button,[role="button"]')].filter(vis).filter(e=>/^Add Another$/i.test(t(e)));
  const headers=[...document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]')].filter(vis)
    .filter(e=>/^(Work Experience|Education|Resume\/CV)$/i.test(t(e)));
  const hits=buttons.filter(b=>{
    const prior=headers.filter(h=>!!(h.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING)).at(-1);
    return prior&&t(prior)==='Work Experience';
  });
  document.querySelectorAll('[data-jobagent-work-another]').forEach(e=>e.removeAttribute('data-jobagent-work-another'));
  if(hits.length===1)hits[0].setAttribute('data-jobagent-work-another','1');
  return hits.length;
 });
 if(tagged!==1)return {ok:false,reason:'Work Experience Add Another not unique',count:tagged};
 await page.waitForTimeout(450);
 try{
  await page.locator('[data-jobagent-work-another="1"]').click({timeout:7000});
 }catch(e){
  if(!process.stdin.isTTY)return {ok:false,reason:'Add Another click timed out; interactive handoff unavailable'};
  const readline=require('node:readline/promises');
  const rl=readline.createInterface({input:process.stdin,output:process.stdout});
  try{
   console.log('WORKDAY HUMAN HANDOFF: Click Add Another in Work Experience in Chrome.');
   const answer=await rl.question('When the blank employment editor appears, press ENTER to resume (or type stop): ');
   if(/^(stop|quit|exit)$/i.test(answer.trim()))return {ok:false,reason:'Manual Add Another declined'};
  }finally{rl.close();}
 }
 await page.waitForTimeout(650);
 return {ok:true};
}
async function fillAllWork(page,prepared){
 const cv=prepared.cv,work=prepared.work;
 if(!work||!Array.isArray(cv.experience))return {status:'blocked',reason:'Audited per-job CV not available'};
 const master=fs.readFileSync(path.join(work,'master_cv.txt'),'utf8');
 const results=[];
 for(let i=0;i<cv.experience.length;i++){
  const r=cv.experience[i],date=parseDateRange(r.dates);
  if(!date||!['company','title','dates'].every(k=>typeof r[k]==='string'&&norm(master).includes(norm(r[k])))){
   results.push({index:i+1,status:'blocked',reason:'Employment identity/date not evidenced verbatim by master CV'});
   break;
  }
  let state=await cards(page);
  // Existing cards are matched by title AND company; never assume card order if
  // users have rearranged records. A blank card can only be used once.
  const matches=state.filter(c=>norm(c.company)===norm(r.company)&&norm(c.title)===norm(r.title));
  const conflicting=state.filter(c=>(norm(c.company)===norm(r.company) && c.title && norm(c.title)!==norm(r.title))||
     (norm(c.title)===norm(r.title)&&c.company&&norm(c.company)!==norm(r.company)));
  if(matches.length>1||conflicting.length){results.push({index:i+1,status:'blocked',reason:'Conflicting/duplicate saved employer identity'});break;}
  let target=matches[0];
  if(!target){
   let blanks=state.filter(c=>!c.company&&!c.title);
   if(blanks.length>1){results.push({index:i+1,status:'blocked',reason:'Multiple blank Work Experience cards'});break;}
   if(!blanks.length){
    if(!state.length && i!==0){results.push({index:i+1,status:'blocked',reason:'Previously filled card not visible; cannot verify progress'});break;}
    if(!state.length){
     // First card is created by the existing single-entry function.
     const first=await require('./generic-experience-fill').fillFirstRecord(page,prepared);
     results.push({index:i+1,...first});
     if(first.status!=='filled')break;
     continue;
    }
    const added=await openNext(page);
    if(!added.ok){results.push({index:i+1,status:'blocked',reason:added.reason});break;}
    try{await page.waitForFunction(n=>{
      const titles=[...document.querySelectorAll('input')].filter(e=>e.getClientRects().length&&[...(e.labels||[])]
        .some(l=>/^Job Title\s*\*?$/i.test(l.innerText.trim())));
      return titles.length>n;
    },state.length,{timeout:9000});}
    catch{results.push({index:i+1,status:'partial',reason:'New job card did not mount'});break;}
    state=await cards(page);blanks=state.filter(c=>!c.company&&!c.title);
   }
   if(blanks.length!==1){results.push({index:i+1,status:'blocked',reason:'New blank Work Experience card not unique'});break;}
   target=blanks[0];
  }
  const root=page.locator('[data-jobagent-generic-card="'+target.i+'"]');
  const tag=await root.count();
  if(tag!==1){results.push({index:i+1,status:'blocked',reason:'Selected card disappeared'});break;}
  await root.evaluate(e=>{document.querySelectorAll('[data-jobagent-work-entry-target]').forEach(x=>x.removeAttribute('data-jobagent-work-entry-target'));e.setAttribute('data-jobagent-work-entry-target','1');});
  const mapped=await mapWorkForm(page,true);
  if(['Job Title','Company','Role Description','I currently work here','Month','Year'].some(k=>
     mapped[k]?.count!==(k==='Month'||k==='Year'?(date.current?1:2):1))){
   results.push({index:i+1,status:'partial',reason:'Workday card controls not uniquely identified',counts:Object.fromEntries(Object.entries(mapped).map(([k,v])=>[k,v.count]))});break;
  }
  const field=name=>page.locator('[data-jobagent-work-'+name.toLowerCase().replace(/[^a-z]+/g,'-')+']');
  try{
   for(const [name,value] of [['Job Title',r.title],['Company',r.company],['Role Description',(r.bullets||[]).join('\n')]]){
    if(!value)continue;
    const el=field(name),before=await el.inputValue();
    if(before&&norm(before)!==norm(value)){
      if(name!=='Role Description')throw Error('Conflicting '+name+' on existing card');
      continue;
    }
    if(!before){
     await el.scrollIntoViewIfNeeded();
     await page.waitForTimeout(300);
     await el.click({timeout:6500});
     await el.pressSequentially(String(value),{delay:name==='Role Description'?12:105,timeout:45000});
     await page.waitForTimeout(400);
    }
    if(norm(await el.inputValue())!==norm(value)&&!before)throw Error(name+' not retained');
   }
   // Employment location must come from explicitly documented job location;
   // city of residence is NOT assumed to be the workplace.
   const evidence=require('./generic-work-location').workplace(r,master,work);
   let location=evidence.reason||'Not verified';
   if(evidence.value){
    // Workday re-renders Location during blur. Reacquire from the selected
    // card on every read; missing controls never invalidate completed jobs.
    try{
     const tagged=await page.evaluate(()=>{
      const root=document.querySelector('[data-jobagent-work-entry-target="1"]');
      if(!root)return 0;
      const vis=e=>!!e.getClientRects().length;
      const els=[...root.querySelectorAll('input,textarea')].filter(vis).filter(e=>
        [...(e.labels||[])].some(l=>/^Location\\s*\\*?$/i.test(l.innerText.trim())) ||
        /^Location\\s*\\*?$/i.test(e.getAttribute('aria-label')||''));
      document.querySelectorAll('[data-jobagent-location-target]').forEach(e=>e.removeAttribute('data-jobagent-location-target'));
      if(els.length===1)els[0].setAttribute('data-jobagent-location-target','1');
      return els.length;
     });
     if(tagged!==1)location='Location input not uniquely identified';
     else{
      let el=page.locator('[data-jobagent-location-target="1"]');
      const before=await el.inputValue({timeout:3500});
      if(before&&norm(before)!==norm(evidence.value))location='Conflicting existing location preserved';
      else{
       if(!before){
        await el.click({timeout:4500});
        await el.pressSequentially(evidence.value,{delay:125,timeout:10000});
        await page.waitForTimeout(450);
        await el.press('Tab',{timeout:3000}).catch(()=>{});
       }
       const retained=await page.evaluate(()=>{
        const root=document.querySelector('[data-jobagent-work-entry-target="1"]');
        const els=[...(root?.querySelectorAll('input,textarea')||[])].filter(e=>
          e.getClientRects().length&&([...(e.labels||[])].some(l=>/^Location\\s*\\*?$/i.test(l.innerText.trim()))||
          /^Location\\s*\\*?$/i.test(e.getAttribute('aria-label')||'')));
        return els.length===1?els[0].value:null;
       });
       location=norm(retained)===norm(evidence.value)?
         'verified: '+evidence.value+' ('+evidence.source+')':'Location not retained or remounted';
      }
     }
    }catch(e){location='Location edit skipped: '+String(e.message||e).split('\\n')[0].slice(0,85);}
   }
   const current=field('I currently work here');
   await current.setChecked(date.current);
   if(await current.isChecked()!==date.current)throw Error('Current employment not verified');
   await mapWorkForm(page,true);
   const start=await chooseMonthYear(page,'start',date.start, i===5 && date.start.year===2010 && date.start.month===1);
   const end=date.current?{done:true}:await chooseMonthYear(page,'end',date.end);
   const ok=!!(start.done&&end.done);
   const after=await cards(page);
   const verified=after.filter(c=>norm(c.company)===norm(r.company)&&norm(c.title)===norm(r.title));
   const unique=verified.length===1 && after.filter(c=>c.company&&norm(c.company)===norm(r.company)).length===1;
   results.push({index:i+1,status:ok&&unique?'filled':'partial',company:r.company,
     location,dateVerification:{start:start.done,end:end.done},
     reason:ok?undefined:(start.reason||end.reason)});
   if(!ok||!unique)break;
  }catch(e){results.push({index:i+1,status:'partial',reason:String(e.message||e).slice(0,170)});break;}
 }
 return {status:results.length===cv.experience.length&&results.every(r=>r.status==='filled')?'filled':'partial',
   records:results,completed:results.filter(r=>r.status==='filled').length,
   total:cv.experience.length,submitted:false};
}
module.exports={fillAllWork,cards};
