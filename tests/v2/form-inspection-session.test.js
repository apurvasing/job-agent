'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {inspectManualPages,makePageRecord,appendInspectionPage,parseProgress}=require('../../v2-form-inspection-session');
const {jobIdFromUrl,inspectEasyApplyPages}=require('../../v2-form-inspector');

const jobId='4492573387';
const fixture=(current,total=5,overrides={})=>({currentJobId:jobId,form:{verified:true,dialogs:1,matches:1,
 heading:'Apply to Modlix',progress:`${current} of ${total}`,
 fields:[{label:'Email address*',type:'email',required:true,hasValue:true,value:'private@example.com'},
  {label:'Mobile phone number*',type:'tel',required:true,hasValue:false,value:''}],...overrides}});
async function immediatePoll(read,{isReady=form=>form.verified===true,shouldStop=()=>null}={}){
 const form=await read();
 const reason=shouldStop(form);if(reason)return {status:'stopped',form,reason,polling:{polls:1,snapshots:[]}};
 return isReady(form)?{status:'ready',form,polling:{polls:1,snapshots:[]}}:{status:'timeout',form,reason:'fixture timeout',polling:{polls:1,snapshots:[]}};
}

test('manual inspection appends all five pages without storing field values',async()=>{
 let current=1;const records=[],manualAdvances=[];
 const result=await inspectManualPages({jobId,readSnapshot:async()=>fixture(current),
  promptForAdvance:async({next})=>{manualAdvances.push(next);current=next;return true;},
  appendPage:async record=>{records.push(record);return {reportPath:'/local/report.json',pageCount:records.length};},
  reportPath:'/local/report.json',startedAt:'2026-12-15T00:00:00.000Z',pollForForm:immediatePoll});
 assert.equal(result.status,'COMPLETE');
 assert.equal(result.pagesRecorded,5);
 assert.deepEqual(manualAdvances,[2,3,4,5]);
 assert.deepEqual(records.map(page=>page.progress.current),[1,2,3,4,5]);
 assert.deepEqual(records[0].fields.map(field=>[field.label,field.type,field.required,field.hasValue]),[
  ['Email address*','email',true,true],['Mobile phone number*','tel',true,false]
 ]);
 assert.doesNotMatch(JSON.stringify(records),/private@example\.com/);
 assert.doesNotMatch(JSON.stringify(records),/"value"/);
});

test('manual inspection stops when the modal closes or job identity changes',async t=>{
 await t.test('modal closed',async()=>{
  let current=1,records=[];
  const result=await inspectManualPages({jobId,readSnapshot:async()=>current===1?fixture(1):{currentJobId:jobId,form:{verified:false,dialogs:0}},
   promptForAdvance:async()=>{current=2;return true;},appendPage:async record=>{records.push(record);return {};},
   pollForForm:immediatePoll});
  assert.equal(result.status,'NEEDS_INPUT');assert.match(result.reason,/modal closed/i);assert.equal(records.length,1);
 });
 await t.test('job identity changed',async()=>{
  let changed=false,records=[];
  const result=await inspectManualPages({jobId,readSnapshot:async()=>changed?{currentJobId:'9999999999',form:{verified:true,dialogs:1,progress:'2 of 5',fields:[]}}:fixture(1),
   promptForAdvance:async()=>{changed=true;return true;},appendPage:async record=>{records.push(record);return {};},
   pollForForm:immediatePoll});
  assert.equal(result.status,'NEEDS_INPUT');assert.match(result.reason,/identity changed/i);assert.equal(records.length,1);
 });
 await t.test('dialog replaced by another modal',async()=>{
  let replaced=false,records=[];
  const result=await inspectManualPages({jobId,readSnapshot:async()=>replaced?{currentJobId:jobId,form:{verified:false,dialogs:1,titles:['Message to Modlix']}}:fixture(1),
   promptForAdvance:async()=>{replaced=true;return true;},appendPage:async record=>{records.push(record);return {};},
   pollForForm:immediatePoll});
  assert.equal(result.status,'NEEDS_INPUT');assert.match(result.reason,/closed or changed to another dialog/i);assert.equal(records.length,1);
 });
});

test('inspection requires sequential visible page progress and begins on page one',async()=>{
 assert.deepEqual(parseProgress('3 of 5'),{current:3,total:5});
 assert.equal(parseProgress('Page 3 / 5 pages').current,3);
 let records=[];
 const startedOnThree=await inspectManualPages({jobId,readSnapshot:async()=>fixture(3),promptForAdvance:async()=>true,
  appendPage:async record=>{records.push(record);return {};},pollForForm:immediatePoll});
 assert.equal(startedOnThree.status,'NEEDS_INPUT');assert.equal(records.length,0);
 let current=1;
 const skipped=await inspectManualPages({jobId,readSnapshot:async()=>fixture(current),promptForAdvance:async()=>{current=3;return true;},
  appendPage:async record=>{records.push(record);return {};},pollForForm:immediatePoll});
 assert.equal(skipped.status,'NEEDS_INPUT');assert.equal(records.length,1);
 assert.match(skipped.reason,/skipped or changed unexpectedly/i);
});

test('report writer persists only sanitized inspection metadata',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'v2-inspection-report-'));
 try{
  const reportPath=path.join(dir,'report.json');
  const record=makePageRecord(jobId,{verified:true,progress:'1 of 5',fields:[
   {label:'Contact candidate@example.com +1 (415) 555-0100',type:'text',required:true,hasValue:true,value:'secret'}
  ]},'2026-12-15T00:00:00.000Z');
  appendInspectionPage(reportPath,record,'2026-12-15T00:00:00.000Z');
  appendInspectionPage(reportPath,makePageRecord(jobId,{verified:true,progress:'2 of 5',fields:[]}),
   '2026-12-15T00:00:00.000Z');
  const text=fs.readFileSync(reportPath,'utf8'),report=JSON.parse(text);
  assert.equal(report.pages.length,2);
  assert.equal(report.pages[0].fields[0].label,'Contact [REDACTED EMAIL] [REDACTED PHONE]');
  assert.doesNotMatch(text,/candidate@example\.com|415\)|"value"|secret/);
  assert.equal((fs.statSync(reportPath).mode&0o777),0o600);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('page identity parsing is strict and multi-page inspector contains no click/navigation calls',()=>{
 assert.equal(jobIdFromUrl('https://www.linkedin.com/jobs/view/4492573387/?tracking=anything'),jobId);
 assert.equal(jobIdFromUrl('https://notlinkedin.com/jobs/view/4492573387/'),null);
 assert.equal(jobIdFromUrl('https://www.linkedin.com/jobs-tracker/'),null);
 assert.doesNotMatch(inspectEasyApplyPages.toString(),/\.click\s*\(|\.goto\s*\(/);
 assert.doesNotMatch(inspectManualPages.toString(),/\.click\s*\(|\.goto\s*\(/);
});
