'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');

test('identity recovery ignores fingerprint drift and legal employer suffix changes while preserving verified CVs',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nova-identity-recovery-'));
 const previous=process.env.JOB_AGENT_V2_ROOT;
 process.env.JOB_AGENT_V2_ROOT=root;
 const modulePath=require.resolve('../../easy-apply-state');
 delete require.cache[modulePath];
 try{
  const state=require('../../easy-apply-state');
  const job={jobId:'1234567890',title:'Staff Product Manager',company:'Xometry',easyApply:true,saved:true,expired:false,alreadyApplied:false,url:'https://linkedin.com/jobs/view/1234567890/'};
  state.upsertSavedJobs([job]);
  const queue=state.loadQueue();
  const record=queue.jobs[0];
  record.company='Xometry, Inc.';
  record.status='NEEDS_INPUT';
  record.identityChanged=true;
  record.details='Fingerprint mismatch from previous scan';
  record.preparationAttempts=1;
  record.fingerprint='legacy-fingerprint-version';
  state.saveQueue(queue);
  const mirrorPath=path.join(root,'jobs',job.jobId,'job.json');
  fs.writeFileSync(mirrorPath,JSON.stringify(record,null,2)+'\n');
  const cvRoot=path.join(root,'jobs',job.jobId,'cv');
  fs.mkdirSync(path.join(cvRoot,'CV','Xometry'),{recursive:true});
  fs.writeFileSync(path.join(cvRoot,'current_job.json'),JSON.stringify({jobId:job.jobId,title:job.title,company:'Xometry'}));
  fs.writeFileSync(path.join(cvRoot,'cv_audit.json'),JSON.stringify({status:'PASS'}));
  fs.writeFileSync(path.join(cvRoot,'CV','Xometry','Apurva_Singh_CV.pdf'),'%PDF-1.4 test');

  const updated=state.upsertSavedJobs([{...job,company:'Xometry, Inc.'}]);
  const recovered=updated.jobs[0];
  assert.equal(recovered.status,'READY_FOR_REVIEW');
  assert.equal(recovered.identityChanged,undefined);
  assert.equal(recovered.preparationAttempts,1);
  assert.equal(recovered.fingerprint.length,64);
  const mirror=JSON.parse(fs.readFileSync(mirrorPath,'utf8'));
  assert.equal(mirror.status,'READY_FOR_REVIEW');
  assert.equal(mirror.identityChanged,undefined);
 }finally{
  if(previous===undefined)delete process.env.JOB_AGENT_V2_ROOT;else process.env.JOB_AGENT_V2_ROOT=previous;
  fs.rmSync(root,{recursive:true,force:true});
  delete require.cache[modulePath];
 }
});

test('a real title or employer change still enters NEEDS_INPUT',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nova-identity-change-'));
 const previous=process.env.JOB_AGENT_V2_ROOT;
 process.env.JOB_AGENT_V2_ROOT=root;
 const modulePath=require.resolve('../../easy-apply-state');
 delete require.cache[modulePath];
 try{
  const state=require('../../easy-apply-state');
  const job={jobId:'1234567891',title:'Product Manager',company:'Example Ltd',easyApply:true,saved:true,url:'https://linkedin.com/jobs/view/1234567891/'};
  state.upsertSavedJobs([job]);
  const changed=state.upsertSavedJobs([{...job,title:'Senior Product Manager'}]).jobs[0];
  assert.equal(changed.status,'NEEDS_INPUT');
  assert.equal(changed.identityChanged,true);
  // A repeated scan cannot clear a real identity change without a matching
  // captured job, passing factual audit and generated PDF.
  const repeated=state.upsertSavedJobs([{...job,title:'Senior Product Manager'}]).jobs[0];
  assert.equal(repeated.status,'NEEDS_INPUT');
  assert.equal(repeated.identityChanged,true);
 }finally{
  if(previous===undefined)delete process.env.JOB_AGENT_V2_ROOT;else process.env.JOB_AGENT_V2_ROOT=previous;
  fs.rmSync(root,{recursive:true,force:true});
  delete require.cache[modulePath];
 }
});
