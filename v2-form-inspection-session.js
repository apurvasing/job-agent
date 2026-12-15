'use strict';
const fs=require('node:fs');
const path=require('node:path');

function parseProgress(value){
 const match=String(value||'').trim().match(/^(?:page\s*)?(\d+)\s*(?:\/|of)\s*(\d+)(?:\s+pages?)?$/i);
 if(!match)return null;
 const current=Number(match[1]),total=Number(match[2]);
 return Number.isInteger(current)&&Number.isInteger(total)&&current>=1&&total>=current?{current,total}:null;
}

function redactLabel(value){
 return String(value||'').replace(/\s+/g,' ').trim()
  .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,'[REDACTED EMAIL]')
  .replace(/(?<![\w/])\+?\d[\d\s().-]{6,}\d(?![\w/])/g,'[REDACTED PHONE]')
  .slice(0,160);
}

function makePageRecord(jobId,form,inspectedAt=new Date().toISOString()){
 const progress=parseProgress(form?.progress);
 if(form?.verified!==true||!progress)throw new Error('A verified form page with page progress is required before recording.');
 return {jobId:String(jobId),inspectedAt,progress,
  fields:(form.fields||[]).map(field=>({label:redactLabel(field.label),type:String(field.type||'unknown').slice(0,40),
   required:field.required===true,hasValue:field.hasValue===true}))};
}

function appendInspectionPage(reportPath,pageRecord,startedAt=new Date().toISOString()){
 const dir=path.dirname(reportPath);fs.mkdirSync(dir,{recursive:true});
 let report={schemaVersion:1,jobId:pageRecord.jobId,startedAt,pages:[]};
 if(fs.existsSync(reportPath)){
  report=JSON.parse(fs.readFileSync(reportPath,'utf8'));
  if(report.jobId!==pageRecord.jobId||!Array.isArray(report.pages))throw new Error('Existing inspection report does not match this job.');
 }
 report.updatedAt=new Date().toISOString();
 report.pages.push(pageRecord);
 fs.writeFileSync(reportPath,JSON.stringify(report,null,2)+'\n',{mode:0o600});
 try{fs.chmodSync(reportPath,0o600);}catch{}
 return {reportPath,pageCount:report.pages.length};
}

async function inspectManualPages({jobId,readSnapshot,promptForAdvance,appendPage,reportPath,startedAt,
 pollForForm,timeoutMs,intervalMs,onPageRecorded=()=>{}}){
 const expectedJobId=String(jobId);
 const read=async()=>{
  const snapshot=await readSnapshot();
  return {...snapshot.form,currentJobId:snapshot.currentJobId};
 };
 const shouldStop=form=>form.currentJobId!==expectedJobId
  ?'LinkedIn job identity changed or could not be verified; inspection stopped.'
  :form.dialogs===0?'The Easy Apply modal closed; inspection stopped.'
  :!/^apply\s+to\b/i.test(form.heading||form.titles?.[0]||form.diagnostics?.[0]?.heading||'')
   &&!form.diagnostics?.some(d=>/jobs-easy-apply-modal/.test(d.className||''))
   ?'The Easy Apply modal closed or changed to another dialog; inspection stopped.':null;
 const pollOptions={timeoutMs,intervalMs,shouldStop};
 let result=await pollForForm(read,pollOptions);
 if(result.status!=='ready')return {status:'NEEDS_INPUT',jobId:expectedJobId,reason:result.reason||'The current Easy Apply page could not be verified.',polling:result.polling};
 let progress=parseProgress(result.form.progress);
 if(!progress)return {status:'NEEDS_INPUT',jobId:expectedJobId,reason:'Page progress is not visible; no page was added to the report.'};
 if(progress.current!==1)return {status:'NEEDS_INPUT',jobId:expectedJobId,reason:`Inspection must start on page 1; current page is ${progress.current} of ${progress.total}. Manually return to page 1 and restart.`};
 const pages=[];
 const addCurrent=async()=>{
  const record=makePageRecord(expectedJobId,result.form);
  const report=await appendPage(record);
  pages.push(record);
  onPageRecorded({progress:record.progress,fieldCount:record.fields.length,reportPath:report?.reportPath||reportPath});
  return report;
 };
 let report=await addCurrent();
 while(progress.current<progress.total){
  const continueInspection=await promptForAdvance({current:progress.current,total:progress.total,next:progress.current+1});
  if(!continueInspection)return {status:'STOPPED',jobId:expectedJobId,reason:'Inspection stopped at the user’s request.',pagesRecorded:pages.length,report};
  const prior=progress;
  result=await pollForForm(read,{...pollOptions,
   isReady:form=>form.verified===true&&parseProgress(form.progress)?.current>prior.current,
   timeoutReason:()=>`Page progress did not advance from ${prior.current} of ${prior.total} before the bounded timeout.`});
  if(result.status!=='ready')return {status:'NEEDS_INPUT',jobId:expectedJobId,reason:result.reason||'The next page could not be verified.',pagesRecorded:pages.length,report,polling:result.polling};
  progress=parseProgress(result.form.progress);
  if(!progress||progress.total!==prior.total||progress.current!==prior.current+1)
   return {status:'NEEDS_INPUT',jobId:expectedJobId,reason:'Page progress skipped or changed unexpectedly; no unverified page was added.',pagesRecorded:pages.length,report};
  report=await addCurrent();
 }
 return {status:'COMPLETE',jobId:expectedJobId,pagesRecorded:pages.length,report};
}

module.exports={parseProgress,redactLabel,makePageRecord,appendInspectionPage,inspectManualPages};
