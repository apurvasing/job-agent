'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');

test('dashboard reports queue status and preserves candidate-facing details',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nova-dashboard-'));
 const previous=process.env.JOB_AGENT_V2_ROOT;
 process.env.JOB_AGENT_V2_ROOT=root;
 try{
  const statePath=require.resolve('../../easy-apply-state');
  const dashPath=require.resolve('../../v2-dashboard');
  delete require.cache[statePath];delete require.cache[dashPath];
  const state=require('../../easy-apply-state');
  state.upsertSavedJobs([{jobId:'1234567890',title:'Product Lead',company:'Example',easyApply:true,url:'https://linkedin.com/jobs/view/1234567890/'}]);
  state.updateStatus('1234567890','NEEDS_INPUT',{note:'Unknown mandatory question'});
  const dashboard=require('../../v2-dashboard');
  const data=dashboard.dashboard();
  assert.equal(data.total,1);
  assert.equal(data.attention,1);
  assert.match(dashboard.renderText(data),/Unknown mandatory question/);
  assert.match(dashboard.toCsv(data),/1234567890/);
 }finally{
  if(previous===undefined)delete process.env.JOB_AGENT_V2_ROOT;else process.env.JOB_AGENT_V2_ROOT=previous;
  fs.rmSync(root,{recursive:true,force:true});
  delete require.cache[require.resolve('../../easy-apply-state')];
  delete require.cache[require.resolve('../../v2-dashboard')];
 }
});
test('dashboard CSV escapes commas, quotes and line breaks',()=>{
 const dashboard=require('../../v2-dashboard');
 const csv=dashboard.toCsv({jobs:[{jobId:'1',title:'A, "B"\nC'}]});
 assert.match(csv,/"A, ""B""\nC"/);
});
