'use strict';
// Workday JR4941: fill ONE already-open work history form from an audited CV.
// No added employers, no Add Another, no navigation, no CV generation, no submit.
const fs=require('node:fs');
const path=require('node:path');
const {chooseMonthYear}=require('./workday-date-controls');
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
async function mapWorkForm(page,scoped=false){
  return page.evaluate(scoped=>{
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
    const root=scoped?document.querySelector('[data-jobagent-work-entry-target="1"]'):document;
    if(!root)return {error:'Selected Work Experience entry marker disappeared'};
    // Clear stale locator tags from earlier entries before assigning this
    // entry's fields. Never mark an input in a different job card.
    for(const e of document.querySelectorAll('[data-jobagent-work-job-title],[data-jobagent-work-company],[data-jobagent-work-role-description],[data-jobagent-work-i-currently-work-here],[data-jobagent-work-location],[data-jobagent-work-month],[data-jobagent-work-year]')){
      for(const attr of [...e.attributes].map(a=>a.name).filter(n=>n.startsWith('data-jobagent-work-')))
        e.removeAttribute(attr);
    }
    const elements=[...root.querySelectorAll('input,textarea,select')].filter(vis)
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
  },scoped);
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
async function fillMonthYear(page,startOrEnd,date,scoped=false,repairPandora=false){
  // Date fields in this Workday tenant are controlled widgets. Direct
  // input.fill() can reset the month. Use only exact option selection.
  const mapped=await mapWorkForm(page,scoped);
  if(mapped.error)fail(mapped.error);
  return chooseMonthYear(page,startOrEnd,date,repairPandora && startOrEnd==='start');
}
async function fillOpenWork(page,deps,argv=[]){
  const {checkStage}=deps;
  if(argv.some(a=>a!=='--scoped'&&!/^--work-index=\d+$/.test(a)))
    fail('Usage: --experience --fill-work [--work-index=0]');
  const {manifest}=await checkStage(page,deps);
  const i=workIndex(argv),record=safeRecord(i);
  const scoped=argv.includes('--scoped');
  const form=await mapWorkForm(page,scoped);
  if(form.error)fail(form.error);
  if(form['Job Title'].count!==1||form.Company.count!==1||
     form['Role Description'].count!==1||form['I currently work here'].count!==1)
    fail('Existing Work Experience form is not uniquely recognized. '+JSON.stringify(form));
  // Use the user-confirmed, simplified title for Pandora, but recognize
  // its previously entered long title when resuming the SAME audited record.
  const pandora=i===5 && normalize(record.company)==='Pandora IT Solutions';
  const desiredTitle=pandora?'Software Engineer':record.title;
  if(pandora){
    const title=page.locator(key('Job Title'));
    const old=await title.inputValue();
    const accepted=['Software Engineer','Jr. Developer Software Engineer',
      'Jr. Developer Software Engineer - (Start-UP) | SaaS'];
    if(normalize(old) && !accepted.some(x=>normalize(x)===normalize(old)))
      fail('Unexpected Pandora title; refusing to overwrite: '+old);
    if(normalize(old)!==normalize(desiredTitle)){
      await title.fill(desiredTitle,{timeout:5500});
      await title.blur();
      await mapWorkForm(page,scoped);
      if(normalize(await page.locator(key('Job Title')).inputValue())!==normalize(desiredTitle))
        fail('Pandora standardized title not retained');
    }
  }
  // Verify no conflicting employer or title before any writes.
  for(const [label,expected] of [['Job Title',desiredTitle],['Company',record.company]]){
    const current=await page.locator(key(label)).inputValue();
    const verifiedPandoraLegalName=pandora&&label==='Company'&&
      normalize(current)==='Pandora IT Solutions Pvt Ltd'&&
      normalize(expected)==='Pandora IT Solutions';
    if(normalize(current)&&normalize(current)!==normalize(expected)&&!verifiedPandoraLegalName)
      fail('A different '+label+' already exists in open form; no employer overwritten.');
  }
  console.log('AUDITED RECORD:',i+1,'of',record.total,'|',record.company,'|',record.title,
    '|',record.dateSource);
  await fillOne(page,'Job Title',desiredTitle);
  if(pandora && normalize(await page.locator(key('Company')).inputValue())==='Pandora IT Solutions Pvt Ltd')
    console.log('WORK HISTORY PRESERVED: verified Pandora legal company name');
  else await fillOne(page,'Company',record.company);
  if(record.description){
    // A previously completed Workday description may differ from a newly
    // tailored CV. Preserve it if this uniquely identified employer/title
    // card is being resumed; only populate a genuinely empty description.
    const existingDescription=await page.locator(key('Role Description')).inputValue();
    if(normalize(existingDescription)){
      console.log('WORK HISTORY PRESERVED: existing Role Description (different CV wording is not an identity conflict)');
    }else await fillOne(page,'Role Description',record.description);
  }
  if(!record.dates){
    console.log('DATES NEED REVIEW: dates cannot be parsed exactly from master CV; not guessed.');
    console.log('WORK HISTORY PARTIALLY FILLED. No Add Another, Next or Submit.');
    return {partial:true,reason:'Dates not parsed'};
  }
  await mapWorkForm(page,scoped);
  await fillOne(page,'I currently work here',record.dates.current,'checkbox');
  let start=await fillMonthYear(page,'start',record.dates.start,scoped,pandora && record.dates.start.year===2010 && record.dates.start.month===1);
  console.log('START DATE:',start.done?'verified':start.reason);
  if(!start.done && (start.observed!==undefined||start.attempts))
    console.log('START DATE RETAINED VALUE:',JSON.stringify({observed:start.observed,expected:start.expected,attempts:start.attempts}));
  if(!start.done && start.diagnostic)
    console.log('DATE WIDGET DIAGNOSTIC:',JSON.stringify(start.diagnostic));
  if(!start.done && Array.isArray(start.options))
    console.log('DATE PICKER VISIBLE OPTIONS:',JSON.stringify(start.options));
  let end={done:record.dates.current};
  if(!record.dates.current){
    end=await fillMonthYear(page,'end',record.dates.end,scoped);
    console.log('END DATE:',end.done?'verified':end.reason);
    if(!end.done && end.diagnostic)
      console.log('END DATE WIDGET DIAGNOSTIC:',JSON.stringify(end.diagnostic));
    if(!end.done && Array.isArray(end.options))
      console.log('END DATE PICKER VISIBLE OPTIONS:',JSON.stringify(end.options));
  }else console.log('END DATE: current employment, no end date.');
  console.log('WORK HISTORY:',start.done&&end.done?'fields completed for review':'dates need UI review',
    '| no Add Another, Next, or Submit.');
  return {partial:!start.done||!end.done,start,end};
}
module.exports={parseDate,parseDateRange,workIndex,safeRecord,mapWorkForm,fillOpenWork};
