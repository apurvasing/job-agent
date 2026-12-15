'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {chromium}=require('playwright');
const state=require('./easy-apply-state');
const {prepareIsolatedCV}=require('./v2-cv-preparer');
const {run}=require('./v2-easy-apply-worker');
const CDP=process.env.JOB_AGENT_CDP||'http://127.0.0.1:9222';
const hash=s=>crypto.createHash('sha256').update(String(s)).digest('hex');
function atomic(file,value){
 const temp=file+'.'+process.pid+'.tmp';
 fs.writeFileSync(temp,JSON.stringify(value,null,2)+'\n',{mode:0o600});
 fs.renameSync(temp,file);
}
async function runReadyApplications(options={}){
 const limit=Math.max(1,Math.min(1000,Number(options.limit)||1000));
 const ready=state.summary().jobs.filter(j=>{
  if(j.status!=='READY_FOR_REVIEW'||j.saved!==true||!j.easyApply||j.expired||j.alreadyApplied)return false;
  const checkpoint=path.join(state.ROOT,'jobs',j.jobId,'worker-state.json');
  try{return JSON.parse(fs.readFileSync(checkpoint,'utf8')).applicationCheckpoint?.finalReviewReached!==true;}
  catch{return true;}
 }).slice(0,limit);
 if(!ready.length){console.log('No READY_FOR_REVIEW jobs. Run --prepare first.');return;}
 const browser=await chromium.connectOverCDP(CDP);
 try{
  const contexts=browser.contexts();
  if(!contexts.length)throw new Error('No Chrome context is available.');
  const context=contexts[0],results=[];
  for(const job of ready){
   const dir=path.join(state.ROOT,'jobs',job.jobId);
   const workerFile=path.join(dir,'worker-state.json');
   const workerState=fs.existsSync(workerFile)?JSON.parse(fs.readFileSync(workerFile,'utf8')):{};
   const description=job.jobDescription;
   if(!description||description.length<250){state.updateStatus(job.jobId,'NEEDS_INPUT',{note:'Full verified job description is missing.'});continue;}
   const identity={marker:job.jobId,key:job.jobId};
   const liveState={...workerState,jobDescription:description,descriptionHash:hash(description),
    detectedTitle:job.title+' | '+job.company,employer:job.company};
   const save=()=>atomic(workerFile,liveState);
   const page=await context.newPage();
   try{
    await page.goto('https://www.linkedin.com/jobs/view/'+job.jobId+'/',{waitUntil:'domcontentloaded',timeout:45000});
    await page.waitForTimeout(1200);
    const live=await page.evaluate(()=>({
     url:location.href,title:(document.querySelector('h1')?.innerText||'').replace(/\s+/g,' ').trim(),
     company:(document.querySelector('.job-details-jobs-unified-top-card__company-name,.jobs-unified-top-card__company-name')?.innerText||'').replace(/\s+/g,' ').trim()
    }));
    if(!new RegExp('/jobs/view/'+job.jobId+'(?:/|$)').test(new URL(live.url).pathname))
      throw new Error('Active tab does not match queued LinkedIn job ID.');
    if(live.title.toLowerCase()!==job.title.toLowerCase())
      throw new Error('Live job title mismatch; refusing to open application.');
    if(live.company&&job.company&&!live.company.toLowerCase().includes(job.company.toLowerCase())&&!job.company.toLowerCase().includes(live.company.toLowerCase()))
      throw new Error('Live employer mismatch; refusing to open application.');
    const provider=(_base,_identity,_state)=>{
     const cv=prepareIsolatedCV(__dirname,{...job,jobDescription:description});
     return {valid:true,pdf:cv.pdf,reused:cv.reused};
    };
    const result=await run(page,__dirname,identity,liveState,save,provider);
    const note=result.reason||result.status;
    if(result.status==='review-needed'){
     liveState.applicationCheckpoint={...(liveState.applicationCheckpoint||{}),jobId:job.jobId,finalReviewReached:true,submitted:false,updatedAt:new Date().toISOString()};
     save();
     state.updateStatus(job.jobId,'READY_FOR_REVIEW',{note:'LinkedIn final review reached. User must inspect and submit manually.'});
    }else{
     const hasCheckpoint=!!(liveState.applicationCheckpoint &&
       liveState.applicationCheckpoint.jobId===job.jobId &&
       liveState.applicationCheckpoint.submitted!==true);
     state.updateStatus(job.jobId,hasCheckpoint?'PAUSED':'NEEDS_INPUT',{
      note:String(note).slice(0,260)
     });
    }
    results.push({jobId:job.jobId,title:job.title,company:job.company,...result,submitted:false});
   }catch(error){
    state.updateStatus(job.jobId,'NEEDS_INPUT',{note:String(error.message||error).slice(0,260)});
    results.push({jobId:job.jobId,status:'NEEDS_INPUT',reason:String(error.message||error),submitted:false});
   }finally{if(!page.isClosed())await page.close().catch(()=>{});}
  }
  console.log('V2 APPLICATION RUN RESULTS\\n'+JSON.stringify(results,null,2));
  console.log('Safety boundary: no final Submit/Send/confirmation control was clicked.');
 }finally{await browser.close().catch(()=>{});}
}
module.exports={runReadyApplications};
