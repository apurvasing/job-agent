'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');

test('resume requires a matching checkpoint and never resumes final review or submitted jobs',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nova-resume-'));
 const previous=process.env.JOB_AGENT_V2_ROOT;
 process.env.JOB_AGENT_V2_ROOT=root;
 const statePath=require.resolve('../../easy-apply-state');
 delete require.cache[statePath];
 try{
  const state=require('../../easy-apply-state');
  state.upsertSavedJobs([{jobId:'1234567890',title:'Product Lead',company:'Example',easyApply:true,url:'https://linkedin.com/jobs/view/1234567890/'}]);
  state.updateStatus('1234567890','PAUSED',{note:'Human handoff'});
  assert.throws(()=>state.resumeJob('1234567890'),/checkpoint/);
  const dir=path.join(root,'jobs','1234567890');fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'worker-state.json'),JSON.stringify({applicationCheckpoint:{jobId:'1234567890',step:2,submitted:false}}));
  assert.equal(state.resumeJob('1234567890').status,'READY_FOR_REVIEW');
  state.updateStatus('1234567890','PAUSED',{note:'Pause again'});
  fs.writeFileSync(path.join(dir,'worker-state.json'),JSON.stringify({applicationCheckpoint:{jobId:'1234567890',step:3,finalReviewReached:true,submitted:false}}));
  assert.throws(()=>state.resumeJob('1234567890'),/final review/);
  assert.throws(()=>state.updateStatus('1234567890','SUBMITTED'),/explicit user confirmation/);
 }finally{
  if(previous===undefined)delete process.env.JOB_AGENT_V2_ROOT;else process.env.JOB_AGENT_V2_ROOT=previous;
  fs.rmSync(root,{recursive:true,force:true});delete require.cache[statePath];
 }
});

test('resume validates any saved job-bound upload proof against the checkpoint PDF and file',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nova-resume-upload-proof-'));
 const previous=process.env.JOB_AGENT_V2_ROOT;
 process.env.JOB_AGENT_V2_ROOT=root;
 const statePath=require.resolve('../../easy-apply-state');delete require.cache[statePath];
 try{
  const state=require('../../easy-apply-state');
  const job={jobId:'1234567892',title:'Product Lead',company:'Example',easyApply:true,url:'https://linkedin.com/jobs/view/1234567892/'};
  state.upsertSavedJobs([job]);state.updateStatus(job.jobId,'PAUSED',{note:'Modal closed unexpectedly'});
  const dir=path.join(root,'jobs',job.jobId),pdf=path.join(dir,'tailored.pdf');fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(pdf,'%PDF fixture');const size=fs.statSync(pdf).size;
  const worker={resumePath:pdf,linkedinResumeUpload:{jobId:job.jobId,pdf,size,verified:true},
   applicationCheckpoint:{jobId:job.jobId,step:3,resumePdf:pdf,resumePdfSize:size,submitted:false}};
  const workerPath=path.join(dir,'worker-state.json');fs.writeFileSync(workerPath,JSON.stringify(worker));
  worker.linkedinResumeUpload.size+=1;fs.writeFileSync(workerPath,JSON.stringify(worker));
  assert.throws(()=>state.resumeJob(job.jobId),/upload proof does not match/);
  worker.linkedinResumeUpload.size=size;fs.writeFileSync(workerPath,JSON.stringify(worker));
  assert.equal(state.resumeJob(job.jobId).status,'READY_FOR_REVIEW');
 }finally{
  if(previous===undefined)delete process.env.JOB_AGENT_V2_ROOT;else process.env.JOB_AGENT_V2_ROOT=previous;
  fs.rmSync(root,{recursive:true,force:true});delete require.cache[statePath];
 }
});
