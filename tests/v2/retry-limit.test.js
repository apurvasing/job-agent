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
