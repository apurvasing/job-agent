'use strict';
// Workday JR4941: fill ONE already-open work history form from an audited CV.
// No added employers, no Add Another, no navigation, no CV generation, no submit.
const fs=require('node:fs');
const path=require('node:path');
const normalize=s=>String(s||'').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
const fail=m=>{throw new Error(m);};
const months={jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12};
const fullMonths=['','January','February','March','April','May','June','July','August','September','October','November','December'];
function parseDate(part){
  const t=normalize(part).replace(/,/g,'').replace(/\./g,'').trim();
  const m=t.match(/^(?:(\d{1,2})\s+)?(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+((?:19|20)\d{2})$/i);
  if(!m)return null;
  const day=m[1]?Number(m[1]):null;
  const month=months[m[2].slice(0,3).toLowerCase()];
  const year=Number(m[3]);
  if(day!==null && (day<1 || day>new Date(year,month,0).getDate()))return null;
  return {year,month,monthName:fullMonths[month],day};
}
function parseDateRange(dates){
  const str=normalize(dates)
    .replace(/[\u2012\u2013\u2014\u2015]/g,'-')
    .replace(/\s+to\s+/ig,' - ');
  let parts=str.split(/\s+-\s+/);
  if(parts.length!==2)return null;
  const start=parseDate(parts[0]);
  const current=/^(present|current|ongoing|till date)$/i.test(parts[1].trim());
  const end=current?null:parseDate(parts[1]);
  if(!start||(!current&&!end))return null;
  if(!current && (end.year<start.year||end.year===start.year&&end.month<start.month))return null;
  return {start,end,current};
}
function workIndex(argv){
  const args=argv.filter(a=>a.startsWith('--work-index='));
  if(args.length>1)fail('Provide one --work-index parameter.');
  if(!args.length)return 0;
  const index=Number(args[0].slice('--work-index='.length));
  if(!Number.isSafeInteger(index)||index<0||index>30)fail('Invalid --work-index; use 0, 1, 2 ...');
  return index;
}
function safeRecord(index){
  const root=path.resolve(__dirname);
  const masterPath=path.join(root,'master_cv.txt');
  const cvPath=path.join(root,'tailored_cv.json');
  const auditPath=path.join(root,'cv_audit.json');
  for(const f of [masterPath,cvPath,auditPath])
    if(!fs.existsSync(f))fail('Candidate source file missing: '+path.basename(f));
  const master=fs.readFileSync(masterPath,'utf8');
  const cv=JSON.parse(fs.readFileSync(cvPath,'utf8'));
  const audit=JSON.parse(fs.readFileSync(auditPath,'utf8'));
  if(audit.status!=='PASS'||!Array.isArray(audit.unsupportedClaims)||
    audit.unsupportedClaims.length)fail('Audited CV no longer clean; no Workday edits.');
  if(!Array.isArray(cv.experience)||index>=cv.experience.length)
    fail('Work index '+index+' is not present in audited CV.');
  const job=cv.experience[index];
  if(!job||!['title','company','dates'].every(k=>typeof job[k]==='string'&&job[k].trim()))
    fail('Employment title/company/dates missing from audited CV.');
  // Same locked-field constraint as validate-cv.js: exact textual evidence.
  const canonical=s=>normalize(s).toLowerCase();
  for(const k of ['title','company','dates'])
    if(!canonical(master).includes(canonical(job[k])))
      fail('Master CV does not contain locked '+k+' for this job.');
  if(!Array.isArray(job.bullets)||job.bullets.some(x=>typeof x!=='string')||
      !job.bullets.every(x=>x.length<1400))
    fail('Work record bullets invalid or too long.');
  const dates=parseDateRange(job.dates);
  return {company:job.company,title:job.title,dateSource:job.dates,
    dates,description:job.bullets.map(x=>x.trim()).filter(Boolean).join('\n'),
    index,total:cv.experience.length};
}
// Marks only unambiguous existing inputs. Never reads values into printed logs.
async function mapWorkForm(page){
  return page.evaluate(()=>{
    const vis=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
    const label=e=>{
      const clean=s=>String(s||'').replace(/\s+/g,' ').trim();
      const labels=[...(e.labels||[])].map(l=>clean(l.innerText)).filter(Boolean);
      if(labels.length===1)return labels[0];
      const aria=e.getAttribute('aria-label');if(aria)return clean(aria);
      let p=e.parentElement;
      for(let depth=0;depth<3&&p;depth++,p=p.parentElement){
        const labs=[...p.querySelectorAll('label')].filter(vis);
        if(labs.length===1&&p.querySelectorAll('input,select,textarea').length===1)
          return clean(labs[0].innerText);
      }
      return '';
    };
    const elements=[...document.querySelectorAll('input,textarea,select')].filter(vis)
      .filter(e=>e.type!=='hidden'&&e.type!=='file');
    const match={};
    for(const name of ['Job Title','Company','Role Description','I currently work here',
      'Location','Month','Year']){
      const found=elements.filter(e=>label(e).replace(/\*$/,'').trim().toLowerCase()===name.toLowerCase());
      found.forEach((e,i)=>e.setAttribute('data-jobagent-work-'+name.toLowerCase().replace(/[^a-z]+/g,'-'),
        String(i)));
      match[name]={count:found.length,fields:found.map(e=>({
        tag:e.tagName.toLowerCase(),type:e.type||'',
        readonly:!!e.readOnly,disabled:!!e.disabled,
        filled:e.type==='checkbox'?!!e.checked:!!String(e.value||'').trim(),
        required:!!e.required||e.getAttribute('aria-required')==='true'
      }))};
    }
    return match;
  });
}
function key(name){return '[data-jobagent-work-'+name.toLowerCase().replace(/[^a-z]+/g,'-')+']';}
async function fillOne(page,name,value,kind='text'){
  const locator=page.locator(key(name));
  const count=await locator.count();
  if(count!==1)fail('Workday field "'+name+'" is not unique ('+count+').');
  if(await locator.isDisabled())fail('Workday field "'+name+'" disabled.');
  if(kind==='checkbox'){
    const checked=await locator.isChecked();
    if(checked!==value){
      await locator.setChecked(value,{timeout:4500});
      if(await locator.isChecked()!==value)fail(name+' checkbox confirmation failed.');
      console.log('WORK HISTORY VERIFIED: current-employment checkbox '+(value?'checked':'unchecked'));
    }else console.log('WORK HISTORY PRESERVED: current-employment checkbox');
    return;
  }
  const before=await locator.inputValue();
  if(normalize(before)){
    if(normalize(before)!==normalize(value))
      fail('Existing '+name+' differs from audited record. No overwrite.');
    console.log('WORK HISTORY PRESERVED:',name);
    return;
  }
  if(await locator.getAttribute('readonly')!==null)
    fail(name+' input is read-only. Date picker requires further mapping.');
  await locator.fill(value,{timeout:5500});
  if(normalize(await locator.inputValue())!==normalize(value))
    fail('Workday did not retain '+name+'.');
  console.log('WORK HISTORY FILLED:',name,'(verified; content withheld)');
}
async function fillMonthYear(page,startOrEnd,date){
  const form=await mapWorkForm(page);
  if(form.Month.count<1||form.Year.count<1)
    return {done:false,reason:'Month and Year inputs are not exposed'};
  // On a current role, Workday commonly removes end-date fields after
  // the current-role checkbox is checked.
  const expectedPosition=startOrEnd==='start'?0:1;
  const monthInputs=page.locator(key('Month')),yearInputs=page.locator(key('Year'));
  if(await monthInputs.count()<=expectedPosition||await yearInputs.count()<=expectedPosition)
    return {done:false,reason:'Date field pair not present for '+startOrEnd};
  const month=monthInputs.nth(expectedPosition);
  const year=yearInputs.nth(expectedPosition);
  if(await month.isDisabled()||await year.isDisabled()||
     await month.getAttribute('readonly')!==null||
     await year.getAttribute('readonly')!==null)
    return {done:false,reason:'Date fields require Workday calendar picker'};
  // Fill month/year only with existing, fully specified year and month.
  // If date inputs reject typing, report the blocker rather than substituting today.
  const pair=[{field:month,label:'Month',value:date.monthName},
              {field:year,label:'Year',value:String(date.year)}];
  for(const {field,label,value} of pair){
    const original=await field.inputValue();
    if(normalize(original)){
      // Workday may display a numeric month, or short English month.
      const ok=label==='Month'
        ? [String(date.month),String(date.month).padStart(2,'0'),
          date.monthName,date.monthName.slice(0,3)].some(x=>normalize(x).toLowerCase()===normalize(original).toLowerCase())
        : normalize(original)===normalize(value);
      if(!ok)return {done:false,reason:'Existing '+startOrEnd+' '+label+' differs; preserved'};
      continue;
    }
    try{await field.fill(label==='Month'?date.monthName:value,{timeout:4500});}
    catch(e){return {done:false,reason:'Workday '+startOrEnd+' '+label+' rejected typed input'};}
    if(!normalize(await field.inputValue()))
      return {done:false,reason:'Workday '+startOrEnd+' '+label+' remained empty after typing'};
  }
  return {done:true};
}
async function fillOpenWork(page,deps,argv=[]){
  const {checkStage}=deps;
  if(argv.some(a=>!/^--work-index=\d+$/.test(a)))
    fail('Usage: --experience --fill-work [--work-index=0]');
  const {manifest}=await checkStage(page,deps);
  const i=workIndex(argv),record=safeRecord(i);
  const form=await mapWorkForm(page);
  if(form['Job Title'].count!==1||form.Company.count!==1||
     form['Role Description'].count!==1||form['I currently work here'].count!==1)
    fail('Existing Work Experience form is not uniquely recognized. '+JSON.stringify(form));
  // Verify no conflicting employer or title before any writes.
  for(const [label,expected] of [['Job Title',record.title],['Company',record.company]]){
    const current=await page.locator(key(label)).inputValue();
    if(normalize(current)&&normalize(current)!==normalize(expected))
      fail('A different '+label+' already exists in open form; no employer overwritten.');
  }
  console.log('AUDITED RECORD:',i+1,'of',record.total,'|',record.company,'|',record.title,
    '|',record.dateSource);
  await fillOne(page,'Job Title',record.title);
  await fillOne(page,'Company',record.company);
  if(record.description)await fillOne(page,'Role Description',record.description);
  if(!record.dates){
    console.log('DATES NEED REVIEW: dates cannot be parsed exactly from master CV; not guessed.');
    console.log('WORK HISTORY PARTIALLY FILLED. No Add Another, Next or Submit.');
    return {partial:true,reason:'Dates not parsed'};
  }
  await mapWorkForm(page);
  await fillOne(page,'I currently work here',record.dates.current,'checkbox');
  let start=await fillMonthYear(page,'start',record.dates.start);
  console.log('START DATE:',start.done?'verified':start.reason);
  let end={done:record.dates.current};
  if(!record.dates.current){
    end=await fillMonthYear(page,'end',record.dates.end);
    console.log('END DATE:',end.done?'verified':end.reason);
  }else console.log('END DATE: current employment, no end date.');
  console.log('WORK HISTORY:',start.done&&end.done?'fields completed for review':'dates need UI review',
    '| no Add Another, Next, or Submit.');
  return {partial:!start.done||!end.done,start,end};
}
module.exports={parseDate,parseDateRange,workIndex,safeRecord,mapWorkForm,fillOpenWork};
