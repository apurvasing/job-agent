'use strict';
// Run: node test-workday-continue.js
// No Chrome, Workday requests, credential reads, or form changes.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {advanceMyInformation,alphabetQuestion,explicitHistory}=
  require('./workday-continue');
const source=fs.readFileSync(require.resolve('./workday-continue'),'utf8');
const {phoneTypeArg,phoneTypeMatches,explicitSource,KEYS}=require('./workday-fields');
const workdayFieldsSource=fs.readFileSync(require.resolve('./workday-fields'),'utf8');
assert.equal(phoneTypeArg(['--phone-type=mobile']),'mobile');
assert.ok(KEYS.phoneType.choices.includes('cell/mobile'),
  'Workday Cell/Mobile must be accepted as an existing Mobile choice');
assert.equal(phoneTypeMatches('Cell/Mobile','mobile'),true);
assert.equal(phoneTypeMatches('Mobile','mobile'),true);
assert.equal(phoneTypeMatches('Cell Phone','mobile'),true);
assert.equal(phoneTypeMatches('Work','mobile'),false);
assert.equal(phoneTypeMatches('Home','mobile'),false);
assert.equal(phoneTypeMatches('Home','home'),true);
assert.equal(phoneTypeMatches('Cell/Mobile','home'),false);
assert.equal(phoneTypeMatches('Other','mobile'),false);
assert.equal(phoneTypeArg(['--phone-type=home']),'home');
assert.throws(()=>phoneTypeArg([]),/Confirm your actual phone type/);
assert.throws(()=>phoneTypeArg(['--phone-type=unknown']));
assert.equal(explicitSource([]),'linkedin');
assert.throws(()=>explicitSource(['--source=other']));
assert.ok(workdayFieldsSource.includes('btn.length!==1'),
  'Named dropdown must have one uniquely scoped button');
assert.ok(workdayFieldsSource.includes('o.found!==1'),
  'Unknown or duplicated dropdown option must stop safely');
assert.ok(source.includes('await fillDiscoveredRequired(page,argv)'),
  'Continue must handle server-reported required source and phone type');
assert.ok(!source.includes('await handlePhoneCode(page,before)'),
  'Do not block on phone code search input mistaken for a required dropdown');
assert.ok(alphabetQuestion('Have you ever worked with Alphabet as Temp/Vendor/Contractor, or as a full-time employee?*'));
assert.ok(!alphabetQuestion('Have you ever accepted a severance payment?*'));
assert.equal(explicitHistory([]),null);
assert.equal(explicitHistory(['--alphabet-history=yes']),'yes');
assert.equal(explicitHistory(['--alphabet-history=no']),'no');
assert.throws(()=>explicitHistory(['--alphabet-history=guess']));
assert.throws(()=>explicitHistory(['--alphabet-history=yes','--alphabet-history=no']));
assert.ok(source.includes("getByRole('button',{name:/^save and continue$/i})"),
  'Only the exact Save and Continue button can advance this stage');
assert.ok(!/getByRole\('button',\{name:\/\^submit/i.test(source),
  'Never match final Submit');
assert.ok(source.includes("prepared();"),'Audited CV identity gate required');
assert.ok(source.includes("markRadio(page)"),'Explicit Yes/No question guard required');
assert.ok(source.includes("verifyPhone(page)"),'Phone code must be positively verified');
assert.ok(source.includes("No form changes"),'Pause on unrecognized stage');
let buttonClicks=0;
const page={
  url:()=> 'https://google.wd501.myworkdayjobs.com/en-US/GOCJobs/job/IN-BLR-BCPV/x_JR4941/apply/applyManually',
  getByRole:()=>({
    count:async()=>1,isVisible:async()=>true,isEnabled:async()=>true,
    click:async()=>{buttonClicks++;}
  })
};
const common={validUrl:()=>true,prepared:()=>({roleTitle:'Product Manager - Applied AI and Engineering'}),
  inspect:async()=>({
    closed:false,password:false,security:false,
    activeRole:'Product Manager - Applied AI and Engineering',
    view:'My Experience',buttons:['Save and Continue'],
    radioGroups:[],fields:[],requiredPending:[]
  })};
(async()=>{
  await assert.rejects(()=>advanceMyInformation(page,common,[]),/Only My Information is automated/i);
  assert.equal(buttonClicks,0);
  const unknown={...common,inspect:async()=>({
    closed:false,password:false,security:false,
    activeRole:'Product Manager - Applied AI and Engineering',
    view:'My Information',buttons:['Save and Continue'],
    radioGroups:[{question:'Have you ever worked in a regulated industry?',options:['Yes','No'],answered:false}],
    fields:[],requiredPending:[]
  })};
  await assert.rejects(()=>advanceMyInformation(page,unknown,[]),/Unexpected Yes\/No question/);
  assert.equal(buttonClicks,0);
  await assert.rejects(()=>advanceMyInformation(page,{
    ...common,prepared:()=>({roleTitle:'Other Job'})
  },[]),/title differs from audited CV/);
  assert.equal(buttonClicks,0);
  console.log('PASS: Workday question selection, explicit answer validation, identity and no-submit guards.');
})().catch(e=>{console.error(e);process.exitCode=1;});
