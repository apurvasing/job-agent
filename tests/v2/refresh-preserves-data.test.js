'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');

const root=fs.mkdtempSync(path.join(os.tmpdir(),'job-agent-v2-refresh-'));
process.env.JOB_AGENT_V2_ROOT=root;
const state=require('../../easy-apply-state');
test.after(()=>fs.rmSync(root,{recursive:true,force:true}));

test('Saved Jobs refresh preserves captured JD and CV metadata for an unchanged job',()=>{
 const saved={jobId:'98765432101234',title:'Senior Product Manager',company:'Acme',url:'https://www.linkedin.com/jobs/view/98765432101234/',easyApply:true};
 state.upsertSavedJobs([saved],{complete:true});
 const queue=state.loadQueue();
 const job=queue.jobs.find(item=>item.jobId===saved.jobId);
 job.jobDescription='Verified job description '.repeat(20);
 job.capturedAt='2026-12-14T00:00:00.000Z';
 job.cvManifest={auditStatus:'PASS',pdf:'Apurva_Singh_CV.pdf'};
 state.saveQueue(queue);

 state.upsertSavedJobs([saved],{complete:true});
 const refreshed=state.loadQueue().jobs.find(item=>item.jobId===saved.jobId);
 assert.equal(refreshed.jobDescription,job.jobDescription);
 assert.equal(refreshed.capturedAt,job.capturedAt);
 assert.deepEqual(refreshed.cvManifest,job.cvManifest);
});

test('changed LinkedIn identity invalidates stale captured job data',()=>{
 const changed={jobId:'98765432101234',title:'Senior Product Manager',company:'Different Employer',url:'https://www.linkedin.com/jobs/view/98765432101234/',easyApply:true};
 state.upsertSavedJobs([changed],{complete:true});
 const refreshed=state.loadQueue().jobs.find(item=>item.jobId===changed.jobId);
 assert.equal(refreshed.status,'NEEDS_INPUT');
 assert.equal(refreshed.identityChanged,true);
 assert.equal(refreshed.jobDescription,undefined);
 assert.equal(refreshed.cvManifest,undefined);
});
