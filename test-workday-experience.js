'use strict';
// Offline guard tests: no Workday browser session or user files accessed.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {experience,checkStage,SECTION_TITLES}=require('./workday-experience');
const source=fs.readFileSync(require.resolve('./workday-experience'),'utf8');
const dateModule=require('./workday-date-controls');
const continueSource=fs.readFileSync(require.resolve('./workday-continue'),'utf8');
const skillSelectorSource=fs.readFileSync(require.resolve('./workday-select-skills'),'utf8');
assert.ok(skillSelectorSource.includes('[data-automation-id="multiSelectContainer"]'),
 'Selected Workday skills must be inspected in the actual multiselect');
assert.ok(skillSelectorSource.includes("tokens.includes(n(name))"),
 'Skill proof must match exact visible selected names');

assert.ok(skillSelectorSource.includes('const leaves=exact.filter('),
 'Nested duplicate skill matches must collapse into one option');
assert.ok(skillSelectorSource.includes('rawMatches:exact.length'),
 'Skills diagnostic must distinguish raw nested matches from unique options');

assert.ok(skillSelectorSource.includes("await input.press('Enter',{timeout:3000});"),
 'Workday requires Enter to trigger skill options before selection');
assert.ok(skillSelectorSource.indexOf("await input.press('Enter',{timeout:3000});") <
 skillSelectorSource.indexOf('for(let attempt=0;attempt<16;attempt++)'),
 'Press Enter before polling autocomplete suggestions');

assert.ok(skillSelectorSource.includes('noItemsSeen>=3'),'Stop repeated polling after No Items');
assert.ok(skillSelectorSource.includes("input.press('Enter'"),'Try a single Enter fallback');
assert.ok(skillSelectorSource.includes('after.count>before'),'Verify new skill chip before claiming success');

assert.ok(skillSelectorSource.includes("e.labels||[]"),'Skills selector must recognize native labels');
assert.ok(skillSelectorSource.includes(String.raw`/^type to add skills\s*\*?$/i`),
 'Skills label matcher must accept Type to Add Skills');
assert.ok(!skillSelectorSource.includes(String.raw`/^type to add skills\\s*\\*?$/i`),
 'Double-escaped skills regex prevents matching actual Workday field');
assert.ok(skillSelectorSource.includes('for(let attempt=0;attempt<16;attempt++)'),
 'Skills suggestions need asynchronous polling before selecting');
assert.ok(skillSelectorSource.includes('visibleSuggestions:items.map'),
 'Missing skills suggestions must include dropdown diagnostics');
assert.ok(skillSelectorSource.includes("data-jobagent-skills-input"),'Skills selector must use uniquely tagged input');
assert.ok(skillSelectorSource.includes("if(mapped.count!==1)"),'Missing skills field should stop skills stage once');

assert.ok(continueSource.includes('Save and Continue BLOCKED: unanswered or invalid fields'),
 'Save and Continue must be blocked on missing or invalid fields');
assert.ok(continueSource.includes('if(remaining.length||validation.length)'),
 'Navigation is blocked until visible unanswered and invalid fields are resolved');
assert.ok(source.includes('navigationAllowed:false'),
 'Setup must never authorize navigation with unverified Workday sections');
const workfillSource=fs.readFileSync(require.resolve('./workday-workfill'),'utf8');
assert.ok(dateModule.matches('Month','November',{month:11,year:2021}));
assert.ok(dateModule.matches('Month','Nov',{month:11,year:2021}));
assert.ok(dateModule.matches('Month','11',{month:11,year:2021}));
assert.ok(dateModule.matches('Year','2021',{month:11,year:2021}));
const dateSource=fs.readFileSync(require.resolve('./workday-date-controls'),'utf8');
assert.ok(dateSource.includes("label==='Year'"),'Only year receives keyboard retry');
assert.ok(dateSource.includes('pressSequentially(numeric'), 'Older Workday years use one keyboard-entry fallback');
assert.ok(dateSource.includes('allowPandoraStartYearRepair && pos===0'),
 'Only explicitly verified Pandora start date may be corrected');
assert.ok(dateSource.includes(String.raw`/^\d{4}$/`),
 'Pandora conflicting four-digit year must use a valid digit regex');
assert.ok(!dateSource.includes(String.raw`/^\\d{4}$/`),
 'Double-escaped regex would silently skip Pandora repair');
assert.ok(dateSource.includes("date.year===2010 && date.month===1"),
 'Pandora correction requires January 2010');
assert.ok(dateSource.includes('Conflicting year after numeric fill; preserved'),
 'Existing nonempty conflicting values must never be overwritten');
assert.equal(dateModule.matches('Month','October',{month:11,year:2021}),false);
assert.equal(dateModule.matches('Year','2020',{month:11,year:2021}),false);
assert.ok(workfillSource.includes("return chooseMonthYear(page,startOrEnd,date,repairPandora && startOrEnd==='start')"),
  'Date correction must be scoped to an identified Pandora start date');
assert.ok(dateSource.includes("const intended=label==='Month'?'1':'2010'"),
 'Pandora January 2010 must select both audited numeric date components');
assert.ok(dateSource.includes("choose(page,'Month',pos,date,allowPandoraStartYearRepair)"),
 'Repair permission must reach the start-month selector');
assert.ok(dateSource.includes('await field.pressSequentially(intended'),
  'Rejected Workday month or year fill must allow user-style keyboard correction');
assert.ok(workfillSource.includes('START DATE RETAINED VALUE:'),
  'Rejected correction must report observed and expected years');
assert.ok(workfillSource.includes('DATE WIDGET DIAGNOSTIC:'),
  'Unrecognized date pickers must return specific diagnostics');
assert.ok(!workfillSource.includes("await field.fill(label==='Month'?date.monthName"),
  'Do not use broken direct date input typing path');
assert.equal(SECTION_TITLES.work,'Work Experience');
assert.equal(SECTION_TITLES.education,'Education');
assert.ok(source.includes("candidates.length!==1"),'Ambiguous Add buttons must stop');
assert.ok(source.includes("await trigger.click"),'Only scoped Add may open');
assert.ok(source.includes("argv.includes('--upload-cv')"),'CV upload requires explicit flag');
assert.ok(source.includes("const manifest=prepared()"),'Requires approved CV');
assert.ok(source.includes("fileSlots.filter(x=>x.associated)"),
  'Workday Resume/CV upload must accept multiple=true file inputs');
assert.ok(source.includes("fileSlots.length===1"),
  'Unassociated file input fallback must require exactly one slot');
assert.ok(source.includes("header.toString()!=='%PDF-'"),
  'CV upload must validate real PDF signature');
assert.ok(source.includes("item.setInputFiles([pdf]"),
  'Hidden multi-file input must receive exactly one verified PDF');
assert.ok(source.includes("argv.includes('--setup')"),
  'One-shot setup should orchestrate CV-backed work, upload, then education');
assert.ok(source.includes("if(!work.done){"),
  'Incomplete Workday employment entry must be reported');
assert.ok(source.includes("const resume=await uploadAuditedCV")==false &&
          source.includes("resume=await uploadAuditedCV(page,manifest)"),
  'Setup must continue to independent CV upload after partial work');
assert.ok(source.includes("unresolved.push({section:'Skills'"),
  'Unverified skill selection must be reported without fabricating entries');
assert.ok(source.includes("argv.includes('--open-education')"),
  'Education form opener must be reachable');
assert.ok(source.includes("candidates=before.adds.filter(a=>a.section==='education')"),
  'Education Add must be scoped to Education section');
assert.ok(source.includes("if(!proof.fileSelected&&!proof.listedInPage)"),
  'Do not report upload without filename proof');
assert.ok(!source.includes("getByRole('button',{name:/^submit"),
  'Never click Submit');
assert.ok(!source.includes("getByRole('button',{name:/^save and continue"),
  'Never click next page on unknown My Experience sections');
let clicks=0;
const page={url:()=> 'https://google.wd501.myworkdayjobs.com/en-US/GOCJobs/job/JR4941/apply/applyManually',
  locator:()=>({count:async()=>1,isVisible:async()=>true,isEnabled:async()=>true,
    click:async()=>{clicks++}})};
const current={activeRole:'Product Manager - Applied AI and Engineering',
  view:'My Experience',closed:false,password:false,security:false,buttons:['Add','Back','Save and Continue']};
const deps={validUrl:()=>true,prepared:()=>({roleTitle:current.activeRole}),
  inspect:async()=>current};
(async()=>{
  const ok=await checkStage(page,deps);
  assert.equal(ok.manifest.roleTitle,current.activeRole);
  await assert.rejects(()=>checkStage(page,{
    ...deps,inspect:async()=>({...current,view:'Review'})
  }),/not My Experience/);
  await assert.rejects(()=>checkStage(page,{
    ...deps,prepared:()=>({roleTitle:'Wrong Role'})
  }),/differs from audited CV/);
  await assert.rejects(()=>experience(page,deps,['--unsupported']),/Usage/);
  assert.equal(clicks,0,'Preflight failures cannot click Workday buttons');
  console.log('PASS: My Experience stage, CV identity, unique Add, explicit upload and no-submit guards.');
})().catch(e=>{console.error(e);process.exitCode=1;});
