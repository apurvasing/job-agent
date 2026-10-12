'use strict';
// Offline guard tests: no Workday browser session or user files accessed.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {experience,checkStage,SECTION_TITLES}=require('./workday-experience');
const source=fs.readFileSync(require.resolve('./workday-experience'),'utf8');
assert.equal(SECTION_TITLES.work,'Work Experience');
assert.equal(SECTION_TITLES.education,'Education');
assert.ok(source.includes("candidates.length!==1"),'Ambiguous Add buttons must stop');
assert.ok(source.includes("await trigger.click"),'Only scoped Add may open');
assert.ok(source.includes("argv.includes('--upload-cv')"),'CV upload requires explicit flag');
assert.ok(source.includes("const manifest=prepared()"),'Requires approved CV');
assert.ok(source.includes("fileSlots.filter(x=>x.associated&&!x.multiple)"),
  'CV upload requires uniquely associated file input');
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
