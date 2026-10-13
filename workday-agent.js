'use strict';
// Safe first-pass Workday adapter for Google Operations Center JR4941.
// --inspect reads the current page; --prepare builds audited CV;
// --fill only fills unambiguous personal inputs. No account creation,
// automatic Next, screening answers, or final submission.
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const {spawnSync}=require('child_process');
const {chromium}=require('playwright');
const {advanceMyInformation}=require('./workday-continue');
const {experience}=require('./workday-experience');
const {createJobContext,saveJobContext}=require('./job-context');
process.chdir(__dirname);
const CONFIG={host:'google.wd501.myworkdayjobs.com',board:'GOCJobs',
  req:'JR4941',company:'Google Operations Center',
  title:'Product Manager - Tools and Automation'};
const CDP='http://127.0.0.1:9222';
const manifest=path.join(__dirname,'application_sessions','workday-JR4941.json');
const norm=v=>String(v||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const safe=v=>String(v||'').replace(/[^a-zA-Z0-9]+/g,'_').replace(/^_+|_+$/g,'');
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
const stop=v=>{throw new Error(v);};
const read=f=>JSON.parse(fs.readFileSync(path.join(__dirname,f),'utf8'));
function validUrl(value,requiresJob=false){
  try{
    const u=new URL(value);
    if(u.protocol!=='https:'||u.hostname!==CONFIG.host)return false;
    return !requiresJob||(u.pathname.includes('/'+CONFIG.board+'/job/')&&
      new RegExp('_'+CONFIG.req+'(?:/|$)','i').test(u.pathname));
  }catch{return false;}
}
function listingUrl(value){
  if(!validUrl(value,true))stop('Current Workday URL does not match '+CONFIG.req);
  const u=new URL(value);
  u.pathname=u.pathname.replace(/\/apply(?:\/.*)?$/i,'');
  u.search='';u.hash='';
  return u.toString();
}
function run(name){
  console.log('\n=== '+name+' ===');
  const result=spawnSync(process.execPath,[path.join(__dirname,name)],{
    cwd:__dirname,env:process.env,stdio:'inherit'});
  if(result.error||result.status!==0)
    stop(name+' failed; Workday application not continued.');
}
async function connect(fn,requiresJob){
  // Avoid Browser.setDownloadBehavior on Chrome builds that reject context management.
  const browser=await chromium.connectOverCDP(CDP,{noDefaults:true});
  try{
    const ctx=browser.contexts()[0];
    if(!ctx)stop('No automation Chrome context on port 9222.');
    const page=ctx.pages().filter(p=>!p.isClosed()&&validUrl(p.url(),requiresJob)).at(-1);
    if(!page && ['--apply','--easy-apply'].includes(process.argv[2])){
      // Report ALL browser tabs before making assumptions about the ATS.
      // Strip queries/fragments to avoid logging session tokens.
      const tabs=ctx.pages().filter(p=>!p.isClosed()).map((p,index)=>{
        try{const u=new URL(p.url());return {index,host:u.hostname,
          path:u.pathname.slice(0,240),title:'',url:p.url()};}
        catch{return {index,host:'unrecognized',path:'',title:'',url:''};}
      });
      const candidates=tabs.filter(t=>t.host && (
        /myworkdayjobs\\.com$/.test(t.host) ||
        /workday|greenhouse|lever|smartrecruiters|icims|ashbyhq|successfactors|oraclecloud|taleo/i.test(t.host)));
      console.log('APPLICATION BROWSER DIAGNOSTIC:',JSON.stringify({
        accessibleTabs:tabs.map(({index,host,path})=>({index,host,path})),
        candidateIndices:candidates.map(t=>t.index)
      },null,2));
      if(candidates.length===1){
        const candidate=ctx.pages().filter(p=>!p.isClosed())[candidates[0].index];
        const snapshot=await inspect(candidate);
        console.log('NEW APPLICATION DISCOVERED:',JSON.stringify({
          host:candidates[0].host,path:candidates[0].path,
          headings:snapshot.headings,stage:snapshot.view||'unrecognized',
          requiredPending:snapshot.requiredPending,configured:false,
          submitted:false
        },null,2));
        stop('New application detected; generic job identity and CV mapping are not implemented. No form changes.');
      }
      stop(candidates.length===0 ?
        'No supported ATS tab is visible in Chrome on port 9222. Check APPLICATION BROWSER DIAGNOSTIC and open the application in that Chrome window.' :
        'Multiple ATS tabs are visible; close unrelated application tabs and rerun. No form changes.');
    }
    if(!page)stop('Open the Google Operations Center JR4941 Workday URL in automation Chrome first.');
    return await fn(page,ctx);
  }finally{await browser.close().catch(()=>{});}
}
// This inspector emits labels, field types, and filled boolean ONLY — never input values.
async function inspect(page){
  return page.evaluate(()=>{
    const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
    const label=e=>{
      const a=[...(e.labels||[])].map(l=>l.innerText.trim()).filter(Boolean);
      if(a.length===1)return a[0];
      const aria=e.getAttribute('aria-label');
      if(aria)return aria;
      let p=e.parentElement;
      for(let j=0;j<3&&p;j++,p=p.parentElement){
        const l=[...p.querySelectorAll('label')];
        if(l.length===1&&p.querySelectorAll('input,select,textarea').length===1)
          return l[0].innerText.trim();
      }
      return '';
    };
    const fields=[...document.querySelectorAll('input,textarea,select,[role="combobox"]')]
      .filter(visible).slice(0,130).map((e,i)=>{
        const type=e.getAttribute('type')||e.tagName.toLowerCase();
        return {index:i,label:label(e).slice(0,95),type,
          automationId:(e.getAttribute('data-automation-id')||'').slice(0,75),
          placeholder:(e.getAttribute('placeholder')||'').slice(0,75),
          required:!!e.required||e.getAttribute('aria-required')==='true',
          filled:['checkbox','radio'].includes(type)?!!e.checked:!!String(e.value||''),
          invalid:e.getAttribute('aria-invalid')==='true',
          options:e.tagName==='SELECT'?[...e.options].slice(0,18).map(o=>o.textContent.trim().slice(0,50)):[]};
      });
    const headings=[...document.querySelectorAll('h1,h2,h3,[role="heading"]')]
      .filter(visible).slice(0,28).map(e=>e.innerText.trim().slice(0,110)).filter(Boolean);
    const buttons=[...document.querySelectorAll('button,[role="button"]')]
      .filter(visible).slice(0,70)
      .map(e=>(e.innerText||e.getAttribute('aria-label')||'').trim().replace(/\s+/g,' ').slice(0,95))
      .filter(Boolean);
    // Workday's Yes/No controls are often in custom fieldsets. Emit the
    // question text, never the candidate's answers or unrelated form values.
    const scrub=t=>String(t||'')
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,'[email]')
      .replace(/\+?\d[\d\s\-()]{8,}\d/g,'[phone]')
      .replace(/\s+/g,' ').trim();
    const radioGroups=[];
    const radios=[...document.querySelectorAll('input[type="radio"]')].filter(visible);
    const seenRadio=new Set();
    for(const radio of radios){
      let group=radio.closest('fieldset,[role="radiogroup"]');
      if(!group){
        let p=radio.parentElement;
        for(let depth=0;depth<7&&p;depth++,p=p.parentElement){
          const found=[...p.querySelectorAll('input[type="radio"]')].filter(visible);
          if(found.length===2 && (p.innerText||'').length<650){
            group=p;break;
          }
        }
      }
      if(!group || seenRadio.has(group))continue;
      seenRadio.add(group);
      const rs=[...group.querySelectorAll('input[type="radio"]')].filter(visible);
      if(rs.length<2||rs.length>8)continue;
      let q=group.querySelector('legend,[data-automation-id="formFieldLabel"]');
      let question=(q?.innerText||'').trim();
      if(!question && group.getAttribute('aria-labelledby')){
        question=(document.getElementById(group.getAttribute('aria-labelledby'))?.innerText||'').trim();
      }
      if(!question){
        const bits=(group.innerText||'').split('\n').map(t=>t.trim()).filter(Boolean);
        const candidates=bits.filter(t=>!/^(yes|no|select one|required|optional|\*)$/i.test(t));
        question=candidates.find(t=>t.length>=12&&t.length<=300)||'';
      }
      radioGroups.push({question:scrub(question).slice(0,280)||'(label not identified)',
        options:rs.map(x=>label(x).slice(0,45)),
        answered:rs.some(x=>x.checked)});
    }
    const requiredPending=fields.filter(x=>x.required&&!x.filled)
      .map(x=>x.label||x.placeholder||x.automationId).filter(Boolean).slice(0,24);
    const body=document.body.innerText||'';
    const activeRole=headings.find(h=>/^product manager\s*[-–]/i.test(h))||'';
    return {headings,activeRole,buttons,fields,radioGroups,requiredPending,
      closed:/job is no longer available|posting has expired|no longer accepting applications|position has been filled|job is closed/i.test(body),
      password:fields.some(f=>f.type==='password'),
      security:fields.some(f=>/otp|verification code|captcha|one.time password/i.test(f.label)),
      view:headings.find(h=>/my information|my experience|application questions|voluntary disclosures|review|resume/i.test(h))||''};
  });
}
// Read-only Workday CXS lookup. Workday's React/SPA listing sometimes
// renders a blank page, but a public structured requisition may still exist.
// Never infer a requisition ID solely from its URL: require the API record.
async function fetchWorkdayRecord(page,ctx){
  if(!validUrl(page.url(),true))stop('Wrong Workday URL for CXS verification');
  const posting=listingUrl(page.url());
  const u=new URL(posting);
  const jobSuffix=u.pathname.split('/job/')[1]||'';
  if(!jobSuffix||!/_JR4941$/i.test(jobSuffix))
    stop('Workday API lookup blocked for unverified job suffix.');
  // Workday sometimes uses both location-prefixed and short job paths.
  const variants=[jobSuffix,jobSuffix.replace(/^IN-BLR-BCPV\//i,'')];
  const errors=[];
  for(const suffix of [...new Set(variants)]){
    if(!/_JR4941$/i.test(suffix))continue;
    const endpoint=u.origin+'/wday/cxs/google/'+CONFIG.board+'/job/'+suffix;
    let response;
    try{
      response=await ctx.request.get(endpoint,{timeout:17000,failOnStatusCode:false,maxRedirects:3});
    }catch(e){
      errors.push({status:'NETWORK_ERROR',httpStatus:null});
      continue;
    }
    const redirected=new URL(response.url());
    if(redirected.origin!==u.origin){
      errors.push({status:'UNEXPECTED_REDIRECT',httpStatus:response.status()});
      continue;
    }
    const httpStatus=response.status();
    if(!response.ok()){
      errors.push({status:'UNAVAILABLE',httpStatus});
      continue;
    }
    let body;
    try{body=await response.json();}catch{
      errors.push({status:'NOT_JSON',httpStatus});
      continue;
    }
    const data=body?.jobPostingInfo||body?.jobPosting||{};
    const jobReqId=String(data.jobReqId||body?.jobReqId||'').trim();
    const title=String(data.title||body?.title||'').trim();
    const description=String(data.jobDescription||body?.jobDescription||'').trim();
    return {status:'RECORD_FOUND',httpStatus,jobReqId,title,description,
      canApply:data.canApply??body?.canApply??null,attempts:errors.length+1};
  }
  const last=errors.at(-1)||{status:'NO_ENDPOINT',httpStatus:null};
  return {...last,jobReqId:'',title:'',description:'',attempts:errors.length};
}
async function confirmedWorkdayRecord(page,ctx){
  const observed=await inspect(page);
  const backend=await fetchWorkdayRecord(page,ctx);
  const confirmed=backend.status==='RECORD_FOUND'&&
    backend.jobReqId===CONFIG.req&&
    !!observed.activeRole&&norm(backend.title)===norm(observed.activeRole)&&
    backend.description.length>=450&&
    /(?:large language models|llms?|artificial intelligence|generative ai)/i.test(backend.description);
  return {confirmed,backend,observed};
}
function saveVerifiedRoleEvidence(backend){
  if(backend?.jobReqId!==CONFIG.req||!backend.title||
     !backend.description||backend.description.length<450)
    stop('Cannot save unverified Workday role evidence.');
  const evidence={version:1,req:CONFIG.req,apiTitle:backend.title,
    apiDescriptionHash:hash(backend.description),
    verifiedAt:new Date().toISOString(),
    verifiedBy:'same-origin Workday CXS requisition + live application title',
    submitted:false};
  const filename=path.join(__dirname,'application_sessions',
    'workday-JR4941-role-evidence.json');
  fs.mkdirSync(path.dirname(filename),{recursive:true,mode:0o700});
  fs.writeFileSync(filename+'.tmp',JSON.stringify(evidence,null,2)+'\n',{mode:0o600});
  fs.renameSync(filename+'.tmp',filename);
}
async function workdayDescriptionAsText(page,html){
  // Browser HTML parsing is read-only and makes no external requests.
  return page.evaluate(value=>{
    const doc=new DOMParser().parseFromString(value,'text/html');
    for(const e of doc.querySelectorAll('script,style,svg'))e.remove();
    return (doc.body?.innerText||doc.body?.textContent||'')
      .replace(/\r/g,'').replace(/\n{3,}/g,'\n\n').trim();
  },html);
}
async function verifyWorkdayRole(page,ctx){
  if(!validUrl(page.url(),true))stop('Cannot verify: application URL does not match '+CONFIG.req);
  const r=await confirmedWorkdayRecord(page,ctx);
  const result={
    requisitionFromUrl:CONFIG.req,
    applicationTitle:r.observed.activeRole,
    configuredTarget:CONFIG.title,
    workdayApiStatus:r.backend.status,
    workdayApiHttpStatus:r.backend.httpStatus,
    apiEndpointsTried:r.backend.attempts,
    workdayApiRequisition:r.backend.jobReqId,
    workdayApiTitle:r.backend.title,
    workdayJobDescriptionCharacters:r.backend.description.length,
    status:r.confirmed?'WORKDAY_REQUISITION_AND_TITLE_VERIFIED':
      'WORKDAY_REQUISITION_OR_TITLE_UNVERIFIED'
  };
  console.log('WORKDAY ROLE VERIFICATION:',JSON.stringify(result,null,2));
  if(r.confirmed) {
    saveVerifiedRoleEvidence(r.backend);
    console.log('BACKEND JOB ID VERIFIED. Next: node workday-agent.js --prepare');
  } else {
    console.log('NOT VERIFIED. Do not run --prepare or --fill; share this output for review.');
  }
  console.log('NO FORM CHANGES, CV REGENERATION OR SUBMISSION.');
  return result.status;
}

async function capturePosting(page,ctx){
  const url=listingUrl(page.url());
  const result=await confirmedWorkdayRecord(page,ctx);
  if(result.confirmed){
    saveVerifiedRoleEvidence(result.backend);
    const description=await workdayDescriptionAsText(page,result.backend.description);
    if(description.length>=450 && /minimum qualifications/i.test(description) &&
       /responsibilities/i.test(description))
      return {url,description,title:result.backend.title,
        backendDescriptionHash:hash(result.backend.description),verifiedBackend:true};
    stop('Backend JR4941 verified, but job description was incomplete. CV preparation blocked.');
  }
  // Legacy Workday listing fallback is permitted only when the exact
  // original title is still displayed in the active application.
  if(!result.observed.activeRole||norm(result.observed.activeRole)!==norm(CONFIG.title))
    stop('Workday requisition/title is unverified. Use --verify-job and share the output.');
  const t=await ctx.newPage();
  try{
    await t.goto(url,{waitUntil:'domcontentloaded',timeout:40000});
    await t.waitForTimeout(2400);
    const v=await t.evaluate(()=>{
      const visible=e=>!!e.getClientRects().length;
      const headings=[...document.querySelectorAll('h1,h2,h3')]
        .filter(visible).map(e=>e.innerText.trim()).filter(Boolean);
      const text=document.body?.innerText||'';
      const sels=['[data-automation-id="jobPostingDescription"]',
        '[data-automation-id="jobPostingDescriptionText"]',
        '[data-automation-id="jobPostingDescriptionContainer"]',
        '[data-automation-id="jobDescription"]'];
      let description=sels.flatMap(sel=>[...document.querySelectorAll(sel)]
        .filter(visible).map(e=>e.innerText.trim()))
        .sort((a,b)=>b.length-a.length)[0]||'';
      if(description.length<450){
        const index=text.indexOf('Join Us!');
        const subsection=index<0?'':text.slice(index);
        const end=subsection.search(/\n(?:Information collected and processed|Thanks for your interest|Similar Jobs)\b/i);
        description=(end>400?subsection.slice(0,end):subsection).trim();
      }
      return {headings,description:description.slice(0,18000),
        closed:/job is no longer available|posting has expired|no longer accepting applications|position has been filled|job is closed/i.test(text)};
    });
    if(v.closed)stop('Workday says this job is closed. Do not apply.');
    if(!v.headings.some(x=>norm(x)===norm(CONFIG.title)))
      stop('Could not verify exact Workday posting title '+CONFIG.req+'. It may be expired.');
    if(v.description.length<500||!/minimum qualifications/i.test(v.description)||
      !/responsibilities/i.test(v.description))
      stop('Could not extract a verified complete Workday JD; CV not overwritten.');
    return {url,description:v.description,title:CONFIG.title,
      backendDescriptionHash:null,verifiedBackend:false};
  }finally{await t.close().catch(()=>{});}
}
async function prepare(page,ctx){
  if(!validUrl(page.url(),true))stop('Wrong Workday requisition.');
  const view=await inspect(page);
  if(view.closed)stop('Workday indicates the application is closed.');
  // Reuse an already audited PDF without spending more AI credits.
  if(fs.existsSync(manifest)){
    try{
      const prior=prepared();
      if(!view.activeRole||norm(view.activeRole)!==norm(prior.roleTitle))
        stop('Prepared CV does not match the current Workday application title.');
      console.log('AUDITED WORKDAY CV ALREADY PREPARED:',prior.cvPath);
      console.log('REUSED: zero AI calls. Run --inspect or --fill.');
      return;
    }catch(e){console.log('Existing CV not reusable:',e.message);}
  }
  // Only modify local job/CV files after source requisition and title pass
  // backend verification (or the strict legacy same-title fallback).
  const jobData=await capturePosting(page,ctx);
  const roleTitle=jobData.title;
  if(!view.activeRole||norm(view.activeRole)!==norm(roleTitle))
    stop('WORKDAY ROLE MISMATCH: active='+view.activeRole+
      ' vs verified job title='+roleTitle+'. No candidate files modified.');
  console.log('VERIFIED WORKDAY JOB:',CONFIG.req,'|',roleTitle,
    '| backend evidence:',jobData.verifiedBackend);
  const job={company:CONFIG.company,title:roleTitle,url:jobData.url,
    description:jobData.description,extractedAt:new Date().toISOString()};
  fs.writeFileSync('current_job.json',JSON.stringify(job,null,2),{mode:0o600});
  const context=createJobContext({source:'Workday',sourceUrl:job.url,sourceJobId:CONFIG.req,
    company:job.company,title:job.title,description:job.description});
  saveJobContext(context);
  console.log('VERIFIED WORKDAY JD:',CONFIG.req,'|',job.description.length,'characters');
  run('tailor-cv.js');
  run('audit-cv.js');
  run('validate-cv.js');
  run('generate-cv.js');
  const cv=read('tailored_cv.json'),audit=read('cv_audit.json');
  const pdf=path.join(__dirname,'CV',safe(CONFIG.company),safe(roleTitle),'Apurva_Singh_CV.pdf');
  if(!fs.existsSync(pdf)||fs.statSync(pdf).size<1000||audit.status!=='PASS'||
      norm(cv.target?.company)!==norm(CONFIG.company)||
      norm(cv.target?.role)!==norm(roleTitle))
    stop('Workday tailored CV failed audit/path/identity checks.');
  const saved={version:2,req:CONFIG.req,host:CONFIG.host,roleTitle,
    verifiedBackend:jobData.verifiedBackend,
    apiDescriptionHash:jobData.backendDescriptionHash,
    contextId:context.id,cvPath:pdf,cvHash:hash(fs.readFileSync(pdf)),
    jobHash:hash(JSON.stringify(job)),preparedAt:new Date().toISOString(),
    submitted:false};
  fs.mkdirSync(path.dirname(manifest),{recursive:true,mode:0o700});
  fs.writeFileSync(manifest+'.tmp',JSON.stringify(saved,null,2)+'\n',{mode:0o600});
  fs.renameSync(manifest+'.tmp',manifest);
  console.log('AUDITED WORKDAY CV READY:',pdf);
  console.log('NEXT: node workday-agent.js --inspect');
}
async function repairFailedAudit(page,ctx){
  if(!validUrl(page.url(),true))stop('Wrong Workday requisition.');
  const visible=await inspect(page);
  const job=read('current_job.json'),cv=read('tailored_cv.json'),audit=read('cv_audit.json');
  if(visible.closed||!visible.activeRole||!validUrl(job.url,true)||
     norm(job.company)!==norm(CONFIG.company)||norm(job.title)!==norm(visible.activeRole)||
     norm(cv.target?.company)!==norm(job.company)||norm(cv.target?.role)!==norm(job.title))
    stop('Saved job, current application and tailored CV do not match. No repair.');
  if(audit.status!=='FAIL'||!Array.isArray(audit.unsupportedClaims)||
     !audit.unsupportedClaims.length||
     audit.unsupportedClaims.some(x=>!/\bactivation\b/i.test(String(x.claim||'')+' '+String(x.reason||''))))
    stop('Only activation-related factual audit failures are eligible for this repair.');
  const identity=await confirmedWorkdayRecord(page,ctx);
  if(!identity.confirmed||norm(identity.backend.title)!==norm(job.title))
    stop('Workday requisition/title not backend-verified. No repair.');
  const currentJD=await workdayDescriptionAsText(page,identity.backend.description);
  if(currentJD!==job.description)stop('JD changed since tailoring. No repair.');
  console.log('REPAIRING AUDIT-REJECTED ACTIVATION CLAIM ONLY:',CONFIG.req);
  run('repair-cv.js');
  run('audit-cv.js');
  run('validate-cv.js');
  run('generate-cv.js');
  const after=read('cv_audit.json'),afterCV=read('tailored_cv.json');
  const pdf=path.join(__dirname,'CV',safe(CONFIG.company),safe(job.title),'Apurva_Singh_CV.pdf');
  if(after.status!=='PASS'||!Array.isArray(after.unsupportedClaims)||after.unsupportedClaims.length||
     norm(afterCV.target?.company)!==norm(job.company)||
     norm(afterCV.target?.role)!==norm(job.title)||!fs.existsSync(pdf)||
     fs.statSync(pdf).size<1000||
     fs.statSync(pdf).mtimeMs<Date.parse(job.extractedAt)-2000)
    stop('Repaired CV did not pass fresh audit, identity, or PDF freshness checks.');
  saveVerifiedRoleEvidence(identity.backend);
  const context=createJobContext({source:'Workday',sourceUrl:job.url,
    sourceJobId:CONFIG.req,company:job.company,title:job.title,description:job.description});
  saveJobContext(context);
  const record={version:2,req:CONFIG.req,host:CONFIG.host,roleTitle:job.title,
    verifiedBackend:true,apiDescriptionHash:hash(identity.backend.description),
    contextId:context.id,cvPath:pdf,cvHash:hash(fs.readFileSync(pdf)),
    jobHash:hash(JSON.stringify(job)),preparedAt:new Date().toISOString(),submitted:false};
  fs.mkdirSync(path.dirname(manifest),{recursive:true,mode:0o700});
  fs.writeFileSync(manifest+'.tmp',JSON.stringify(record,null,2)+'\n',{mode:0o600});
  fs.renameSync(manifest+'.tmp',manifest);
  console.log('AUDITED WORKDAY CV READY:',pdf);
  console.log('NEXT: node workday-agent.js --fill');
}
function prepared(){
  if(!fs.existsSync(manifest))stop('No job-specific Workday CV. Run --prepare first.');
  const m=JSON.parse(fs.readFileSync(manifest,'utf8'));
  if(m.submitted!==false||m.version!==2||m.req!==CONFIG.req||
    m.host!==CONFIG.host||!m.roleTitle||!fs.existsSync(m.cvPath))
    stop('Saved Workday manifest invalid or outdated. Run --prepare again.');
  const j=read('current_job.json'),cv=read('tailored_cv.json'),audit=read('cv_audit.json');
  if(!validUrl(j.url,true)||norm(j.company)!==norm(CONFIG.company)||
    norm(j.title)!==norm(m.roleTitle)||norm(cv.target?.company)!==norm(j.company)||
    norm(cv.target?.role)!==norm(j.title)||audit.status!=='PASS'||
    m.jobHash!==hash(JSON.stringify(j))||
    m.cvHash!==hash(fs.readFileSync(m.cvPath)))
    stop('Prepared CV/job/audit mismatch; do not fill this Workday form.');
  if(norm(m.roleTitle)!==norm(CONFIG.title)){
    // A retitled job can only be used if the same-origin Workday backend
    // verified the new title and exact requisition, never by URL alone.
    if(!m.verifiedBackend||!m.apiDescriptionHash)
      stop('Unverified Workday role title changed. Refusing to use prepared CV.');
    const evidenceFile=path.join(__dirname,'application_sessions',
      'workday-JR4941-role-evidence.json');
    if(!fs.existsSync(evidenceFile))
      stop('Backend job identity evidence missing. Run --verify-job again.');
    const evidence=JSON.parse(fs.readFileSync(evidenceFile,'utf8'));
    if(evidence.submitted!==false||evidence.version!==1||
       evidence.req!==CONFIG.req||norm(evidence.apiTitle)!==norm(m.roleTitle)||
       evidence.apiDescriptionHash!==m.apiDescriptionHash)
      stop('Workday evidence/target disagreement. Refusing to use CV.');
  }
  return m;
}
// Unique, exact personal-field matching. Never touch dropdowns, screening,
// gender, citizenship, consent, experience, or education without live inspection.
async function fill(page){
  if(!validUrl(page.url(),true))stop('Active tab does not match Workday JR4941.');
  const cvManifest=prepared();
  const snap=await inspect(page);
  if(snap.closed)stop('Job appears closed.');
  if(!snap.activeRole||norm(snap.activeRole)!==norm(cvManifest.roleTitle))
    stop('WORKDAY ROLE MISMATCH: visible='+snap.activeRole+
      ' vs audited CV target='+cvManifest.roleTitle+
      '. No personal details filled. Verify job identity first.');
  if(snap.password||snap.security)
    stop('Workday login/verification is required. Complete it manually.');
  if(!/my information|personal information|contact information/i.test(snap.headings.join(' | ')))
    stop('Workday personal details stage not verified; inspect and share field list first.');
  const personal=read('profile.json').personal||{};
  const names=String(personal.fullName||'').trim().split(/\s+/);
  if(names.length<2||!personal.email||!personal.phone)
    stop('profile.json personal name/email/phone missing.');
  const values=new Map([
    ['first name',names[0]],['firstname',names[0]],
    ['last name',names.slice(1).join(' ')],['lastname',names.slice(1).join(' ')],
    ['email',personal.email],['email address',personal.email],['emailaddress',personal.email],
    ['phone number',String(personal.phone).replace(/\D/g,'').slice(-10)],
    ['phone number mobile',String(personal.phone).replace(/\D/g,'').slice(-10)],
    ['mobile phone number',String(personal.phone).replace(/\D/g,'').slice(-10)],
    ['phonenumber',String(personal.phone).replace(/\D/g,'').slice(-10)],
    ['mobilephonenumber',String(personal.phone).replace(/\D/g,'').slice(-10)]
  ]);
  const inputs=page.locator('input:not([type="hidden"]):not([type="file"]):not([type="radio"]):not([type="checkbox"])');
  const groups=new Map();
  for(let i=0;i<await inputs.count();i++){
    const field=inputs.nth(i);
    if(!await field.isVisible().catch(()=>false))continue;
    const info=await field.evaluate(e=>{
      const labels=[...(e.labels||[])].map(l=>l.innerText.trim()).filter(Boolean);
      let name=labels.length===1?labels[0]:e.getAttribute('aria-label')||'';
      if(!name){
        const id=e.getAttribute('data-automation-id')||'';
        if(/^(firstName|lastName|email|emailAddress|phoneNumber|mobilePhoneNumber)$/.test(id))name=id;
      }
      if(!name){
        let p=e.parentElement;
        for(let j=0;j<3&&p;j++,p=p.parentElement){
          const labs=[...p.querySelectorAll('label')];
          if(labs.length===1&&p.querySelectorAll('input,textarea,select').length===1){
            name=labs[0].innerText.trim();break;
          }
        }
      }
      return {name,type:e.type};
    });
    if(!['text','email','tel'].includes(info.type))continue;
    const label=norm(info.name);
    const value=values.get(label)||values.get(label.replace(/\s/g,''));
    if(!value)continue;
    if(!groups.has(label))groups.set(label,[]);
    groups.get(label).push({field,value});
  }
  let written=0;
  for(const [label,candidates] of groups){
    if(candidates.length!==1){console.log('SKIP ambiguous:',label);continue;}
    const {field,value}=candidates[0];
    const original=await field.inputValue().catch(()=>null);
    if(original===null||original.trim()){console.log('KEEP existing:',label);continue;}
    await field.fill(String(value));
    if((await field.inputValue())!==String(value))
      stop('Field verification failed: '+label);
    console.log('FILLED:',label,'(value withheld)');
    written++;
  }
  console.log('SAFE PERSONAL FIELDS FILLED:',written);
  console.log('Resume, education, experience, unknown choices and final submission remain for review.');
  console.log('No Next, Review or Submit button was clicked.');
}
// One resumable entry point. Stage detection always uses the live page,
// never a local progress counter. Navigation and submission remain manual.
async function applyFromCurrentStage(page,ctx){
  let state=await inspect(page);
  if(state.closed||state.password||state.security)
    stop('Workday closed or login/verification required; manual action needed.');
  let cv;
  try{cv=prepared();}catch(e){
    console.log('APPLY: Audited CV unavailable; attempting identity-verified preparation.');
    await prepare(page,ctx);
    cv=prepared();
    state=await inspect(page);
  }
  if(!validUrl(page.url(),true)||!state.activeRole||
     norm(state.activeRole)!==norm(cv.roleTitle))
    stop('APPLY: Active Workday job differs from prepared audited CV.');
  const stages=[
    {name:'My Information',re:/^(my information|personal information)$/i},
    {name:'My Experience',re:/^my experience$/i},
    {name:'Application Questions',re:/^(application questions|questions)$/i},
    {name:'Voluntary Disclosures',re:/^(voluntary disclosures|voluntary disclosure|self identification)$/i},
    {name:'Review',re:/^(review|review and submit)$/i}
  ];
  const headings=state.headings.map(x=>x.trim());
  const matches=stages.filter(x=>headings.some(h=>x.re.test(h)));
  if(matches.length!==1)
    stop('APPLY: Cannot uniquely determine current stage: '+JSON.stringify(headings));
  const stage=matches[0].name;
  console.log('APPLY RESUME STAGE:',stage,'| job:',CONFIG.req);
  if(stage==='My Information'){
    await fill(page);
    console.log('APPLY NEXT ACTION: Review My Information and advance manually once complete.');
  }else if(stage==='My Experience'){
    await experience(page,{inspect,prepared,validUrl,config:CONFIG},['--setup']);
    console.log('APPLY NEXT ACTION: Review remaining My Experience issues and advance manually once complete.');
  }else{
    const unanswered=(state.radioGroups||[]).filter(x=>!x.answered).map(x=>x.question);
    console.log('APPLY CURRENT-STAGE REVIEW:',JSON.stringify({
      stage,requiredPending:state.requiredPending,
      unansweredQuestions:unanswered,buttons:state.buttons,
      navigationAllowed:false,submitted:false
    }));
    console.log('APPLY NEXT ACTION: Review and complete this stage manually; no automated answers or submission.');
  }
  console.log('APPLY PAUSED AT CURRENT STAGE. NO NEXT OR FINAL SUBMISSION.');
}
// Generic applications use the standalone adapter; legacy JR4941 modes remain unchanged.
if(require.main===module && ['--apply','--easy-apply'].includes(process.argv[2])){
  require('./application-agent').run().catch(e=>{
    console.error('\nSTOPPED:',e.message);process.exitCode=1;
  });
}
if(require.main===module && !['--apply','--easy-apply'].includes(process.argv[2])) (async()=>{
  const mode=process.argv[2]||'--inspect';
  if(!['--inspect','--verify-job','--prepare','--repair-cv','--fill','--continue','--experience','--apply','--easy-apply'].includes(mode))
    stop('Usage: node workday-agent.js --apply | --easy-apply | --inspect | --verify-job | --prepare | --repair-cv | --fill | --continue | --experience [--fill-work | --add-next-work | --add-all-work | --upload-cv | --open-work]');
  await connect(async(page,ctx)=>{
    console.log('\n=== WORKDAY '+CONFIG.req+': '+mode+' ===');
    console.log('PAGE:',new URL(page.url()).origin+new URL(page.url()).pathname);
    if(mode==='--inspect'){
      const state=await inspect(page);
      let verifiedPrepared=null;
      try{verifiedPrepared=prepared();}catch{ /* no prepared CV or audit failed */ }
      if(verifiedPrepared&&state.activeRole&&
         norm(state.activeRole)===norm(verifiedPrepared.roleTitle))
        console.log('CV TARGET VERIFIED:',verifiedPrepared.roleTitle,
          '| requisition:',CONFIG.req,'| audited CV available');
      else if(state.activeRole && norm(state.activeRole)!==norm(CONFIG.title))
        console.log('WARNING: Visible Workday role differs from original URL title:',
          state.activeRole,'| original:',CONFIG.title,
          '| Run --verify-job or --prepare before filling.');
      if(state.radioGroups?.length)
        console.log('QUESTIONS FOUND:',JSON.stringify(state.radioGroups));
      console.log('READ-ONLY WORKDAY FIELD DIAGNOSTIC (no values):');
      console.log(JSON.stringify(state,null,2));
      console.log('NO AI CALLS, FORM CHANGES OR SUBMISSION.');
    }else if(mode==='--apply'||mode==='--easy-apply')await applyFromCurrentStage(page,ctx);
    else if(mode==='--verify-job')await verifyWorkdayRole(page,ctx);
    else if(mode==='--prepare')await prepare(page,ctx);
    else if(mode==='--repair-cv')await repairFailedAudit(page,ctx);
    else if(mode==='--continue')await advanceMyInformation(page,
      {inspect,prepared,validUrl,config:CONFIG},process.argv.slice(3));
    else if(mode==='--experience')await experience(page,
      {inspect,prepared,validUrl,config:CONFIG},process.argv.slice(3));
    else await fill(page);
  },mode!=='--inspect');
})().catch(e=>{console.error('\nSTOPPED:',e.message);process.exitCode=1;});

module.exports={validUrl,listingUrl,CONFIG};
