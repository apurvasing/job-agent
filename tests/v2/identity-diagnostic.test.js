'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const runner=require('../../v2-application-runner');
const cli=fs.readFileSync(path.join(__dirname,'../../easy-apply-v2.js'),'utf8');

test('identity title comparison preserves case-insensitive exact equality',()=>{
 const saved={jobId:'4492573387',title:'Senior Product Manager',company:'Modlix'};
 const live={url:'https://www.linkedin.com/jobs/view/4492573387/',title:'senior product manager',company:'Modlix'};
 const checks=runner.compareJobIdentity(saved,live);
 assert.equal(checks.title.pass,true);
 assert.equal(checks.jobId.pass,true);
 assert.equal(checks.employer.pass,true);
});

test('identity title comparison still rejects suffixes and substantive title differences',()=>{
 const saved={jobId:'4492573387',title:'Senior Product Manager',company:'Modlix'};
 for(const title of ['Senior Product Manager — Hybrid','Product Manager','Senior Product Manager II']){
  const checks=runner.compareJobIdentity(saved,{url:'https://www.linkedin.com/jobs/view/4492573387/',title,company:'Modlix'});
  assert.equal(checks.title.pass,false,title);
  assert.equal(checks.jobId.pass,true,title);
 }
});

test('identity diagnostic is a separate read-only CLI path',()=>{
 assert.match(cli,/if\(args\.has\('--diagnose-identity'\)\)/);
 assert.match(cli,/await diagnoseJobIdentity\(jobId\)/);
 const implementation=fs.readFileSync(path.join(__dirname,'../../v2-application-runner.js'),'utf8');
 const start=implementation.indexOf('async function diagnoseJobIdentity');
 const end=implementation.indexOf('async function runReadyApplications',start);
 const diagnostic=implementation.slice(start,end);
 assert.doesNotMatch(diagnostic,/run\(page|updateStatus|atomic\(|prepareIsolatedCV|click\(/);
 assert.match(diagnostic,/page\.close\(\)/);
});
