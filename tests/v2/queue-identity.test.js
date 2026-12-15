'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawnSync}=require('node:child_process');

function runIsolated(script){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'job-agent-v2-'));
 try {
  const result=spawnSync(process.execPath,['-e',script],{
   encoding:'utf8',
   env:{...process.env,JOB_AGENT_V2_ROOT:root}
  });
  assert.equal(result.status,0,result.stderr||result.stdout);
  return result.stdout;
 } finally { fs.rmSync(root,{recursive:true,force:true}); }
}

test('duplicate LinkedIn job IDs produce one queue record',()=>{
 const output=runIsolated(`
  const s=require('./easy-apply-state');
  const jobs=[
   {jobId:'1234567',title:'Product Manager',company:'Acme',url:'https://www.linkedin.com/jobs/view/1234567/',easyApply:true},
   {jobId:'1234567',title:'Product Manager',company:'Acme',url:'https://www.linkedin.com/jobs/view/1234567/?trk=abc',easyApply:true}
  ];
  const q=s.upsertSavedJobs(jobs);
  if(q.jobs.length!==1) throw new Error('Duplicate queue record created');
  process.stdout.write(String(q.jobs.length));
 `);
 assert.equal(output,'1');
});

test('submitted marker remains immutable after a later inventory refresh',()=>{
 const output=runIsolated(`
  const s=require('./easy-apply-state');
  const job={jobId:'7654321',title:'Product Manager',company:'Acme',url:'https://www.linkedin.com/jobs/view/7654321/',easyApply:true};
  s.upsertSavedJobs([job]);
  s.updateStatus(job.jobId,'SUBMITTED',{userConfirmed:true,note:'User confirmed submission'});
  const q=s.upsertSavedJobs([{...job,title:'Product Manager',alreadyApplied:true}]);
  const saved=q.jobs.find(x=>x.jobId===job.jobId);
  if(saved.status!=='SUBMITTED'||saved.submitted!==true) throw new Error('Submitted state was not preserved');
  process.stdout.write(saved.status);
 `);
 assert.equal(output,'SUBMITTED');
});
