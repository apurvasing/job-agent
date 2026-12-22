'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {chromium}=require('playwright');
const state=require('./easy-apply-state');
const {prepareIsolatedCV}=require('./v2-cv-preparer');
const {resolveVerifiedJobDescription}=require('./v2-job-description');
const linkedinUI=require('./linkedin-easy-apply-shared');
const {run}=require('./v2-easy-apply-worker');
const CDP=process.env.JOB_AGENT_CDP||'http://127.0.0.1:9222';
const hash=s=>crypto.createHash('sha256').update(String(s)).digest('hex');
function linkedInJobId(rawUrl){
 try{
  const url=new URL(rawUrl);
  if(url.hostname.toLowerCase()!=='linkedin.com'&&!url.hostname.toLowerCase().endsWith('.linkedin.com'))return null;
  return url.pathname.match(/\/jobs\/view\/(\d+)(?:\/|$)/)?.[1]||null;
 }catch{return null;}
}
const normalizeIdentityText=value=>String(value||'').replace(/\s+/g,' ').trim().toLowerCase();
const normalizeEmployerIdentity=value=>normalizeIdentityText(value).replace(/[.,]/g,' ')
 .replace(/\b(incorporated|inc|llc|ltd|limited|corp|corporation|company|co)\b/g,' ')
 .replace(/\s+/g,' ').trim();
function trailingDocumentTitleEmployer(rawTitle){
 const title=String(rawTitle||'').replace(/\s+/g,' ').trim()
  .replace(/\s*[|–—-]\s*LinkedIn\s*$/i,'').trim();
 const separator=title.lastIndexOf('|');
 if(separator<0)return null;
 const jobTitle=title.slice(0,separator).trim(),company=title.slice(separator+1).trim();
 return jobTitle&&company?{jobTitle,company}:null;
}
function compareJobIdentity(saved,live){
 const savedId=String(saved.jobId||''),liveId=linkedInJobId(live.url);
 const savedTitle=String(saved.title||''),rawLiveTitle=String(live.title||live.documentTitle||'');
 const savedCompany=String(saved.company||''),liveCompany=String(live.company||'');
 const titleSuffix=trailingDocumentTitleEmployer(live.documentTitle||rawLiveTitle);
 const normalizedSavedCompany=normalizeEmployerIdentity(savedCompany);
 const suffixMatchesSaved=!!(titleSuffix&&normalizedSavedCompany&&
  normalizeEmployerIdentity(titleSuffix.company)===normalizedSavedCompany);
 let comparedTitle=rawLiveTitle;
 if(suffixMatchesSaved){
  const candidateSuffix=trailingDocumentTitleEmployer(rawLiveTitle);
  if(candidateSuffix&&normalizeEmployerIdentity(candidateSuffix.company)===normalizedSavedCompany)comparedTitle=candidateSuffix.jobTitle;
 }
 const titlePass=normalizeIdentityText(comparedTitle)===normalizeIdentityText(savedTitle);
 const normalizedLiveCompany=normalizeEmployerIdentity(liveCompany);
 const candidateMatchesSaved=!!(normalizedLiveCompany&&normalizedSavedCompany&&
  (normalizedLiveCompany.includes(normalizedSavedCompany)||normalizedSavedCompany.includes(normalizedLiveCompany)));
 // A visible/structured company candidate is authoritative when present. Only
 // use the document-title suffix if no such candidate was found.
 const employerEvidence=liveCompany?candidateMatchesSaved:suffixMatchesSaved;
 const employerValue=liveCompany||titleSuffix?.company||'';
 const employerSource=liveCompany?(live.companySource||'company candidate'):
  suffixMatchesSaved?'document.title suffix':null;
 return {
  jobId:{saved:savedId,live:liveId,pass:!!savedId&&liveId===savedId},
  title:{saved:savedTitle,live:comparedTitle,rawLive:rawLiveTitle,pass:titlePass},
  employer:{saved:savedCompany,live:employerValue,source:employerSource,pass:employerEvidence}
 };
}
function compareDiagnosticIdentity(saved,live){
 return compareJobIdentity(saved,live);
}
function extractLiveJobIdentity(){
 const tidy=value=>String(value||'').replace(/\s+/g,' ').trim();
 const visible=element=>!!element.getClientRects().length&&
  getComputedStyle(element).visibility!=='hidden'&&getComputedStyle(element).display!=='none';
 const collect=(selectors,kind)=>{
  const result=[];
  for(const selector of selectors){
   for(const element of document.querySelectorAll(selector)){
    const value=tidy(element.innerText||element.textContent||element.getAttribute('content'));
    if(value)result.push({source:selector,value,visible:visible(element),kind});
   }
  }
  return result;
 };
 const titleCandidates=collect([
  '.job-details-jobs-unified-top-card__job-title',
  '.jobs-unified-top-card__job-title',
  '.job-details-jobs-unified-top-card__job-title-link',
  'main h1'
 ],'dom');
 const companyCandidates=collect([
  '.job-details-jobs-unified-top-card__company-name',
  '.jobs-unified-top-card__company-name',
  '[data-tracking-control-name="public_jobs_topcard-org-name"]'
 ],'dom');
 const structured=[];
 for(const script of document.querySelectorAll('script[type="application/ld+json"]')){
  try{
   const parsed=JSON.parse(script.textContent||'null');
   const entries=Array.isArray(parsed)?parsed:[parsed];
   const visit=value=>{
    if(!value||typeof value!=='object')return;
    if(Array.isArray(value)){value.forEach(visit);return;}
    const types=Array.isArray(value['@type'])?value['@type']:[value['@type']];
    if(types.includes('JobPosting')){
     if(value.title)structured.push({kind:'title',source:'jsonld:JobPosting.title',value:tidy(value.title),visible:null});
     const organization=value.hiringOrganization;
     const name=typeof organization==='string'?organization:organization?.name;
     if(name)structured.push({kind:'company',source:'jsonld:JobPosting.hiringOrganization.name',value:tidy(name),visible:null});
    }
    Object.values(value).forEach(visit);
   };
   entries.forEach(visit);
  }catch{}
 }
 const meta=(selector,source,kind)=>{
  const value=tidy(document.querySelector(selector)?.getAttribute('content'));
  return value?[{kind,source,value,visible:null}]:[];
 };
 const titleMeta=[
  ...meta('meta[property="og:title"]','meta:og:title','title'),
  ...meta('meta[name="twitter:title"]','meta:twitter:title','title')
 ];
 const rawDocumentTitle=tidy(document.title);
 const pageTitle=rawDocumentTitle.replace(/\s*[|–—-]\s*LinkedIn\s*$/i,'').trim();
 if(pageTitle)titleMeta.push({kind:'title',source:'document.title',value:pageTitle,visible:null});
 return {url:location.href,documentTitle:rawDocumentTitle,titleCandidates,companyCandidates,
  structuredCandidates:structured,titleMetaCandidates:titleMeta};
}
function selectIdentityCandidate(candidates){
 return (candidates||[]).find(candidate=>candidate.value&&candidate.visible===true)||
  (candidates||[]).find(candidate=>candidate.value&&candidate.visible===null)||
  (candidates||[]).find(candidate=>candidate.value)||null;
}
async function readLiveJobIdentity(page){
 let extracted=await page.evaluate(extractLiveJobIdentity);
 // LinkedIn sometimes hydrates the job-details card after the initial document shell.
 // Wait briefly for a visible job-specific title before using metadata fallbacks.
 for(let attempt=0;attempt<6&&!extracted.titleCandidates.some(x=>x.value&&x.visible===true);attempt++){
  await page.waitForTimeout(500);
  extracted=await page.evaluate(extractLiveJobIdentity);
 }
 const titleCandidates=[...extracted.titleCandidates,
  ...extracted.structuredCandidates.filter(x=>x.kind==='title'),
  ...extracted.titleMetaCandidates];
 const companyCandidates=[...extracted.companyCandidates,
  ...extracted.structuredCandidates.filter(x=>x.kind==='company')];
 const title=selectIdentityCandidate(titleCandidates);
 const company=selectIdentityCandidate(companyCandidates);
 return {...extracted,title:title?.value||'',titleSource:title?.source||null,
  company:company?.value||'',companySource:company?.source||null,
  titleCandidates,companyCandidates};
}
function atomic(file,value){
 const temp=file+'.'+process.pid+'.tmp';
 fs.writeFileSync(temp,JSON.stringify(value,null,2)+'\n',{mode:0o600});
 fs.renameSync(temp,file);
}
async function diagnoseJobIdentity(jobId){
 if(!/^\d{6,20}$/.test(String(jobId||'')))throw new Error('A numeric LinkedIn job ID is required for identity diagnosis.');
 // Read the queue file directly: state helpers may create directories or write
 // audit/state metadata, which this diagnostic must never do.
 const queue=JSON.parse(fs.readFileSync(path.join(state.ROOT,'queue.json'),'utf8'));
 const saved=queue.jobs.find(job=>String(job.jobId)===String(jobId));
 if(!saved)throw new Error('Job ID is not present in the saved V2 queue.');
 if(linkedInJobId(saved.url)!==String(jobId))throw new Error('Saved URL is not a LinkedIn job URL matching the requested job ID.');
 const browser=await chromium.connectOverCDP(CDP);
 try{
  const context=browser.contexts()[0];
  if(!context)throw new Error('No Chrome context is available.');
  const page=await context.newPage();
  try{
   await page.goto(saved.url,{waitUntil:'domcontentloaded',timeout:45000});
   await page.waitForTimeout(1200);
   const live=await readLiveJobIdentity(page);
   const checks=compareDiagnosticIdentity(saved,live);
   const result={savedUrl:saved.url,liveUrl:live.url,checks,
    evidence:{titleSource:live.titleSource,companySource:live.companySource,
     titleCandidates:live.titleCandidates,companyCandidates:live.companyCandidates},
    allPassed:Object.values(checks).every(check=>check.pass)};
   console.log('V2 READ-ONLY JOB IDENTITY DIAGNOSTIC\n'+JSON.stringify(result,null,2));
   return result;
  }finally{if(!page.isClosed())await page.close().catch(()=>{});}
 }finally{await browser.close().catch(()=>{});}
}
async function selectMatchingJobPage(context,jobId,{scanModalFn=linkedinUI.scanModal}={}){
 const matching=context.pages().filter(page=>!page.isClosed()&&linkedInJobId(page.url())===String(jobId));
 if(matching.length===0)return {page:null,reused:false,reason:null};
 if(matching.length===1)return {page:matching[0],reused:true,reason:null};
 const modalPages=[];
 for(const page of matching){
  try{if((await scanModalFn(page,{verification:'worker'})).root)modalPages.push(page);}catch{}
 }
 if(modalPages.length===1)return {page:modalPages[0],reused:true,reason:null};
 return {page:null,reused:false,reason:'Multiple open tabs match this LinkedIn job; no unique active application tab could be verified.'};
}
async function runReadyApplications(options={}){
 const limit=Math.max(1,Math.min(1000,Number(options.limit)||1000));
 const ready=state.summary().jobs.filter(j=>{
  if(j.status!=='READY_FOR_REVIEW'||j.saved!==true||!j.easyApply||j.expired||j.alreadyApplied)return false;
  const checkpoint=path.join(state.ROOT,'jobs',j.jobId,'worker-state.json');
  try{return JSON.parse(fs.readFileSync(checkpoint,'utf8')).applicationCheckpoint?.finalReviewReached!==true;}
  catch{return true;}
 }).slice(0,limit);
 if(!ready.length){console.log('No READY_FOR_REVIEW jobs. Run --prepare first.');return;}
 const browser=await chromium.connectOverCDP(CDP);
 try{
  const contexts=browser.contexts();
  if(!contexts.length)throw new Error('No Chrome context is available.');
  const context=contexts[0],results=[];
  for(const job of ready){
   const dir=path.join(state.ROOT,'jobs',job.jobId);
   const workerFile=path.join(dir,'worker-state.json');
   const workerState=fs.existsSync(workerFile)?JSON.parse(fs.readFileSync(workerFile,'utf8')):{};
   let description;
   try{description=resolveVerifiedJobDescription(job,__dirname).jobDescription;}
   catch(error){state.updateStatus(job.jobId,'NEEDS_INPUT',{note:String(error.message||error).slice(0,240)});continue;}
   const identity={marker:job.jobId,key:job.jobId};
   const liveState={...workerState,jobDescription:description,descriptionHash:hash(description),
    detectedTitle:job.title+' | '+job.company,employer:job.company};
   const save=()=>atomic(workerFile,liveState);
   const selected=await selectMatchingJobPage(context,job.jobId);
   if(selected.reason){
    const hasCheckpoint=workerState.applicationCheckpoint?.jobId===job.jobId&&workerState.applicationCheckpoint?.submitted!==true;
    state.updateStatus(job.jobId,hasCheckpoint?'PAUSED':'NEEDS_INPUT',{note:selected.reason});
    results.push({jobId:job.jobId,status:hasCheckpoint?'PAUSED':'NEEDS_INPUT',reason:selected.reason,submitted:false});
    continue;
   }
   const reusedPage=selected.reused;
   const page=selected.page||await context.newPage();
   try{
    if(!reusedPage){
     await page.goto('https://www.linkedin.com/jobs/view/'+job.jobId+'/',{waitUntil:'domcontentloaded',timeout:45000});
     await page.waitForTimeout(1200);
    }
    const live=await readLiveJobIdentity(page);
    const identityChecks=compareJobIdentity(job,live);
    if(!identityChecks.jobId.pass)
      throw new Error('Active tab does not match queued LinkedIn job ID.');
    if(!identityChecks.title.pass)
      throw new Error('Live job title mismatch; refusing to open application.');
    if(!identityChecks.employer.pass)
      throw new Error('Live employer mismatch; refusing to open application.');
    const provider=(_base,_identity,_state)=>{
     const cv=prepareIsolatedCV(__dirname,{...job,jobDescription:description});
     return {valid:true,pdf:cv.pdf,reused:cv.reused};
    };
    const result=await run(page,__dirname,identity,liveState,save,provider);
    const note=result.reason||result.status;
    if(result.status==='review-needed'){
     liveState.applicationCheckpoint={...(liveState.applicationCheckpoint||{}),jobId:job.jobId,finalReviewReached:true,submitted:false,updatedAt:new Date().toISOString()};
     save();
     state.updateStatus(job.jobId,'READY_FOR_REVIEW',{note:'LinkedIn final review reached. User must inspect and submit manually.'});
    }else{
     const hasCheckpoint=!!(liveState.applicationCheckpoint &&
       liveState.applicationCheckpoint.jobId===job.jobId &&
       liveState.applicationCheckpoint.submitted!==true);
     state.updateStatus(job.jobId,hasCheckpoint?'PAUSED':'NEEDS_INPUT',{
      note:String(note).slice(0,260)
     });
    }
    results.push({jobId:job.jobId,title:job.title,company:job.company,...result,submitted:false});
   }catch(error){
    state.updateStatus(job.jobId,'NEEDS_INPUT',{note:String(error.message||error).slice(0,260)});
    results.push({jobId:job.jobId,status:'NEEDS_INPUT',reason:String(error.message||error),submitted:false});
   }finally{if(!reusedPage&&!page.isClosed())await page.close().catch(()=>{});}
  }
  console.log('V2 APPLICATION RUN RESULTS\\n'+JSON.stringify(results,null,2));
  console.log('Safety boundary: no final Submit/Send/confirmation control was clicked.');
 }finally{await browser.close().catch(()=>{});}
}
module.exports={runReadyApplications,diagnoseJobIdentity,compareJobIdentity,compareDiagnosticIdentity,linkedInJobId,readLiveJobIdentity,extractLiveJobIdentity,selectIdentityCandidate,selectMatchingJobPage};
