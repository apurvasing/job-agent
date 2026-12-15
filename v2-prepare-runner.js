'use strict';
const fs=require('node:fs');
const path=require('node:path');
const state=require('./easy-apply-state');
const {captureLinkedInJob}=require('./v2-job-capture');
const {prepareIsolatedCV}=require('./v2-cv-preparer');

async function preparePending(options={}) {
  const limit=Math.max(1,Math.min(1000,Number(options.limit)||1000));
  const current=state.summary().jobs;
  for(const interrupted of current.filter(j=>j.status==='PREPARING'))
    state.updateStatus(interrupted.jobId,'PENDING',{note:'Recovered interrupted preparation; safe retry queued.'});
  // A failed deterministic CV validation is a pipeline defect, not missing candidate input.
  // Retry these automatically after a code fix; keep all other NEEDS_INPUT cases on hold.
  for(const retryable of current.filter(j=>j.status==='NEEDS_INPUT' &&
    j.identityChanged!==true &&
    /^(validate-cv\.js failed:|tailor-cv\.js failed:.*GITHUB PROJECTS section missing)/is.test(String(j.details||'')) &&
    j.saved===true && j.easyApply===true && !j.expired && !j.alreadyApplied && j.submitted!==true)) {
    state.updateStatus(retryable.jobId,'PENDING',{note:'Automatically retrying prior CV validation failure after pipeline update.'});
    console.log('Automatically re-queued recoverable CV validation failure:',retryable.jobId);
  }
  const pending=state.summary().jobs.filter(j=>j.status==='PENDING'&&j.saved===true&&j.easyApply&&!j.expired&&!j.alreadyApplied).slice(0,limit);
  if(!pending.length){console.log('No eligible PENDING Easy Apply jobs.');return;}
  const results=[];
  for(const queued of pending){
    console.log('\nPreparing',queued.jobId,queued.title,'—',queued.company);
    try{
      state.updateStatus(queued.jobId,'PREPARING',{note:'Capturing and validating LinkedIn job description.'});
      const captured=await captureLinkedInJob(queued);
      const jobDir=path.join(state.ROOT,'jobs',queued.jobId);
      fs.mkdirSync(jobDir,{recursive:true,mode:0o700});
      const queue=state.loadQueue();
      const index=queue.jobs.findIndex(j=>j.jobId===queued.jobId);
      if(index<0) throw new Error('Queue identity disappeared during preparation.');
      Object.assign(queue.jobs[index],captured);
      fs.writeFileSync(path.join(jobDir,'job.json'),JSON.stringify(queue.jobs[index],null,2)+'\n',{mode:0o600});
      state.saveQueue(queue);
      const cv=prepareIsolatedCV(__dirname,captured);
      state.updateStatus(queued.jobId,'READY_FOR_REVIEW',{note:(cv.reused?'Reused audited CV. ':'Generated tailored CV. ')+'Manual review required; no application form opened.'});
      results.push({jobId:queued.jobId,status:'READY_FOR_REVIEW',pdfPath:cv.pdf,reused:cv.reused});
    }catch(error){
      const reason=String(error.message||error).slice(0,260);
      state.updateStatus(queued.jobId,'NEEDS_INPUT',{note:reason});
      results.push({jobId:queued.jobId,status:'NEEDS_INPUT',reason});
    }
  }
  console.log('\nV2 PREPARATION RESULTS\n'+JSON.stringify(results,null,2));
  console.log('\nNo application forms were opened and no applications were submitted.');
}
async function prepareSpecific(jobId) {
  const id=String(jobId||'');
  if(!/^\\d{6,20}$/.test(id)) throw new Error('--prepare-job requires a valid LinkedIn numeric job ID.');
  const queued=state.summary().jobs.find(job=>job.jobId===id);
  if(!queued) throw new Error('Target job is not present in the V2 queue.');
  if(queued.status!=='PENDING') throw new Error('Target job must be PENDING; current status is '+queued.status+'.');
  if(queued.submitted===true||queued.saved!==true||queued.easyApply!==true||queued.expired===true||queued.alreadyApplied===true)
    throw new Error('Target job is not eligible for Easy Apply preparation.');
  console.log('Preparing only',queued.jobId,queued.title,'—',queued.company);
  try{
    state.updateStatus(id,'PREPARING',{note:'Targeted single-job preparation; capturing and validating LinkedIn job description.'});
    const captured=await captureLinkedInJob(queued);
    const jobDir=path.join(state.ROOT,'jobs',id);
    fs.mkdirSync(jobDir,{recursive:true,mode:0o700});
    const queue=state.loadQueue();
    const index=queue.jobs.findIndex(job=>job.jobId===id);
    if(index<0) throw new Error('Queue identity disappeared during targeted preparation.');
    Object.assign(queue.jobs[index],captured);
    fs.writeFileSync(path.join(jobDir,'job.json'),JSON.stringify(queue.jobs[index],null,2)+'\\n',{mode:0o600});
    state.saveQueue(queue);
    const cv=prepareIsolatedCV(__dirname,captured);
    state.updateStatus(id,'READY_FOR_REVIEW',{note:(cv.reused?'Reused audited CV. ':'Generated tailored CV. ')+'Manual review required; no application form opened.'});
    const result={jobId:id,status:'READY_FOR_REVIEW',pdfPath:cv.pdf,reused:cv.reused};
    console.log('TARGETED PREPARATION RESULT\\n'+JSON.stringify(result,null,2));
    console.log('Only this job was prepared. No application form was opened and no application was submitted.');
    return result;
  }catch(error){
    const reason=String(error.message||error).slice(0,260);
    state.updateStatus(id,'NEEDS_INPUT',{note:reason});
    const result={jobId:id,status:'NEEDS_INPUT',reason};
    console.log('TARGETED PREPARATION RESULT\\n'+JSON.stringify(result,null,2));
    console.log('Only this job was processed. No application was submitted.');
    return result;
  }
}
module.exports={preparePending,prepareSpecific};
