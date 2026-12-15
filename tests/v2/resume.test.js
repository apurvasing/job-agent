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
