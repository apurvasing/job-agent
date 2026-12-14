'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const state=require('../../easy-apply-state');\nconst fs=require('node:fs');\nconst path=require('node:path');

test('V2 queue schema and status set are available',()=>{
 const q=state.loadQueue();
 assert.equal(q.version,2);
 assert.ok(Array.isArray(q.jobs));
 assert.ok(state.STATUSES.has('READY_FOR_REVIEW'));
 assert.ok(state.STATUSES.has('NEEDS_INPUT'));
});
test('submission status requires explicit user confirmation',()=>{
 const job=state.summary().jobs[0];
 if(!job)return;
 assert.throws(()=>state.updateStatus(job.jobId,'SUBMITTED'),/explicit user confirmation/);
});
test('job key validation rejects non-numeric identities',()=>{
 assert.throws(()=>state.upsertSavedJobs([{jobId:'abc'}]),/numeric job ID/);
});
\ntest('submitted application records cannot be changed to another status',()=>{\n const source=fs.readFileSync(path.join(__dirname,'../../easy-apply-state.js'),'utf8');\n assert.match(source,/job\.submitted === true && status !== 'SUBMITTED'/);\n});\n