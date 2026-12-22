'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const runner=require('../../v2-application-runner');
const {chromium}=require('playwright');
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

test('resume page selection reuses a unique matching LinkedIn job tab and fails closed on ambiguous tabs',async()=>{
 const page=id=>({url:()=>`https://www.linkedin.com/jobs/view/${id}/`,isClosed:()=>false});
 const target=page('4492573387'),other=page('4461328533');
 const unique=await runner.selectMatchingJobPage({pages:()=>[other,target]},'4492573387');
 assert.equal(unique.page,target);assert.equal(unique.reused,true);assert.equal(unique.reason,null);
 const none=await runner.selectMatchingJobPage({pages:()=>[other]},'4492573387');
 assert.equal(none.page,null);assert.equal(none.reused,false);
 const duplicate=page('4492573387');
 const selected=await runner.selectMatchingJobPage({pages:()=>[target,duplicate]},'4492573387',{
  scanModalFn:async candidate=>({root:candidate===duplicate?{}:null})
 });
 assert.equal(selected.page,duplicate,'one verified open application tab is preferred');
 const ambiguous=await runner.selectMatchingJobPage({pages:()=>[target,duplicate]},'4492573387',{
  scanModalFn:async()=>({root:null})
 });
 assert.equal(ambiguous.page,null);assert.match(ambiguous.reason,/Multiple open tabs/);
});


test('identity candidate selection prefers visible job-specific DOM evidence over metadata',()=>{
 const selected=runner.selectIdentityCandidate([
  {source:'h1',value:'',visible:false},
  {source:'job-title-card',value:'Product Manager - AI / B2B SaaS/Martech',visible:true},
  {source:'jsonld',value:'Stale title',visible:null}
 ]);
 assert.equal(selected.source,'job-title-card');
 assert.equal(selected.value,'Product Manager - AI / B2B SaaS/Martech');
});

test('identity candidate selection falls back to structured metadata only when DOM title is unavailable',()=>{
 const selected=runner.selectIdentityCandidate([
  {source:'h1',value:'',visible:false},
  {source:'jsonld:JobPosting.title',value:'Product Manager - AI / B2B SaaS/Martech',visible:null},
  {source:'document.title',value:'Jobs',visible:null}
 ]);
 assert.equal(selected.source,'jsonld:JobPosting.title');
});

test('read-only identity extractor finds job title and employer in LinkedIn top-card selectors when h1 is empty',async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.setContent(`<main>
   <h1></h1>
   <div class="job-details-jobs-unified-top-card__job-title">Product Manager - AI / B2B SaaS/Martech</div>
   <div class="job-details-jobs-unified-top-card__company-name">Acme Technologies</div>
  </main>`);
  const extracted=await page.evaluate(runner.extractLiveJobIdentity);
  const title=runner.selectIdentityCandidate(extracted.titleCandidates);
  const company=runner.selectIdentityCandidate(extracted.companyCandidates);
  assert.equal(title.value,'Product Manager - AI / B2B SaaS/Martech');
  assert.equal(title.source,'.job-details-jobs-unified-top-card__job-title');
  assert.equal(company.value,'Acme Technologies');
 }finally{await browser.close();}
});

test('read-only identity extractor uses JobPosting metadata when visible title selectors are empty',async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.setContent(`<h1></h1>
   <script type="application/ld+json">
    {"@context":"https://schema.org","@type":"JobPosting","title":"Product Manager - AI / B2B SaaS/Martech","hiringOrganization":{"@type":"Organization","name":"Acme Technologies"}}
   </script>`);
  const extracted=await page.evaluate(runner.extractLiveJobIdentity);
  const title=runner.selectIdentityCandidate([
   ...extracted.titleCandidates,
   ...extracted.structuredCandidates.filter(x=>x.kind==='title'),
   ...extracted.titleMetaCandidates
  ]);
  const company=runner.selectIdentityCandidate([
   ...extracted.companyCandidates,
   ...extracted.structuredCandidates.filter(x=>x.kind==='company')
  ]);
  assert.equal(title.value,'Product Manager - AI / B2B SaaS/Martech');
  assert.equal(title.source,'jsonld:JobPosting.title');
  assert.equal(company.value,'Acme Technologies');
 }finally{await browser.close();}
});

test('identity diagnostic exposes candidate sources and retains strict title equality',()=>{
 const implementation=fs.readFileSync(path.join(__dirname,'../../v2-application-runner.js'),'utf8');
 assert.match(implementation,/titleCandidates/);
 assert.match(implementation,/titleSource/);
 assert.match(implementation,/companySource/);
 assert.match(implementation,/normalizeIdentityText\(comparedTitle\)===normalizeIdentityText\(savedTitle\)/);
 assert.match(implementation,/if\(!identityChecks\.title\.pass\)/);
});


test('identity extractor does not mistake a generic global heading for the job title',async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.setContent(`<h1>Jobs</h1>
   <script type="application/ld+json">
    {"@type":"JobPosting","title":"Product Manager - AI / B2B SaaS/Martech"}
   </script>`);
  const extracted=await page.evaluate(runner.extractLiveJobIdentity);
  const title=runner.selectIdentityCandidate([
   ...extracted.titleCandidates,
   ...extracted.structuredCandidates.filter(x=>x.kind==='title'),
   ...extracted.titleMetaCandidates
  ]);
  assert.equal(title.value,'Product Manager - AI / B2B SaaS/Martech');
  assert.equal(title.source,'jsonld:JobPosting.title');
 }finally{await browser.close();}
});

// Regression fixtures above cover selector, metadata, and generic-heading fallbacks.

test('identity check requires positive employer evidence when no employer candidate exists',()=>{
 const saved={jobId:'4492573387',title:'Product Manager',company:'Acme Technologies'};
 const missing=runner.compareJobIdentity(saved,{url:'https://www.linkedin.com/jobs/view/4492573387/',title:'Product Manager',company:''});
 assert.equal(missing.employer.pass,false);
 const matched=runner.compareDiagnosticIdentity(saved,{url:'https://www.linkedin.com/jobs/view/4492573387/',title:'Product Manager',company:'Acme Technologies'});
 assert.equal(matched.employer.pass,true);
});

test('document title suffix verifies the saved employer and is removed before exact title comparison',()=>{
 const saved={jobId:'4492573387',title:'Product Manager - AI / B2B SaaS/Martech',company:'Modlix'};
 const checks=runner.compareJobIdentity(saved,{url:'https://www.linkedin.com/jobs/view/4492573387/',
  title:'Product Manager - AI / B2B SaaS/Martech | Modlix',
  documentTitle:'Product Manager - AI / B2B SaaS/Martech | Modlix',company:''});
 assert.deepEqual(checks.title,{saved:saved.title,live:saved.title,rawLive:'Product Manager - AI / B2B SaaS/Martech | Modlix',pass:true});
 assert.deepEqual(checks.employer,{saved:'Modlix',live:'Modlix',source:'document.title suffix',pass:true});
});

test('document title suffix supports a recognized legal employer suffix while keeping title exact',()=>{
 const checks=runner.compareJobIdentity(
  {jobId:'4461328533',title:'Staff Product Manager',company:'Xometry, Inc.'},
  {url:'https://www.linkedin.com/jobs/view/4461328533/',title:'Staff Product Manager | Xometry',
   documentTitle:'Staff Product Manager | Xometry',company:'',companySource:null}
 );
 assert.deepEqual(checks.jobId,{saved:'4461328533',live:'4461328533',pass:true});
 assert.deepEqual(checks.title,{saved:'Staff Product Manager',live:'Staff Product Manager',
  rawLive:'Staff Product Manager | Xometry',pass:true});
 assert.deepEqual(checks.employer,{saved:'Xometry, Inc.',live:'Xometry',source:'document.title suffix',pass:true});
 const wrongTitle=runner.compareJobIdentity(
  {jobId:'4461328533',title:'Senior Product Manager',company:'Xometry, Inc.'},
  {url:'https://www.linkedin.com/jobs/view/4461328533/',title:'Staff Product Manager | Xometry',
   documentTitle:'Staff Product Manager | Xometry',company:''}
 );
 assert.equal(wrongTitle.title.pass,false,'verified employer suffix must not loosen exact title comparison');
});

test('document title suffix parser strips LinkedIn branding before employer extraction',()=>{
 const saved={jobId:'4492573387',title:'Product Manager',company:'Modlix'};
 const checks=runner.compareJobIdentity(saved,{url:'https://www.linkedin.com/jobs/view/4492573387/',
  title:'Product Manager | Modlix',documentTitle:'Product Manager | Modlix | LinkedIn',company:''});
 assert.equal(checks.title.pass,true);
 assert.equal(checks.employer.pass,true);
});

test('wrong document-title employer suffix fails without stripping the suffix',()=>{
 const saved={jobId:'4492573387',title:'Product Manager - AI / B2B SaaS/Martech',company:'Modlix'};
 const checks=runner.compareJobIdentity(saved,{url:'https://www.linkedin.com/jobs/view/4492573387/',
  title:'Product Manager - AI / B2B SaaS/Martech | OtherCo',documentTitle:'Product Manager - AI / B2B SaaS/Martech | OtherCo',company:''});
 assert.equal(checks.title.pass,false);
 assert.equal(checks.employer.pass,false);
});

test('correct employer suffix does not make a wrong title pass',()=>{
 const saved={jobId:'4492573387',title:'Product Manager - AI / B2B SaaS/Martech',company:'Modlix'};
 const checks=runner.compareJobIdentity(saved,{url:'https://www.linkedin.com/jobs/view/4492573387/',
  title:'Senior Product Manager | Modlix',documentTitle:'Senior Product Manager | Modlix',company:''});
 assert.equal(checks.title.pass,false);
 assert.equal(checks.employer.pass,true);
});

test('missing title suffix and company candidate fails employer verification',()=>{
 const saved={jobId:'4492573387',title:'Product Manager',company:'Modlix'};
 const checks=runner.compareJobIdentity(saved,{url:'https://www.linkedin.com/jobs/view/4492573387/',
  title:'Product Manager',documentTitle:'Product Manager',company:''});
 assert.equal(checks.title.pass,true);
 assert.equal(checks.employer.pass,false);
});

test('matching visible company candidate provides employer evidence',()=>{
 const saved={jobId:'4492573387',title:'Product Manager',company:'Modlix'};
 const checks=runner.compareJobIdentity(saved,{url:'https://www.linkedin.com/jobs/view/4492573387/',
  title:'Product Manager',documentTitle:'Product Manager | OtherCo',company:'Modlix'});
 assert.equal(checks.title.pass,true);
 assert.equal(checks.employer.pass,true);
 assert.equal(checks.employer.source,'company candidate');
});

test('job ID mismatch fails even when title and employer match',()=>{
 const saved={jobId:'4492573387',title:'Product Manager',company:'Modlix'};
 const checks=runner.compareJobIdentity(saved,{url:'https://www.linkedin.com/jobs/view/4492573388/',
  title:'Product Manager',company:'Modlix'});
 assert.equal(checks.jobId.pass,false);
 assert.equal(checks.title.pass,true);
 assert.equal(checks.employer.pass,true);
});
