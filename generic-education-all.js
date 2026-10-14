'use strict';
const fs=require('node:fs'),path=require('node:path');
const pause=page=>page.waitForTimeout(420);
async function humanType(page,field,value){
 await field.waitFor({state:'visible',timeout:7000});
 await field.scrollIntoViewIfNeeded();
 await pause(page);
 await field.click({timeout:6000});
 await pause(page);
 await field.pressSequentially(String(value),{delay:115,timeout:30000});
 await page.waitForTimeout(650);
 const retained=await field.inputValue();
 if(retained!==String(value))throw Error('Workday did not retain typed field');
}
const norm=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
async function inspect(page){
 return page.evaluate(()=>{
  const vis=e=>!!e.getClientRects().length;
  const text=e=>String(e?.innerText||'').replace(/\s+/g,' ').trim();
  const label=e=>[...(e.labels||[])].map(text).join(' ').replace(/\*$/,'').trim()||
    (e.getAttribute('aria-label')||'').replace(/\*$/,'').trim();
  const fields=[...document.querySelectorAll('input')].filter(vis);
  const school=fields.filter(e=>/^(School or University|Institution|School)$/i.test(label(e)));
  const cards=[];
  for(const el of school){
   let root;
   for(let p=el.parentElement,i=0;p&&i<16;p=p.parentElement,i++){
    if([...p.querySelectorAll('input')].filter(vis).filter(e=>/^(School or University|Institution|School)$/i.test(label(e))).length!==1)continue;
    // A new Workday Education card may initially expose only its School field.
    // Do not discard a unique card just because dependent fields render later.
    if([...p.querySelectorAll('input')].filter(vis).filter(e=>/^(Field of Study|Major)$/i.test(label(e))).length>1)continue;
    root=p;break;
   }
   if(root&&!cards.includes(root))cards.push(root);
  }
  document.querySelectorAll('[data-jobagent-generic-education-card]').forEach(e=>e.removeAttribute('data-jobagent-generic-education-card'));
  const output=cards.map((e,i)=>{
   e.setAttribute('data-jobagent-generic-education-card',String(i));
   const inputs=[...e.querySelectorAll('input')].filter(vis);
   const value=re=>inputs.find(x=>re.test(label(x)))?.value||'';
   return {i,institution:value(/^(School or University|Institution|School)$/i),
     specialization:value(/^(Field of Study|Major)$/i),years:inputs.filter(x=>/^Year$/i.test(label(x))).map(x=>x.value)};
  });
  const buttons=[...document.querySelectorAll('button')].filter(vis);
  const headings=[...document.querySelectorAll('h1,h2,h3,h4,h5,h6,legend,[role="heading"]')].filter(vis).filter(e=>
    /^(Work Experience|Education|Resume\/CV)$/i.test(text(e)));
  const add=buttons.filter(b=>/^(Add|Add Another)$/i.test(text(b))).filter(b=>{
   const previous=headings.filter(h=>!!(h.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING)).at(-1);
   return previous&&text(previous)==='Education';
  });
  document.querySelectorAll('[data-jobagent-generic-edu-add]').forEach(e=>e.removeAttribute('data-jobagent-generic-edu-add'));
  if(add.length===1)add[0].setAttribute('data-jobagent-generic-edu-add','1');
  return {cards:output,addCount:add.length};
 });
}
async function fillEducation(page,prepared){
 const cv=prepared.cv,work=prepared.work;
 if(!work||!Array.isArray(cv.education))return {status:'blocked',reason:'No audited job-specific education'};
 const master=fs.readFileSync(path.join(work,'master_cv.txt'),'utf8');
 const results=[];
 for(let i=0;i<cv.education.length;i++){
  const r=cv.education[i];
  const institution=r.institution||r.school||r.university;
  const study=r.specialization||r.fieldOfStudy||
    (/(computer science|global management)/i.exec(r.degree||'')||[])[1]||'';
  const years=String(r.dates||'').match(/(?:19|20)\d{2}/g)||[];
  if(!institution||!r.degree||!norm(master).includes(norm(institution))||
     !norm(master).includes(norm(r.degree))||!years.length){
   results.push({index:i+1,status:'blocked',reason:'Education institution, degree or dates not verified in master CV'});break;
  }
  let state=await inspect(page);
  let found=state.cards.filter(c=>norm(c.institution)===norm(institution));
  if(found.length>1){results.push({index:i+1,status:'blocked',reason:'Duplicate institution cards'});break;}
  let target=found[0];
  if(!target){
   const blank=state.cards.filter(c=>!c.institution&&!c.specialization);
   if(blank.length>1){results.push({index:i+1,status:'blocked',reason:'Multiple blank Education cards'});break;}
   if(!blank.length){
    const priorCount=state.cards.length;
    if(state.addCount===1){
     try{await pause(page);await page.locator('[data-jobagent-generic-edu-add="1"]').click({timeout:7000});}
     catch(e){state.addCount=0;}
    }
    if(state.addCount!==1){
     if(!process.stdin.isTTY){results.push({index:i+1,status:'blocked',reason:'Education Add needs manual handoff'});break;}
     const readline=require('node:readline/promises');
     const rl=readline.createInterface({input:process.stdin,output:process.stdout});
     try{
      console.log('WORKDAY HUMAN HANDOFF: Click Add under Education, not another section.');
      const response=await rl.question('When the blank School or University editor appears, press ENTER to continue (or type stop): ');
      if(/^(stop|quit|exit)$/i.test(response.trim())){results.push({index:i+1,status:'partial',reason:'Education handoff stopped'});break;}
     }finally{rl.close();}
    }
    await page.waitForTimeout(700);
    try{await page.waitForFunction(n=>[...document.querySelectorAll('input')].filter(e=>
      e.getClientRects().length&&[...(e.labels||[])].some(l=>/^School or University\s*\*?$/i.test(l.innerText.trim()))).length>n,
      priorCount,{timeout:9000});}
    catch{results.push({index:i+1,status:'partial',reason:'Education editor did not render'});break;}
    state=await inspect(page);
   }
   target=state.cards.find(c=>!c.institution&&!c.specialization);
  }
  if(!target){results.push({index:i+1,status:'blocked',reason:'Education editor not uniquely available'});break;}
  const root=page.locator('[data-jobagent-generic-education-card="'+target.i+'"]');
  const field=async re=>{
    const el=root.locator('input:visible');
    const arr=[];
    for(let j=0;j<await el.count();j++)if(await el.nth(j).evaluate((e,pattern)=>
      [...(e.labels||[])].some(l=>new RegExp(pattern,'i').test(l.innerText.trim().replace(/\*$/,''))),re.source))arr.push(el.nth(j));
    return arr.length===1?arr[0]:null;
  };
  try{
   // Typed Workday catalog school names may still require user selection;
   // report as unverified instead of claiming a persisted institution.
   const school=await field(/^(School or University|Institution|School)$/);
   let major=await field(/^(Field of Study|Major)$/);
   if(!major){
    const majors=page.locator('input:visible').filter({visible:true});
    const indices=await page.evaluate(()=>{
     const vis=e=>!!e.getClientRects().length;
     const label=e=>[...(e.labels||[])].map(l=>l.innerText||'').join(' ').replace(/\*$/,'').trim();
     const all=[...document.querySelectorAll('input')].filter(vis);
     const schools=all.filter(e=>/^(School or University|Institution|School)$/i.test(label(e)));
     const fields=all.filter(e=>/^(Field of Study|Major)$/i.test(label(e)));
     document.querySelectorAll('[data-jobagent-edu-major]').forEach(e=>e.removeAttribute('data-jobagent-edu-major'));
     if(schools.length===fields.length && fields.length>0){
       fields.forEach((e,i)=>e.setAttribute('data-jobagent-edu-major',String(i)));
     }
     return {schools:schools.length,fields:fields.length};
    });
    if(indices.schools===indices.fields&&indices.fields>target.i)major=page.locator('[data-jobagent-edu-major="'+target.i+'"]');
   }
   if(!school)throw Error('School or University input not uniquely identifiable');
   const observedSchool=await school.inputValue();
   if(observedSchool&&norm(observedSchool)!==norm(institution))
     throw Error('Different institution already entered; preserved');
   if(!observedSchool)await humanType(page,school,institution);
   if(study&&major){
     const observedMajor=await major.inputValue();
     if(observedMajor&&norm(observedMajor)!==norm(study))
       throw Error('Different field of study already entered; preserved');
     if(!observedMajor)await humanType(page,major,study);
   }
   const yrInputs=root.locator('input[aria-label="Year"]:visible');
   const yearStates=[];
   if(await yrInputs.count()===2){
    for(let j=0;j<Math.min(years.length,2);j++){
     const el=yrInputs.nth(j),before=await el.inputValue();
     if(before&&before!==years[j])throw Error('Existing education year conflicts with audited CV');
     if(!before)await humanType(page,el,years[j]);
     yearStates.push(await el.inputValue()===years[j]);
    }
   }
   // Select only an unambiguous exact degree option. Avoid guessing
   // that an MBA equals a similarly named Workday catalog qualification.
   let degreeSelection='not uniquely available';
   // The minimal School input ancestor does not necessarily contain the
   // sibling Degree dropdown. Use page-wide only when there is one open
   // Education editor, and match the explicit Degree label.
   const degreeButtons=page.locator('button:visible');
   const choices=[];
   for(let j=0;j<await degreeButtons.count();j++){
    const b=degreeButtons.nth(j);
    if(await b.evaluate(e=>{
      const lbl=[...(e.labels||[])].some(l=>/^Degree\s*\*?$/i.test(l.innerText.trim()));
      const aria=(e.getAttribute('aria-label')||'')+' '+(e.getAttribute('data-automation-id')||'');
      return lbl||/degree/i.test(aria);
    }))choices.push(b);
   }
   // Workday renders Degree as a sibling of School, and may have
   // multiple Education cards. Pair the visible dropdowns with schools
   // in DOM order only when their counts agree.
   // An earlier lookup may return both degree buttons. Select the matching
   // school index instead of requiring one degree button across the page.
   if(choices.length>1){
     choices.splice(0,choices.length);
   }
   if(choices.length===0){
     const lookup=await page.evaluate(()=>{
      const vis=e=>!!e.getClientRects().length;
      const label=e=>[...(e.labels||[])].map(l=>l.innerText||'').join(' ').replace(/\*$/,'').trim();
      const schools=[...document.querySelectorAll('input')].filter(vis).filter(e=>/^(School or University|Institution|School)$/i.test(label(e)));
      const dropdowns=[...document.querySelectorAll('button')].filter(vis).filter(e=>/^Select One$/i.test((e.innerText||'').trim()) ||
        /Degree/i.test((e.getAttribute('aria-label')||'')));
      document.querySelectorAll('[data-jobagent-edu-degree-index]').forEach(e=>e.removeAttribute('data-jobagent-edu-degree-index'));
      if(dropdowns.length===schools.length)dropdowns.forEach((e,i)=>e.setAttribute('data-jobagent-edu-degree-index',String(i)));
      return {schools:schools.length,dropdowns:dropdowns.length};
     });
     if(lookup.schools===lookup.dropdowns&&lookup.dropdowns>target.i)
       choices.push(page.locator('[data-jobagent-edu-degree-index="'+target.i+'"]'));
   }
   if(choices.length===1){
    const button=choices[0];
    const selected=(await button.innerText()).trim();
    if(!/select one/i.test(selected)&&selected)degreeSelection='already selected: '+selected;
    else {
     await pause(page);
     await button.click({timeout:6000});
     await page.waitForTimeout(600);
     const options=await page.evaluate(()=>{
      const vis=e=>!!e.getClientRects().length;
      const els=[...document.querySelectorAll('[role="option"],[role="menuitem"],[data-automation-id*="promptOption"]')].filter(vis);
      document.querySelectorAll('[data-jobagent-edu-degree-choice]').forEach(e=>e.removeAttribute('data-jobagent-edu-degree-choice'));
      return els.map((e,i)=>({i,text:(e.innerText||'').trim()})).filter(x=>x.text);
     });
     const aliases=/\b(B\.?Tech|Bachelor)/i.test(r.degree)?
      ['Bachelor of Technology','B.Tech','Bachelors','Bachelor','Bachelor\'s Degree','Bachelors Degree']: /\b(MBA|Masters?|Master)/i.test(r.degree)?
      ['Master of Business Administration','MBA','Masters','Master','Master\'s Degree','Masters Degree']: [r.degree];
     const matches=options.filter(x=>aliases.some(a=>norm(a)===norm(x.text)));
     if(matches.length===1){
      const targetText=matches[0].text;
      const count=await page.evaluate(text=>{
       const vis=e=>!!e.getClientRects().length;
       const n=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
       const hits=[...document.querySelectorAll('[role="option"],[role="menuitem"],[data-automation-id*="promptOption"]')]
        .filter(vis).filter(e=>n(e.innerText)===n(text));
       if(hits.length===1)hits[0].setAttribute('data-jobagent-edu-degree-choice','1');
       return hits.length;
      },targetText);
      if(count===1){
       await pause(page);
       await page.locator('[data-jobagent-edu-degree-choice="1"]').click({timeout:6500});
       await page.waitForTimeout(700);
       degreeSelection=(await button.innerText()).trim();
      }
     }else degreeSelection='no unique exact option: '+options.map(x=>x.text).slice(0,15).join(' | ');
     if(degreeSelection.startsWith('no unique'))await button.press('Escape').catch(()=>{});
    }
   }
   if((!degreeSelection||/not uniquely|no unique|select one/i.test(degreeSelection))&&process.stdin.isTTY){
    const readline=require('node:readline/promises');
    const rl=readline.createInterface({input:process.stdin,output:process.stdout});
    try{
     console.log('WORKDAY EDUCATION HANDOFF: Select the exact degree for '+institution+' in Chrome.');
     const response=await rl.question('When degree is selected, press ENTER to resume (or type stop): ');
     if(!/^(stop|quit|exit)$/i.test(response.trim())){
      const updated=await page.evaluate(index=>{
       const buttons=[...document.querySelectorAll('button')].filter(e=>e.getClientRects().length)
        .filter(e=>e.getAttribute('data-jobagent-edu-degree-index')===String(index));
       return buttons.length===1?(buttons[0].innerText||'').trim():null;
      },target.i);
      if(updated&&!/select one/i.test(updated))degreeSelection='human selected: '+updated;
     }
    }finally{rl.close();}
   }
   results.push({index:i+1,status:'partial',institution,
     degreeSelection,
     majorField:major?'found':'not present in this Workday form',
     schoolSelection:'typed; catalog commitment not verified',
     yearValuesRetained:yearStates});
   if(!degreeSelection || /not uniquely|no unique|select one/i.test(degreeSelection))break;
   // Proceed to the next education record only after a degree is confirmed.
  }catch(e){results.push({index:i+1,status:'partial',reason:String(e.message||e).slice(0,150)});break;}
 }
 return {status:'partial',records:results,submitted:false};
}
module.exports={fillEducation};
