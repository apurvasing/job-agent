'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const worker=fs.readFileSync(path.join(__dirname,'../../v2-easy-apply-worker.js'),'utf8');
const runner=fs.readFileSync(path.join(__dirname,'../../v2-application-runner.js'),'utf8');
const shared=fs.readFileSync(path.join(__dirname,'../../linkedin-easy-apply-shared.js'),'utf8');

test('V2 worker requires an injected isolated CV provider',()=>{
 assert.match(worker,/typeof prepareForJob!=='function'/);
 assert.doesNotMatch(worker,/require\(['"]\.\/generic-cv-prepare['"]\)/);
});

test('V2 worker navigates only intermediate steps and never clicks final submit',()=>{
 assert.match(worker,/linkedinUI\.intermediateAction\(r\)/);
 assert.doesNotMatch(worker,/getByRole\(['"]button['"],\{name:.*Submit application.*\}\)\.click/);
 assert.doesNotMatch(worker,/getByText\(.*Submit application.*\)\.click/);
 assert.match(shared,/Next\|Continue\|Review/);
 assert.doesNotMatch(shared,/Submit application\)\$\/i\}\);?\s*await button\.click/);
});

test('V2 runner checks job ID, title and employer before invoking worker',()=>{
 const id=runner.indexOf('Active tab does not match queued LinkedIn job ID');
 const title=runner.indexOf('Live job title mismatch');
 const company=runner.indexOf('Live employer mismatch');
 const invoke=runner.indexOf('await run(page');
 assert.ok(id>=0&&title>id&&company>title&&invoke>company);
});

test('V2 runner marks manual final review ready but does not mark submitted',()=>{
 assert.match(runner,/result\.status==='review-needed'/);
 assert.match(runner,/submitted:false/);
 assert.doesNotMatch(runner,/updateStatus\([^\n]*['"]SUBMITTED['"]/);
});

test('V2 worker persists per-step checkpoints without a submitted flag',()=>{
 assert.match(worker,/state\.applicationCheckpoint=\{jobId:identity\.marker,step:step\+1/);
 assert.match(worker,/resumePdfSize:expectedResumeSize/);
 assert.match(worker,/submitted:false/);
});

test('V2 worker can resume an existing LinkedIn application',()=>{
 assert.match(worker,/Continue application\|Resume application/);
 assert.match(runner,/selectMatchingJobPage\(context,job\.jobId\)/);
 assert.match(runner,/if\(!reusedPage\)\{\s*await page\.goto/);
 assert.match(runner,/if\(!reusedPage&&!page\.isClosed\(\)\)await page\.close/);
});

test('V2 reuses matching upload proof and pauses safely when a modal closes with a checkpoint',()=>{
 assert.match(worker,/if\(resumeProofValid\(\)\)\{\s*\/\/ Reuse the job-bound upload proof/);
 assert.match(worker,/const resumeEvidence=await linkedinUI\.resumeUploadStep\(r\)/);
 assert.match(worker,/if\(!current\.root\)\{result\.reason='Modal closed unexpectedly';break;\}/);
 assert.match(runner,/state\.updateStatus\(job\.jobId,hasCheckpoint\?'PAUSED':'NEEDS_INPUT'/);
});

test('V2 worker refuses mismatched or submitted checkpoints',()=>{
 assert.match(worker,/priorCheckpoint && \(String\(priorCheckpoint\.jobId\)!==String\(identity\.marker\) \|\| priorCheckpoint\.submitted===true\)/);
});

test('V2 worker retries the same loading application dialog before failing readiness',()=>{
 assert.match(worker,/MODAL_REINSPECT_ATTEMPTS=16/);
 assert.match(worker,/MODAL_REINSPECT_INTERVAL_MS=750/);
 assert.match(worker,/e=>\(e\.applyHeading\|\|e\.loading\)/);
 assert.match(shared,/role="progressbar"/);
 assert.match(shared,/const loading=!!el\.querySelector/);
 assert.match(shared,/for\(let attempt=0;attempt<attempts;attempt\+\+\)/);
});

test('V2 worker delegates field discovery to shared LinkedIn DOM implementation',()=>{
 assert.match(worker,/linkedinUI\.fields\(root,\{verification:'v2',includeValues:true,includeSections:true,mark:true\}\)/);
 assert.match(shared,/getAttribute\('aria-labelledby'\)/);
 assert.match(shared,/getElementById\(id\)/);
 assert.match(shared,/querySelector\('legend'\)/);
 assert.match(shared,/includeSections&&verification!=='v1'/);
});
