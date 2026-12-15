'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');

test('preparation attempts are capped at three',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nova-retry-cap-'));
 const previous=process.env.JOB_AGENT_V2_ROOT;
 process.env.JOB_AGENT_V2_ROOT=root;
 const modulePath=require.resolve('../../easy-apply-state');
 delete require.cache[modulePath];
 try{
  const state=require('../../easy-apply-state');
  state.upsertSavedJobs([{jobId:'1234567890',title:'Product Lead',company:'Example',easyApply:true,url:'https://linkedin.com/jobs/view/1234567890/'}]);
  state.updateStatus('1234567890','PREPARING');
  state.updateStatus('1234567890','PENDING');
  state.updateStatus('1234567890','PREPARING');
  state.updateStatus('1234567890','PENDING');
  state.updateStatus('1234567890','PREPARING');
  assert.equal(state.summary().jobs[0].preparationAttempts,3);
  state.updateStatus('1234567890','PENDING');
  assert.throws(()=>state.updateStatus('1234567890','PREPARING'),/limit reached/);
 }finally{
  if(previous===undefined)delete process.env.JOB_AGENT_V2_ROOT;else process.env.JOB_AGENT_V2_ROOT=previous;
  fs.rmSync(root,{recursive:true,force:true});delete require.cache[modulePath];
 }
});


test('one-time preparation retry grant is limited to the verified Modlix record',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nova-modlix-recovery-'));
 const previous=process.env.JOB_AGENT_V2_ROOT;
 process.env.JOB_AGENT_V2_ROOT=root;
 const modulePath=require.resolve('../../easy-apply-state');
 delete require.cache[modulePath];
 try{
  const state=require('../../easy-apply-state');
  const jobs=[
   {jobId:'4492573387',title:'Product Manager',company:'Modlix'},
   {jobId:'4492573388',title:'Product Manager',company:'Comviva'},
   {jobId:'4492573389',title:'Product Manager',company:'Xometry'}
  ].map(job=>({...job,easyApply:true,saved:true,expired:false,alreadyApplied:false,url:'https://linkedin.com/jobs/view/'+job.jobId+'/'}));
  state.upsertSavedJobs(jobs);
  for(const job of jobs){
   for(let attempt=0;attempt<3;attempt++){
    state.updateStatus(job.jobId,'PREPARING');
    state.updateStatus(job.jobId,'NEEDS_INPUT');
   }
  }
  // Simulate a consistent historical fingerprint retained by both persisted records.
  const legacyQueue=state.loadQueue();
  legacyQueue.jobs.find(job=>job.jobId==='4492573387').fingerprint='legacy-consistent-fingerprint';
  state.saveQueue(legacyQueue);
  const modlixPath=path.join(root,'jobs','4492573387','job.json');
  const modlixMirror=JSON.parse(fs.readFileSync(modlixPath,'utf8'));
  modlixMirror.fingerprint='legacy-consistent-fingerprint';
  fs.writeFileSync(modlixPath,JSON.stringify(modlixMirror,null,2)+'\\n');
  assert.throws(()=>state.grantOnePreparationRetry('4492573387','Comviva'),/restricted to Modlix/);
  const recovered=state.grantOnePreparationRetry('4492573387','Modlix');
  assert.equal(recovered.status,'NEEDS_INPUT');
  assert.equal(recovered.preparationAttempts,2);
  const queue=state.loadQueue();
  const modlix=queue.jobs.find(job=>job.jobId==='4492573387');
  const comviva=queue.jobs.find(job=>job.jobId==='4492573388');
  const xometry=queue.jobs.find(job=>job.jobId==='4492573389');
  assert.equal(modlix.preparationAttempts,2);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,'jobs','4492573387','job.json'),'utf8')).preparationAttempts,2);
  assert.equal(comviva.preparationAttempts,3);
  assert.equal(xometry.preparationAttempts,3);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,'jobs','4492573388','job.json'),'utf8')).preparationAttempts,3);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,'jobs','4492573389','job.json'),'utf8')).preparationAttempts,3);
  state.retryJob('4492573387');
  state.updateStatus('4492573387','PREPARING');
  assert.equal(state.summary().jobs.find(job=>job.jobId==='4492573387').preparationAttempts,3);
  state.updateStatus('4492573387','NEEDS_INPUT');
  state.retryJob('4492573387');
  assert.throws(()=>state.updateStatus('4492573387','PREPARING'),/limit reached/);
  assert.ok(state.auditEvents().some(event=>event.event==='grant-one-preparation-retry'&&event.jobId==='4492573387'));
 }finally{
  if(previous===undefined)delete process.env.JOB_AGENT_V2_ROOT;else process.env.JOB_AGENT_V2_ROOT=previous;
  fs.rmSync(root,{recursive:true,force:true});delete require.cache[modulePath];
 }
});

test('one-time preparation retry grant refuses changed or ineligible Modlix records',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nova-modlix-recovery-guard-'));
 const previous=process.env.JOB_AGENT_V2_ROOT;
 process.env.JOB_AGENT_V2_ROOT=root;
 const modulePath=require.resolve('../../easy-apply-state');
 delete require.cache[modulePath];
 try{
  const state=require('../../easy-apply-state');
  state.upsertSavedJobs([{jobId:'4492573387',title:'Product Manager',company:'Modlix',easyApply:true,saved:true,url:'https://linkedin.com/jobs/view/4492573387/'}]);
  for(let attempt=0;attempt<3;attempt++){
   state.updateStatus('4492573387','PREPARING');
   state.updateStatus('4492573387','NEEDS_INPUT');
  }
  const queue=state.loadQueue();
  queue.jobs[0].identityChanged=true;
  state.saveQueue(queue);
  assert.throws(()=>state.grantOnePreparationRetry('4492573387','Modlix'),/identity/);
 }finally{
  if(previous===undefined)delete process.env.JOB_AGENT_V2_ROOT;else process.env.JOB_AGENT_V2_ROOT=previous;
  fs.rmSync(root,{recursive:true,force:true});delete require.cache[modulePath];
 }
});
