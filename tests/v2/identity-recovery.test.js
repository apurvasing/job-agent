'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'job-agent-v2-recovery-'));
process.env.JOB_AGENT_V2_ROOT=root;
const state=require('../../easy-apply-state');
test.after(()=>fs.rmSync(root,{recursive:true,force:true}));

test('URL formatting changes do not alter LinkedIn job identity',()=>{
 const base={jobId:'98765432101234',title:'Senior Product Manager',company:'Acme',easyApply:true};
 state.upsertSavedJobs([{...base,url:'https://www.linkedin.com/jobs/view/98765432101234/?trk=save'}]);
 state.upsertSavedJobs([{...base,url:'https://www.linkedin.com/jobs/view/98765432101234/'}]);
 const job=state.loadQueue().jobs[0];
 assert.equal(job.status,'PENDING');
 assert.equal(job.identityChanged,undefined);
});

test('explicit recovery returns eligible Easy Apply jobs to PENDING and others to SKIPPED',()=>{
 state.upsertSavedJobs([
  {jobId:'98765432101235',title:'Product Manager',company:'Acme',url:'https://www.linkedin.com/jobs/view/98765432101235/',easyApply:true},
  {jobId:'98765432101236',title:'Product Manager',company:'Beta',url:'https://www.linkedin.com/jobs/view/98765432101236/',easyApply:false}
 ]);
 const q=state.loadQueue();
 for(const job of q.jobs){job.status='NEEDS_INPUT';job.identityChanged=true;}
 state.saveQueue(q);
 const recovered=state.recoverIdentityChanges();
 assert.equal(recovered.length,3); // includes the eligible job created by the preceding test
 const jobs=state.loadQueue().jobs;
 assert.equal(jobs.find(j=>j.jobId==='98765432101235').status,'PENDING');
 assert.equal(jobs.find(j=>j.jobId==='98765432101236').status,'SKIPPED');
 assert.equal(jobs.every(j=>j.identityChanged===undefined),true);
});

test('manual retry only requeues an eligible unsubmitted Easy Apply job',()=>{
 const job=state.loadQueue().jobs.find(item=>item.jobId==='98765432101235');
 job.status='NEEDS_INPUT';
 job.details='Temporary page loading failure';
 state.saveQueue(state.loadQueue());
 const retried=state.retryJob('98765432101235');
 assert.equal(retried.status,'PENDING');
 assert.throws(()=>state.retryJob('98765432101236'),/Only saved, active/);
});
