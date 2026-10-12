'use strict';
// Workday adapter offline safety checks. Does not open Chrome or use AI.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {validUrl,listingUrl,CONFIG}=require('./workday-agent');
const apply='https://google.wd501.myworkdayjobs.com/en-US/GOCJobs/job/IN-BLR-BCPV/Product-Manager---Tools-and-Automation_JR4941/apply/applyManually?source=LinkedIn';
const job='https://google.wd501.myworkdayjobs.com/en-US/GOCJobs/job/IN-BLR-BCPV/Product-Manager---Tools-and-Automation_JR4941';
assert.equal(CONFIG.req,'JR4941');
assert.ok(validUrl(apply,true));
assert.ok(validUrl(job,true));
assert.equal(listingUrl(apply),job);
assert.ok(!validUrl('http://google.wd501.myworkdayjobs.com/en-US/GOCJobs/job/a_JR4941',true));
assert.ok(!validUrl('https://google.wd501.myworkdayjobs.com.evil.example/en-US/GOCJobs/job/a_JR4941',true));
assert.ok(!validUrl('https://other.wd501.myworkdayjobs.com/en-US/GOCJobs/job/a_JR4941',true));
assert.ok(!validUrl('https://google.wd501.myworkdayjobs.com/en-US/GOCJobs/job/a_JR4942',true));
assert.ok(!validUrl('https://google.wd501.myworkdayjobs.com/en-US/GOCJobs/job/a_JR4941EVIL',true));
assert.ok(!validUrl('https://google.wd501.myworkdayjobs.com/en-US/OtherBoard/job/a_JR4941',true));
assert.throws(()=>listingUrl('https://google.wd501.myworkdayjobs.com/en-US/GOCJobs/job/a_JR4942'));
const source=fs.readFileSync(require.resolve('./workday-agent'),'utf8');
assert.ok(source.includes("audit.status!=='PASS'"));
const experienceSource=fs.readFileSync(require.resolve('./workday-experience'),'utf8');
assert.ok(source.includes("else if(mode==='--experience')await experience(page,"),
  'Workday command must route into experience module');
assert.ok(experienceSource.includes("candidates.length!==1"),
  'Never click an ambiguous Work Experience Add');
assert.ok(experienceSource.includes("argv.includes('--upload-cv')"),
  'Resume upload must be explicitly authorized');
assert.ok(experienceSource.includes("checkStage(page,deps)"),
  'Experience actions require live audited CV job-identity check');
assert.ok(!experienceSource.includes("getByRole('button',{name:/^submit"),
  'My Experience cannot submit applications');
assert.ok(source.includes("backend.jobReqId===CONFIG.req"),'Requisition must come from backend');
assert.ok(source.includes("norm(backend.title)===norm(observed.activeRole)"),'Backend title must match live form');
assert.ok(source.includes("redirected.origin!==u.origin"),'Backend redirect origin locked');
assert.ok(source.includes("saveVerifiedRoleEvidence(result.backend)"),'CV preparation must persist verified identity');
assert.ok(source.includes("evidence.apiDescriptionHash!==m.apiDescriptionHash"),'Prepared CV must match backend description');
assert.ok(source.includes("norm(snap.activeRole)!==norm(cvManifest.roleTitle)"),'Fill must check live application title');

assert.ok(source.includes("run('audit-cv.js')"));
assert.ok(source.includes("read('profile.json')"));
assert.ok(source.includes("--repair-cv"),'Workday recovery mode must be accessible');
assert.ok(source.includes("run('repair-cv.js')"),'Workday repair must use conservative local correction');
assert.ok(source.includes("run('audit-cv.js');"),'Workday recovery must run an independent auditor');
assert.ok(source.includes("after.status!=='PASS'"),'Failed repair must not register a verified CV');
assert.ok(source.includes("currentJD!==job.description"),'Must verify saved JD against live backend');
assert.ok(source.includes("identity.confirmed"),'Must verify job identity before repair');

assert.ok(!/\.click\s*\(/.test(source),'No automated click on any Workday control');
assert.ok(!/\.setInputFiles\s*\(/.test(source),'No resume upload before explicit approval');
console.log('PASS: JR4941 Workday URL isolation, CV-audit guards and no-submit/no-click protections.');
