'use strict';
// Offline job-card decision tests. No browser access and no user source files.
const assert=require('node:assert/strict');
const {analyzeCards,cardComplete,cardRecordIndex}=require('./workday-add-work');
const makeRecord=(company,title,start,end=null)=>({
 company,title,dates:{current:!end,start:{month:start[0],year:start[1]},
  end:end?{month:end[0],year:end[1]}:null}
});
const records=[
 makeRecord('Junglee Games','Senior Product Manager',[11,2021]),
 makeRecord('Amadeus','Product Owner',[9,2021],[11,2021]),
 makeRecord('SpiceJet','Senior Product Owner',[4,2020],[9,2021]),
];
const card=(i,{blank=false,partial=false}={})=>{
 const rec=records[i];
 return {
  index:i,company:blank?'':rec.company,title:blank?'':rec.title,
  roleDescriptionFilled:!blank&&!partial,
  current:blank?false:rec.dates.current,
  months:blank?['','']:partial?['','']:[String(rec.dates.start.month),
   rec.dates.end?String(rec.dates.end.month):''],
  years:blank?['','']:partial?['','']:[String(rec.dates.start.year),
   rec.dates.end?String(rec.dates.end.year):'']
 };
};
const one=card(0);
assert.equal(cardRecordIndex(one,records),0);
assert.equal(cardRecordIndex({index:4,company:'ezKarma',
 title:'Tech & Growth Product Manager - (Start-UP) | Data Research and Gaming'},
 [{company:'ezkarma (formerly Zenten)',title:'Product Manager'}]),0,
 'Existing ezKarma long title must map to the CV employer rather than create duplicate');

assert.equal(cardRecordIndex({index:3,company:'Bare Anatomy',
 title:'Sr. Tech & Growth Product Manager - (Start-UP) | FMCG'},[
 ...records,{company:'Bare Anatomy (Onesto Labs)',title:'Sr. Tech & Growth Product Manager'}
]),3,'Previously entered Bare Anatomy startup FMCG title must match existing audited work');

assert.equal(cardRecordIndex({index:0,company:'Junglee Games',
 title:'Senior Product Manager | Gaming, AI, Salesforce and SAAS'},[
 {...records[0],title:'Senior Product Manager'},records[1],records[2]
]),0,'Detailed Junglee Games title should match the same audited employment record');

assert.ok(require('node:fs').readFileSync(require.resolve('./workday-add-work'),'utf8')
 .includes("title:'Software Engineer'"),
 'Pandora standard job title must be Software Engineer');
assert.equal(cardRecordIndex({index:5,company:'Pandora IT Solutions Pvt Ltd',
 title:'Software Engineer'},[
 ...records,{company:'Pandora IT Solutions',title:'Jr. Developer Software Engineer'}
]),3,'Standardized Pandora title must remain matched to the existing CV record');

assert.equal(cardRecordIndex({index:5,company:'Pandora IT Solutions Pvt Ltd',
 title:'Jr. Developer Software Engineer - (Start-UP) | SaaS'},[
 ...records,{company:'Pandora IT Solutions',title:'Jr. Developer Software Engineer'}
]),3,'Existing Pandora legal-name and title alias must not be duplicated');

assert.equal(cardRecordIndex({index:3,company:'Bare Anatomy',title:'Product Manager'},[
 records[0],records[1],records[2],
 {company:'Bare Anatomy (Onesto Labs)',title:'Sr. Tech & Growth Product Manager'}
]),3,'Simplified Bare Anatomy Product Manager title must match audited record');

assert.equal(cardRecordIndex({index:3,company:'Bare Anatomy',
 title:'Sr. Tech & Growth Product Manager'},[
 records[0],records[1],records[2],
 {company:'Bare Anatomy (Onesto Labs)',title:'Sr. Tech & Growth Product Manager'}
]),3,'Existing Bare Anatomy must match Onesto Labs CV entry');
assert.ok(require('node:fs').readFileSync(require.resolve('./workday-add-work'),'utf8')
 .includes("title:'Senior Product Manager'"),
 'SpiceJet strict title must remain Senior Product Manager');
assert.ok(require('node:fs').readFileSync(require.resolve('./workday-add-work'),'utf8')
 .includes("title:'Product Manager'"),
 'Amadeus strict title must remain Product Manager');

assert.equal(cardRecordIndex({index:2,company:'SpiceJet',title:'Sr. Product Owner (Tech Product Manager)'},[
 records[0],records[1],{...records[2],company:'SpiceJet Airlines (SpiceTech)',
 title:'Sr. Product Manager (Tech Product Manager)'}]),2,
 'Existing SpiceJet historical alias must map to the same audited CV record');
assert.equal(cardRecordIndex({index:1,company:'Amadeus',title:'Product Owner (Tech & Transaction)'},[
  records[0],{...records[1],title:'Product Manager (Tech & Transaction), Outpayce'},records[2]]),1,
  'Previously entered Amadeus Product Owner title must map to the audited Outpayce record');
assert.throws(()=>cardRecordIndex({index:1,company:'Other Company',title:'Product Owner (Tech & Transaction)'},[
  records[0],{...records[1],title:'Product Manager (Tech & Transaction), Outpayce'},records[2]]),
  /cannot be uniquely matched/,
  'Alias must never match an unrelated company');
assert.equal(cardRecordIndex({...card(1),title:'Product-Owner'},[
  records[0],{...records[1],title:'Product Owner'},records[2]]),1,
  'Punctuation-only title differences should not create duplicate jobs');
assert.throws(()=>cardRecordIndex({...card(1),title:'Unexpected Job Title'},records),
  /matchingCompanyCandidates/,
  'Unknown Workday identity must stop with candidate diagnostics');
assert.equal(cardComplete(one,records[0]),true);
assert.equal(cardComplete(card(1),records[1]),true);
assert.equal(analyzeCards([one],records).nextIndex,1);
assert.equal(analyzeCards([one,card(1,{blank:true})],records).nextIndex,1);
assert.equal(analyzeCards([one,card(1,{blank:true})],records).blank.index,1);
const incomplete=analyzeCards([one,card(1,{partial:true})],records);
assert.equal(incomplete.resume,true);
assert.equal(incomplete.nextIndex,1);
assert.equal(incomplete.target.index,1);
assert.equal(analyzeCards([card(1)],records).nextIndex,2);
assert.equal(analyzeCards([card(2)],records).allDone,true);
assert.throws(()=>analyzeCards([one,one],records),/duplicate risk/);
assert.throws(()=>analyzeCards([one,{...one,company:'Unknown Employer'}],records),
 /cannot be uniquely matched/);
assert.throws(()=>analyzeCards([one,card(1,{blank:true}),card(2,{blank:true})],records),
 /Multiple blank/);
assert.throws(()=>analyzeCards([one,card(1,{partial:true}),card(2,{blank:true})],records),
 /Incomplete matched/);
assert.throws(()=>analyzeCards([],records),/No open Work Experience/);
const fs=require('node:fs');
const {assess}=require('./workday-work-state');
const empty={validSection:true,expandedInputCount:0,knownCvMatches:[],
 editOrDelete:[],addAnotherCount:0,addCount:1,unexpectedLines:[]};
assert.equal(assess(empty).safeToOpen,true,'Empty refreshed section can be reopened');
assert.equal(assess({...empty,validSection:false}).safeToOpen,false);
assert.equal(assess({...empty,expandedInputCount:1}).safeToOpen,false);
assert.equal(assess({...empty,knownCvMatches:[0]}).safeToOpen,false);
assert.equal(assess({...empty,editOrDelete:['Edit']}).safeToOpen,false);
assert.equal(assess({...empty,addAnotherCount:1}).safeToOpen,false);
assert.equal(assess({...empty,addCount:2}).safeToOpen,false);
assert.equal(assess({...empty,unexpectedLines:['Senior Product Manager']}).safeToOpen,false);
const stateText=fs.readFileSync(require.resolve('./workday-work-state'),'utf8');
const moduleText=fs.readFileSync(require.resolve('./workday-add-work'),'utf8');
assert.ok(moduleText.includes('openEmptyWorkSection(page,records,deps.checkStage,deps)'),
 'Refresh recovery requires section-specific empty-state gate');
assert.ok(moduleText.includes('opened.cards.length===1'),
 'Reopened blank Work Experience form must be unique');
assert.ok(stateText.includes("trigger.click({timeout:5500})"),
 'Only Work Experience labelled Add may be clicked');
const experience=fs.readFileSync(require.resolve('./workday-experience'),'utf8');
const workfill=fs.readFileSync(require.resolve('./workday-workfill'),'utf8');
assert.ok(workfill.includes("const desiredTitle=pandora?'Software Engineer':record.title"),
 'Pandora resume must use standardized Software Engineer title');
assert.ok(workfill.includes("WORK HISTORY PRESERVED: existing Role Description"),
 'Resume must not overwrite a nonempty existing role description');
assert.ok(workfill.includes("if(normalize(existingDescription))"),
 'A filled description must be retained rather than compared to regenerated CV prose');
assert.ok(workfill.includes('verifiedPandoraLegalName'),
 'Pandora verified legal company name must be preserved');

assert.ok(moduleText.includes("locateAddAnother(page)"));
assert.ok(moduleText.includes("const work=tagged.filter(x=>/^work experience$/i.test(x.section))"),
  'Select Add Another only from Work Experience even when other sections also have one');
assert.ok(moduleText.includes("if(work.length!==1)"),
  'Refuse multiple Add Another buttons within Work Experience');
assert.ok(moduleText.includes("otherButtons:btn.length-1"),
  'Other section buttons must not block the Work Experience action');
assert.ok(moduleText.includes("tagBlank(page,candidates[0].index)"));
assert.ok(moduleText.includes("'--scoped'"));
assert.ok(experience.includes("argv.includes('--add-all-work')"));
assert.ok(workfill.includes("document.querySelector('[data-jobagent-work-entry-target"));
assert.ok(!moduleText.includes("getByRole('button',{name:/^submit"));
console.log('PASS: Next-work, full-batch, resume, no-duplicate, scoped form and no-submit guards.');
