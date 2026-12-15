'use strict';
const state=require('./easy-apply-state');
const fs=require('node:fs');
const path=require('node:path');

function safeDate(value){
 const date=new Date(value||0);
 return Number.isFinite(date.getTime())?date.toISOString():'';
}
function dashboard(){
 const report=state.summary();
 const rows=report.jobs.map(job=>{
  const dir=path.join(state.ROOT,'jobs',job.jobId);
  let checkpoint={};
  try{checkpoint=JSON.parse(fs.readFileSync(path.join(dir,'worker-state.json'),'utf8'));}catch{}
  const step=checkpoint.applicationCheckpoint||{};
  return {
   jobId:job.jobId,title:job.title,company:job.company,status:job.status,
   easyApply:job.easyApply===true,saved:job.saved===true,
   updatedAt:safeDate(job.updatedAt||job.lastSeenAt||job.firstSeenAt),
   checkpointStep:step.step||0,finalReviewReached:step.finalReviewReached===true,
   submitted:job.submitted===true,details:job.details||''
  };
 });
 const counts={};for(const status of state.STATUSES)counts[status]=rows.filter(row=>row.status===status).length;
 return {generatedAt:new Date().toISOString(),workspace:report.root,total:rows.length,counts,
  attention:rows.filter(row=>['NEEDS_INPUT','PAUSED','FAILED'].includes(row.status)).length,
  readyForManualReview:rows.filter(row=>row.status==='READY_FOR_REVIEW').length,
  submitted:rows.filter(row=>row.submitted).length,jobs:rows};
}
function csvEscape(value){const s=String(value??'');return /[",\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;}
function toCsv(data){
 const columns=['jobId','title','company','status','easyApply','saved','updatedAt','checkpointStep','finalReviewReached','submitted','details'];
 return [columns.join(','),...data.jobs.map(row=>columns.map(key=>csvEscape(row[key])).join(','))].join('\n');
}
function renderText(data){
 const lines=[
  'NOVA / EASY APPLY V2 DASHBOARD',
  'Generated: '+data.generatedAt,
  'Workspace: '+data.workspace,
  'Jobs: '+data.total+' | Attention: '+data.attention+' | Manual review ready: '+data.readyForManualReview+' | Submitted (user-confirmed): '+data.submitted,
  '',
  'STATUS COUNTS'
 ];
 for(const [status,count] of Object.entries(data.counts))lines.push(status.padEnd(18)+count);
 lines.push('','JOB QUEUE');
 for(const job of data.jobs)lines.push([
  job.status.padEnd(17),job.jobId,job.company+' — '+job.title,
  job.finalReviewReached?'[FINAL REVIEW]':'',job.checkpointStep?'[STEP '+job.checkpointStep+']':'',
  job.details?'— '+job.details:''
 ].filter(Boolean).join(' '));
 return lines.join('\n');
}
function auditCsv(events){
 const columns=['timestamp','event','jobId','title','company','status','reason'];
 return [columns.join(','),...events.map(row=>columns.map(key=>csvEscape(row[key])).join(','))].join('\\n');
}
module.exports={dashboard,toCsv,auditCsv,renderText};
