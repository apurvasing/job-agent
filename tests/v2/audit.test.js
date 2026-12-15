'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');

test('state changes append minimal audit events without profile data',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nova-audit-'));
 const previous=process.env.JOB_AGENT_V2_ROOT;
 process.env.JOB_AGENT_V2_ROOT=root;
 const modulePath=require.resolve('../../easy-apply-state');
 delete require.cache[modulePath];
 try{
  const state=require('../../easy-apply-state');
  state.upsertSavedJobs([{jobId:'1234567890',title:'Product Lead',company:'Example',easyApply:true,url:'https://linkedin.com/jobs/view/1234567890/'}]);
  state.updateStatus('1234567890','NEEDS_INPUT',{note:'Human review needed'});
  const events=state.auditEvents();
  assert.equal(events.length,1);
  assert.equal(events[0].event,'status-change');
  assert.equal(events[0].jobId,'1234567890');
  assert.equal(events[0].reason,'Human review needed');
  assert.equal(Object.hasOwn(events[0],'email'),false);
  assert.equal(Object.hasOwn(events[0],'resumePath'),false);
  assert.equal((fs.statSync(path.join(root,'audit.jsonl')).mode&0o777),0o600);
 }finally{
  if(previous===undefined)delete process.env.JOB_AGENT_V2_ROOT;else process.env.JOB_AGENT_V2_ROOT=previous;
  fs.rmSync(root,{recursive:true,force:true});delete require.cache[modulePath];
 }
});
