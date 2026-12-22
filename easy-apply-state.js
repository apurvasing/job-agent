'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = process.env.JOB_AGENT_V2_ROOT || path.join(__dirname, 'application_sessions', 'easy_apply_v2');
const QUEUE = path.join(ROOT, 'queue.json');
const STATUSES = new Set(['PENDING','PREPARING','READY_FOR_REVIEW','NEEDS_INPUT','PAUSED','SKIPPED','FAILED','SUBMITTED']);
const hash = value => crypto.createHash('sha256').update(String(value)).digest('hex');
const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
// LinkedIn may add/remove legal suffixes between Saved Jobs and job-detail views.
// These suffixes do not change the employer identity for a stable LinkedIn job ID.
function normalizeCompanyIdentity(value){
  return clean(value).toLowerCase().replace(/[.,]/g,' ')
    .replace(/\b(incorporated|inc|llc|ltd|limited|corp|corporation|company|co)\b/g,' ')
    .replace(/\s+/g,' ').trim();
}
function hasVerifiedPreparedCv(job){
  const cvRoot=path.join(ROOT,'jobs',String(job.jobId),'cv');
  const capture=readJson(path.join(cvRoot,'current_job.json'),null);
  const audit=readJson(path.join(cvRoot,'cv_audit.json'),null);
  if(!capture||String(capture.jobId)!==String(job.jobId)||
    clean(capture.title).toLowerCase()!==clean(job.title).toLowerCase()||
    normalizeCompanyIdentity(capture.company)!==normalizeCompanyIdentity(job.company)||
    audit?.status!=='PASS') return false;
  const hasPdf=dir=>{
    if(!fs.existsSync(dir))return false;
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
      const full=path.join(dir,entry.name);
      if(entry.isFile()&&entry.name.toLowerCase().endsWith('.pdf'))return true;
      if(entry.isDirectory()&&hasPdf(full))return true;
    }
    return false;
  };
  return hasPdf(path.join(cvRoot,'CV'));
}
function ensureRoot(){ fs.mkdirSync(path.join(ROOT,'jobs'), {recursive:true, mode:0o700}); }
function readJson(file, fallback){
  try { return JSON.parse(fs.readFileSync(file,'utf8')); }
  catch (error) { if(error.code === 'ENOENT') return fallback; throw error; }
}
function atomicWrite(file, value){
  ensureRoot();
  const temp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(value,null,2)+'\n', {mode:0o600});
  fs.renameSync(temp,file);
}
function appendAudit(event,job,details={}){
  ensureRoot();
  const record={timestamp:new Date().toISOString(),event:String(event).slice(0,60),
    jobId:String(job.jobId),title:clean(job.title).slice(0,160),company:clean(job.company).slice(0,120),
    status:String(job.status||''),reason:clean(details.note||'').slice(0,240)};
  fs.appendFileSync(path.join(ROOT,'audit.jsonl'),JSON.stringify(record)+'\n',{mode:0o600});
}
function jobKey(job){
  const id = String(job.jobId || '').match(/^\d{6,20}$/)?.[0];
  if(!id) throw new Error('A verified LinkedIn numeric job ID is required.');
  return id;
}
function loadQueue(){
  ensureRoot();
  const queue = readJson(QUEUE,{version:2,updatedAt:null,jobs:[]});
  if(queue.version !== 2 || !Array.isArray(queue.jobs)) throw new Error('V2 queue schema is invalid.');
  return queue;
}
function saveQueue(queue){
  queue.updatedAt = new Date().toISOString();
  atomicWrite(QUEUE,queue);
  return queue;
}
function upsertSavedJobs(jobs, options={}){
  const queue = loadQueue();
  const byId = new Map(queue.jobs.map(job => [job.jobId,job]));
  const seen=new Set();
  for(const source of jobs){
    seen.add(jobKey(source));
    const jobId = jobKey(source);
    const previous = byId.get(jobId);
    const fingerprint = hash([jobId,clean(source.title).toLowerCase(),clean(source.company).toLowerCase()].join('|'));
    // Fingerprints are versioned implementation details, not identity. Compare the
    // stable LinkedIn ID plus title and normalized employer (legal suffixes ignored).
    const sameIdentity = !!previous && previous.jobId === jobId &&
      clean(previous.title).toLowerCase() === clean(source.title).toLowerCase() &&
      normalizeCompanyIdentity(previous.company) === normalizeCompanyIdentity(source.company);
    // Keep job-specific capture/CV/checkpoint metadata only when the LinkedIn
    // identity is unchanged. A changed title/company/URL must not reuse stale JD data.
    const record = {
      ...(sameIdentity ? previous : {}),
      jobId, title:clean(source.title), company:clean(source.company),
      url:String(source.url), easyApply:source.easyApply === true,
      expired:source.expired === true, alreadyApplied:source.alreadyApplied === true,
      saved:true, source:'linkedin-saved-jobs', fingerprint,
      firstSeenAt:previous?.firstSeenAt || new Date().toISOString(),
      lastSeenAt:new Date().toISOString(),
      status:previous?.status || 'PENDING',
      submitted:previous?.submitted === true
    };
    if(previous?.saved===false && previous.status==='SKIPPED' && /no longer present in the completed Saved Jobs inventory/i.test(previous.details||'')) {
      record.status='PENDING';
      delete record.details;
    }
    if(previous && !sameIdentity){
      record.status = 'NEEDS_INPUT';
      record.identityChanged = true;
    } else if(previous && sameIdentity && previous.identityChanged === true) {
      // Clear a prior mismatch only when an independently captured job record,
      // passing factual audit and generated PDF all match this exact LinkedIn job.
      // Without that evidence, keep the record blocked for explicit review.
      if(hasVerifiedPreparedCv(record)){
        delete record.identityChanged;
        record.status = 'READY_FOR_REVIEW';
        delete record.details;
      } else {
        record.status = 'NEEDS_INPUT';
        record.identityChanged = true;
        record.details = 'Identity recovery requires a matching captured job, passing CV audit and generated PDF; explicit review required.';
      }
    }
    if(previous?.submitted === true || previous?.status === 'SUBMITTED') {
      record.status = 'SUBMITTED';
      record.submitted = true;
    }
    if((!record.easyApply || record.expired || record.alreadyApplied) && record.status === 'PENDING') {
      record.status = 'SKIPPED';
      record.details = record.alreadyApplied ? 'LinkedIn card indicates already applied' :
        record.expired ? 'LinkedIn card indicates job is unavailable' : 'Not marked Easy Apply';
    }
    byId.set(jobId,record);
    const jobDir = path.join(ROOT,'jobs',jobId);
    fs.mkdirSync(jobDir,{recursive:true,mode:0o700});
    atomicWrite(path.join(jobDir,'job.json'),record);
  }
  if(options.complete===true){
    for(const record of byId.values()){
      if(!seen.has(record.jobId)&&record.saved===true){
        record.saved=false;
        if(record.status==='PENDING'){record.status='SKIPPED';record.details='No longer present in the completed Saved Jobs inventory.';}
        atomicWrite(path.join(ROOT,'jobs',record.jobId,'job.json'),record);
      }
    }
  }
  queue.jobs = [...byId.values()].sort((a,b)=>a.jobId.localeCompare(b.jobId));
  return saveQueue(queue);
}
function recoverIdentityChanges(){
  const queue=loadQueue();
  const recovered=[];
  for(const job of queue.jobs){
    if(job.status!=='NEEDS_INPUT'||job.identityChanged!==true) continue;
    if(job.submitted===true||job.status==='SUBMITTED') throw new Error('Refusing to recover a submitted job.');
    if(!/^\d{6,20}$/.test(String(job.jobId))||!clean(job.title)||!clean(job.company))
      throw new Error('Refusing recovery: a job is missing a verified ID, title, or employer.');
    job.status=(job.easyApply===true&&!job.expired&&!job.alreadyApplied&&job.saved===true)?'PENDING':'SKIPPED';
    job.details=job.status==='PENDING'?'Recovered after confirming current Saved Jobs identity; preparation has not started.':'Not eligible for Easy Apply processing after identity recovery.';
    delete job.identityChanged;
    job.updatedAt=new Date().toISOString();
    atomicWrite(path.join(ROOT,'jobs',job.jobId,'job.json'),job);
    recovered.push({jobId:job.jobId,status:job.status});
  }
  saveQueue(queue);
  return recovered;
}
function grantOnePreparationRetry(jobId, expectedCompany){
  const id=String(jobId);
  if(id!=='4492573387'||clean(expectedCompany)!=='Modlix')
    throw new Error('This one-time recovery is restricted to Modlix job 4492573387.');
  const queue=loadQueue();
  const job=queue.jobs.find(item=>item.jobId===id);
  if(!job) throw new Error('Modlix job 4492573387 is not present in the V2 queue.');
  if(job.status!=='NEEDS_INPUT') throw new Error('Recovery requires the job to remain in NEEDS_INPUT.');
  if(Number(job.preparationAttempts)!==3) throw new Error('Recovery requires exactly three recorded preparation attempts.');
  if(job.submitted===true||job.status==='SUBMITTED') throw new Error('Submitted applications cannot be recovered.');
  if(job.saved!==true||job.easyApply!==true||job.expired===true||job.alreadyApplied===true)
    throw new Error('Recovery requires a saved, active, not-yet-applied Easy Apply job.');
  if(clean(job.company)!=='Modlix'||!clean(job.title)||job.identityChanged===true)
    throw new Error('Current job identity does not match the approved Modlix recovery.');
  const mirrorPath=path.join(ROOT,'jobs',id,'job.json');
  const mirror=readJson(mirrorPath,null);
  if(!mirror||mirror.jobId!==id||mirror.company!==job.company||mirror.title!==job.title||
    mirror.status!==job.status||Number(mirror.preparationAttempts)!==3||mirror.fingerprint!==job.fingerprint||
    mirror.saved!==job.saved||mirror.easyApply!==job.easyApply||mirror.expired!==job.expired||
    mirror.alreadyApplied!==job.alreadyApplied||mirror.submitted!==job.submitted)
    throw new Error('Queue and Modlix job record do not agree; refusing one-time recovery.');
  // Older queue records can retain a fingerprint from a prior title/company normalization.
  // Trust the exact matching queue+mirror identity and explicit identityChanged guard above;
  // do not recalculate a legacy fingerprint and mistake a consistent historical value for corruption.
  const previousMirror=fs.readFileSync(mirrorPath,'utf8');
  const previousQueue=fs.readFileSync(QUEUE,'utf8');
  job.preparationAttempts=2;
  job.details='One additional preparation attempt granted by explicit targeted recovery; retry remains capped at three.';
  job.updatedAt=new Date().toISOString();
  try{
    atomicWrite(mirrorPath,job);
    saveQueue(queue);
    appendAudit('grant-one-preparation-retry',job,{note:'Approved one-time recovery: preparationAttempts 3 -> 2; status remains NEEDS_INPUT.'});
  }catch(error){
    try{fs.writeFileSync(mirrorPath,previousMirror,{mode:0o600});}catch{}
    try{fs.writeFileSync(QUEUE,previousQueue,{mode:0o600});}catch{}
    throw error;
  }
  return job;
}
function restoreVerifiedJobDescription(jobId,options={}){
  const id=String(jobId||'');
  if(!/^\d{6,20}$/.test(id))throw new Error('A LinkedIn numeric job ID is required.');
  const queue=loadQueue(),job=queue.jobs.find(item=>item.jobId===id);
  if(!job)throw new Error('Job is not present in the V2 queue.');
  if(job.status!=='NEEDS_INPUT'||job.details!=='Full verified job description is missing.')
    throw new Error('Description restoration is limited to jobs blocked by the missing full verified job description.');
  if(job.submitted===true||job.status==='SUBMITTED'||job.identityChanged===true||
    job.saved!==true||job.easyApply!==true||job.expired===true||job.alreadyApplied===true)
    throw new Error('Job is not eligible for safe description restoration.');
  const mirrorPath=path.join(ROOT,'jobs',id,'job.json');
  const mirror=readJson(mirrorPath,null);
  if(!mirror||mirror.jobId!==id||mirror.title!==job.title||mirror.company!==job.company||
    mirror.status!==job.status||mirror.fingerprint!==job.fingerprint||mirror.saved!==job.saved||
    mirror.easyApply!==job.easyApply||mirror.expired!==job.expired||mirror.alreadyApplied!==job.alreadyApplied||
    mirror.submitted!==job.submitted||mirror.identityChanged===true)
    throw new Error('Queue and job record identities disagree; refusing description restoration.');
  const checkpointPath=path.join(ROOT,'jobs',id,'worker-state.json');
  if(fs.existsSync(checkpointPath)){
    const checkpoint=readJson(checkpointPath,null)?.applicationCheckpoint;
    if(checkpoint&&(String(checkpoint.jobId)!==id||checkpoint.submitted===true||checkpoint.finalReviewReached===true))
      throw new Error('Existing worker checkpoint is not eligible for description restoration.');
  }
  const {resolveVerifiedJobDescription}=require('./v2-job-description');
  const resolved=resolveVerifiedJobDescription(job,options.repoRoot||__dirname,{inspectPdfFn:options.inspectPdfFn});
  if(resolved.source!=='current_job.json')throw new Error('Queue already contains a verified description; restoration is unnecessary.');
  if(mirror.jobDescription&&mirror.jobDescription!==resolved.jobDescription)
    throw new Error('Mirrored job record contains a different description; refusing restoration.');
  const updated={...job,jobDescription:resolved.jobDescription,
    capturedAt:job.capturedAt||resolved.manifest.capturedAt,
    descriptionLength:job.descriptionLength||resolved.jobDescription.length,
    status:'READY_FOR_REVIEW',
    details:'Restored verified job description from matching audited CV manifest; manual review required.'};
  updated.updatedAt=new Date().toISOString();
  const previousQueue=fs.readFileSync(QUEUE,'utf8'),previousMirror=fs.readFileSync(mirrorPath,'utf8');
  try{
    atomicWrite(mirrorPath,updated);
    const index=queue.jobs.findIndex(item=>item.jobId===id);
    queue.jobs[index]=updated;
    saveQueue(queue);
    appendAudit('restore-verified-job-description',updated,
      {note:'Restored missing queue description from identity-matched CV manifest after audit and PDF QA.'});
  }catch(error){
    try{fs.writeFileSync(mirrorPath,previousMirror,{mode:0o600});}catch{}
    try{fs.writeFileSync(QUEUE,previousQueue,{mode:0o600});}catch{}
    throw error;
  }
  return {...updated,descriptionSource:resolved.source,pdfQA:resolved.evidence.pdfQA};
}
function retryJob(jobId){
  const queue=loadQueue();
  const job=queue.jobs.find(item=>item.jobId===String(jobId));
  if(!job) throw new Error('Job is not present in the V2 queue.');
  if(job.submitted===true||job.status==='SUBMITTED') throw new Error('Submitted applications cannot be retried.');
  if(job.saved!==true||job.easyApply!==true||job.expired===true||job.alreadyApplied===true)
    throw new Error('Only saved, active, not-yet-applied Easy Apply jobs can be retried.');
  if(!/^\d{6,20}$/.test(String(job.jobId))||!clean(job.title)||!clean(job.company))
    throw new Error('Job identity is incomplete; refusing retry.');
  job.status='PENDING';
  job.details='Manually re-queued for a safe preparation retry.';
  delete job.identityChanged;
  job.updatedAt=new Date().toISOString();
  atomicWrite(path.join(ROOT,'jobs',job.jobId,'job.json'),job);
  saveQueue(queue);
  appendAudit('retry',job,{note:job.details});
  return job;
}
function resumeJob(jobId){
  const queue=loadQueue(),job=queue.jobs.find(item=>item.jobId===String(jobId));
  if(!job)throw new Error('Job is not present in the V2 queue.');
  if(job.submitted===true||job.status==='SUBMITTED')throw new Error('Submitted applications cannot be resumed.');
  if(!['PAUSED','NEEDS_INPUT','FAILED','READY_FOR_REVIEW'].includes(job.status))
    throw new Error('Only paused, interrupted or review-ready applications can be resumed.');
  if(job.saved!==true||job.easyApply!==true||job.expired===true||job.alreadyApplied===true)
    throw new Error('Only saved, active, not-yet-applied Easy Apply jobs can be resumed.');
  const checkpoint=path.join(ROOT,'jobs',job.jobId,'worker-state.json');
  const worker=readJson(checkpoint,null);
  const cp=worker?.applicationCheckpoint;
  if(!cp||String(cp.jobId)!==String(job.jobId)||cp.submitted===true)
    throw new Error('No matching, safe application checkpoint exists; use --prepare instead.');
  if(cp.finalReviewReached===true)
    throw new Error('This job is already at final review. Inspect it and submit manually; do not resume automation.');
  const upload=worker.linkedinResumeUpload;
  if(upload){
    const resumePdf=cp.resumePdf||worker.resumePath;
    let actualSize=0;
    try{actualSize=fs.statSync(upload.pdf).size;}catch{}
    if(upload.verified!==true||String(upload.jobId)!==String(job.jobId)||!resumePdf||
      upload.pdf!==resumePdf||Number(upload.size)!==Number(cp.resumePdfSize)||actualSize!==Number(upload.size))
      throw new Error('Existing resume upload proof does not match the verified job checkpoint; refusing to resume.');
  }
  job.status='READY_FOR_REVIEW';
  job.details='Manually resumed from verified application checkpoint; final submission remains manual.';
  job.updatedAt=new Date().toISOString();
  atomicWrite(path.join(ROOT,'jobs',job.jobId,'job.json'),job);
  saveQueue(queue);
  appendAudit('resume',job,{note:job.details});
  return job;
}
function updateStatus(jobId,status,details={}){
  if(!STATUSES.has(status)) throw new Error('Unsupported V2 status: '+status);
  const queue=loadQueue(), job=queue.jobs.find(item=>item.jobId===String(jobId));
  if(!job) throw new Error('Job is not present in the V2 queue.');
  if(job.submitted === true && status !== 'SUBMITTED')
    throw new Error('A submitted application is immutable in V2.');
  if(status==='SUBMITTED' && details.userConfirmed !== true)
    throw new Error('SUBMITTED can only be recorded after explicit user confirmation.');
  if(status==='PREPARING'){
    const attempts=Number(job.preparationAttempts||0);
    if(attempts>=3)throw new Error('Preparation retry limit reached (3). Resolve the issue before retrying.');
    job.preparationAttempts=attempts+1;
  }
  job.status=status;
  job.updatedAt=new Date().toISOString();
  job.submitted=status==='SUBMITTED';
  job.details=details.note ? String(details.note).slice(0,300) : job.details;
  atomicWrite(path.join(ROOT,'jobs',job.jobId,'job.json'),job);
  saveQueue(queue);
  appendAudit('status-change',job,details);
  return job;
}
function auditEvents(){
  ensureRoot();
  const file=path.join(ROOT,'audit.jsonl');
  if(!fs.existsSync(file))return [];
  return fs.readFileSync(file,'utf8').split('\n').filter(Boolean).slice(-5000).map(line=>{
    try{return JSON.parse(line);}catch{return null;}
  }).filter(Boolean);
}
function summary(){
  const queue=loadQueue(), counts={};
  for(const status of STATUSES) counts[status]=0;
  for(const job of queue.jobs) counts[job.status]=(counts[job.status]||0)+1;
  return {root:ROOT,total:queue.jobs.length,counts,jobs:queue.jobs};
}
module.exports={ROOT,STATUSES,loadQueue,saveQueue,upsertSavedJobs,updateStatus,recoverIdentityChanges,grantOnePreparationRetry,restoreVerifiedJobDescription,retryJob,resumeJob,auditEvents,summary};
