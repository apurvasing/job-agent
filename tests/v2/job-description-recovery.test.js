'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const {CV_PIPELINE_VERSION}=require('../../v2-cv-preparer');

const ids=['4461328533','4492573387','4494832362'];
const names=[
 {jobId:ids[0],title:'Staff Product Manager',company:'Xometry, Inc.',manifestCompany:'Xometry'},
 {jobId:ids[1],title:'Product Manager - AI / B2B SaaS/Martech',company:'Modlix',manifestCompany:'Modlix'},
 {jobId:ids[2],title:'Director of Product Management',company:'Comviva',manifestCompany:'Comviva'}
];
const inspectPdfFn=pdf=>({pages:2,sizeBytes:150000,extractedCharacters:1800,path:pdf});

function makeFixture(){
 const stateRoot=fs.mkdtempSync(path.join(os.tmpdir(),'v2-jd-state-'));
 const repoRoot=fs.mkdtempSync(path.join(os.tmpdir(),'v2-jd-repo-'));
 fs.writeFileSync(path.join(repoRoot,'master_cv.txt'),'approved master CV fixture\n');
 fs.writeFileSync(path.join(repoRoot,'profile.json'),'{"verifiedFacts":[]}\n');
 const previous=process.env.JOB_AGENT_V2_ROOT;
 process.env.JOB_AGENT_V2_ROOT=stateRoot;
 const modulePath=require.resolve('../../easy-apply-state');
 delete require.cache[modulePath];
 const state=require('../../easy-apply-state');
 const all=[...names,...Array.from({length:7},(_,index)=>({
   jobId:String([REDACTED_COMPENSATION]000+index),title:`Unprocessed ${index}`,company:`Other ${index}`
 }))];
 const jobs=all.map(job=>({jobId:job.jobId,title:job.title,company:job.company,
   url:`https://www.linkedin.com/jobs/view/${job.jobId}/`,easyApply:names.some(item=>item.jobId===job.jobId),
   saved:true,expired:false,alreadyApplied:false}));
 state.upsertSavedJobs(jobs);
 const queue=state.loadQueue();
 for(const item of names){
  const record=queue.jobs.find(job=>job.jobId===item.jobId);
  record.status='NEEDS_INPUT';record.details='Full verified job description is missing.';
  record.preparationAttempts=Number(item.jobId.slice(-1))%3;
  const mirrorPath=path.join(stateRoot,'jobs',item.jobId,'job.json');
  fs.writeFileSync(mirrorPath,JSON.stringify(record,null,2)+'\n');
  const description=`Verified LinkedIn job description for ${item.company}. `.repeat(30);
  const cvRoot=path.join(repoRoot,'application_sessions','easy_apply_v2','jobs',item.jobId,'cv');
  const cvDir=path.join(cvRoot,'CV',safe(item.manifestCompany),safe(item.title));
  fs.mkdirSync(cvDir,{recursive:true});
  fs.writeFileSync(path.join(cvRoot,'current_job.json'),JSON.stringify({
   jobId:item.jobId,title:item.title,company:item.manifestCompany,description,
   sourceUrl:`https://www.linkedin.com/jobs/view/${item.jobId}/`,capturedAt:'2026-12-15T00:00:00.000Z',
   cvPipelineVersion:CV_PIPELINE_VERSION,masterHash:masterHash(repoRoot),submitted:false
  }));
  fs.writeFileSync(path.join(cvRoot,'cv_audit.json'),JSON.stringify({status:'PASS',unsupportedClaims:[]}));
  fs.writeFileSync(path.join(cvRoot,'tailored_cv.json'),'{}');
  fs.writeFileSync(path.join(cvDir,'Apurva_Singh_CV.pdf'),'%PDF-fixture');
 }
 for(const item of names){
  const record=queue.jobs.find(job=>job.jobId===item.jobId);
  record.status='NEEDS_INPUT';record.details='Full verified job description is missing.';
 }
 state.saveQueue(queue);
 return {stateRoot,repoRoot,state,modulePath,previous};
}
function safe(value){return String(value||'').replace(/[^a-zA-Z0-9]+/g,'_').replace(/^_+|_+$/g,'');}
function masterHash(root){return crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'master_cv.txt')))
 .update(fs.readFileSync(path.join(root,'profile.json'))).digest('hex');}
function cleanup(fixture){
 if(fixture.previous===undefined)delete process.env.JOB_AGENT_V2_ROOT;
 else process.env.JOB_AGENT_V2_ROOT=fixture.previous;
 delete require.cache[fixture.modulePath];
 fs.rmSync(fixture.stateRoot,{recursive:true,force:true});
 fs.rmSync(fixture.repoRoot,{recursive:true,force:true});
}

test('missing queue descriptions are restored only from matching audited CV manifests for the three requested jobs',()=>{
 const f=makeFixture();
 try{
  const before=f.state.loadQueue().jobs;
  const untouched=before.filter(job=>!ids.includes(job.jobId)).map(job=>({
   jobId:job.jobId,status:job.status,easyApply:job.easyApply,preparationAttempts:job.preparationAttempts,details:job.details
  }));
  for(const id of ids){
   const attemptCount=f.state.loadQueue().jobs.find(job=>job.jobId===id).preparationAttempts;
   const restored=f.state.restoreVerifiedJobDescription(id,{repoRoot:f.repoRoot,inspectPdfFn});
   const queueJob=f.state.loadQueue().jobs.find(job=>job.jobId===id);
   const mirror=JSON.parse(fs.readFileSync(path.join(f.stateRoot,'jobs',id,'job.json'),'utf8'));
   assert.equal(restored.status,'READY_FOR_REVIEW');
   assert.equal(restored.descriptionSource,'current_job.json');
   assert.ok(restored.jobDescription.length>=250);
   assert.equal(queueJob.jobDescription,restored.jobDescription);
   assert.equal(mirror.jobDescription,restored.jobDescription);
   assert.equal(queueJob.preparationAttempts,attemptCount);
   assert.equal(mirror.preparationAttempts,attemptCount);
   assert.equal(fs.existsSync(path.join(f.stateRoot,'jobs',id,'worker-state.json')),false);
  }
  const after=f.state.loadQueue().jobs.filter(job=>!ids.includes(job.jobId)).map(job=>({
   jobId:job.jobId,status:job.status,easyApply:job.easyApply,preparationAttempts:job.preparationAttempts,details:job.details
  }));
  assert.deepEqual(after,untouched);
  assert.ok(after.every(job=>job.easyApply===false));
 }finally{cleanup(f);}
});

test('description restoration fails closed if manifest identity or CV evidence is invalid',()=>{
 const f=makeFixture();
 try{
  const id=ids[1],manifestPath=path.join(f.repoRoot,'application_sessions','easy_apply_v2','jobs',id,'cv','current_job.json');
  const manifest=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
  manifest.jobId='4492573388';
  fs.writeFileSync(manifestPath,JSON.stringify(manifest));
  assert.throws(()=>f.state.restoreVerifiedJobDescription(id,{repoRoot:f.repoRoot,inspectPdfFn}),/manifest job ID/);
  const stillBlocked=f.state.loadQueue().jobs.find(job=>job.jobId===id);
  assert.equal(stillBlocked.status,'NEEDS_INPUT');
  assert.equal(stillBlocked.jobDescription,undefined);
 }finally{cleanup(f);}
});
