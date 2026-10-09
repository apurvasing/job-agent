'use strict';
// Offline checkpoint tests. Uses temporary files; never opens a browser.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'linkedin-checkpoint-'));
try {
  fs.copyFileSync(path.join(__dirname, 'linkedin-checkpoint.js'), path.join(tmp, 'linkedin-checkpoint.js'));
  const { loadCheckpoint, saveCheckpoint, validateProgress } = require(path.join(tmp, 'linkedin-checkpoint.js'));
  const cv = path.join(tmp, 'cv.pdf');
  fs.writeFileSync(cv, 'fixture-PDF-A');
  const job = {
    url: 'https://www.linkedin.com/jobs/view/4471427195/',
    company: 'ANSR',
    title: 'Sr Manager, Technology Product Management [T500-29614]'
  };
  assert.equal(loadCheckpoint(job, cv).checkpoint, null);
  assert.equal(saveCheckpoint(job, cv, { step: 1, total: 4 }).record.step, 1);
  assert.equal(saveCheckpoint(job, cv, { step: 2, total: 4 }).record.step, 2);
  assert.equal(saveCheckpoint(job, cv, { step: 3, total: 4 }, 'NEEDS_HUMAN_REVIEW').record.status, 'NEEDS_HUMAN_REVIEW');
  const back = saveCheckpoint(job, cv, { step: 2, total: 4 }).record;
  assert.equal(back.step, 2, 'Live step wins when navigating backwards');
  assert.equal(back.furthestStep, 3, 'Highest reached step is retained only as history');
  assert.equal(loadCheckpoint(job, cv).checkpoint.step, 2);
  assert.throws(() => validateProgress({ step: 5, total: 4 }));
  assert.throws(() => saveCheckpoint(job, cv, { step: 2, total: 4 }, 'SUBMITTED'));
  assert.ok(loadCheckpoint({ ...job, company: 'Different Co' }, cv).mismatch);
  fs.writeFileSync(cv, 'fixture-PDF-B');
  assert.ok(loadCheckpoint(job, cv).mismatch, 'New CV makes the previous checkpoint stale');
  console.log('PASS: LinkedIn checkpoint resume, backtrack, job/CV identity and no-submit checks.');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
