'use strict';
const {readSavedJobs}=require('./saved-jobs-reader');
const state=require('./easy-apply-state');
const {withBatchLock}=require('./v2-batch-lock');

async function main(){
  const args=new Set(process.argv.slice(2));
  const valueAfter=flag=>{
    const i=process.argv.indexOf(flag);
    return i>=0?process.argv[i+1]:undefined;
  };
  if(args.has('--recover-identity')){
    await withBatchLock(async()=>{
      const recovered=state.recoverIdentityChanges();
      console.log('IDENTITY RECOVERY COMPLETE\\n'+JSON.stringify(recovered,null,2));
      console.log('Only verified Easy Apply records were returned to PENDING. No application forms were opened and no applications were submitted.');
    });
    return;
  }
  if(args.has('--resume-job')){
    const jobId=valueAfter('--resume-job');
    if(!jobId) throw new Error('--resume-job requires a LinkedIn job ID.');
    await withBatchLock(async()=>{
      const job=state.resumeJob(jobId);
      console.log('APPLICATION RESUMED FROM VERIFIED CHECKPOINT\\n'+JSON.stringify({jobId:job.jobId,title:job.title,company:job.company,status:job.status},null,2));
      console.log('The existing LinkedIn application will be reopened; final submission remains manual.');
    });
    return;
  }
  if(args.has('--allow-one-preparation-retry')){
    const jobId=valueAfter('--allow-one-preparation-retry');
    if(!jobId) throw new Error('--allow-one-preparation-retry requires a LinkedIn job ID.');
    await withBatchLock(async()=>{
      const job=state.grantOnePreparationRetry(jobId,'Modlix');
      console.log('ONE-TIME PREPARATION RETRY GRANTED\\n'+JSON.stringify({jobId:job.jobId,title:job.title,company:job.company,status:job.status,preparationAttempts:job.preparationAttempts},null,2));
      console.log('Status remains NEEDS_INPUT. No job was re-queued, no LinkedIn page was opened, and no application was submitted.');
    });
    return;
  }
  if(args.has('--prepare-job')){
    const jobId=valueAfter('--prepare-job');
    if(!jobId) throw new Error('--prepare-job requires a LinkedIn job ID.');
    await withBatchLock(async()=>{
      const {prepareSpecific}=require('./v2-prepare-runner');
      await prepareSpecific(jobId);
    });
    return;
  }
  if(args.has('--restore-verified-jd')){
    const jobId=valueAfter('--restore-verified-jd');
    if(!jobId) throw new Error('--restore-verified-jd requires a LinkedIn job ID.');
    await withBatchLock(async()=>{
      const job=state.restoreVerifiedJobDescription(jobId);
      console.log('VERIFIED JOB DESCRIPTION RESTORED FOR MANUAL REVIEW\n'+JSON.stringify({
        jobId:job.jobId,title:job.title,company:job.company,status:job.status,
        descriptionLength:job.jobDescription.length,descriptionSource:job.descriptionSource,
        preparationAttempts:job.preparationAttempts,pdfQA:job.pdfQA
      },null,2));
      console.log('No LinkedIn page was opened, no application form was opened, and no application was submitted.');
    });
    return;
  }
  if(args.has('--retry-job')){
    const jobId=valueAfter('--retry-job');
    if(!jobId) throw new Error('--retry-job requires a LinkedIn job ID.');
    await withBatchLock(async()=>{
      const job=state.retryJob(jobId);
      console.log('JOB RE-QUEUED FOR PREPARATION\\n'+JSON.stringify({jobId:job.jobId,title:job.title,company:job.company,status:job.status},null,2));
      console.log('No application forms were opened and no applications were submitted.');
    });
    return;
  }
  if(args.has('--dashboard') || args.has('--report')){
    const dashboard=require('./v2-dashboard');
    const data=dashboard.dashboard();
    if(args.has('--report') && valueAfter('--report')==='csv') console.log(dashboard.toCsv(data));
    else if(args.has('--report') && valueAfter('--report')==='events') console.log(dashboard.auditCsv(state.auditEvents()));
    else if(args.has('--report') && valueAfter('--report')==='json') console.log(JSON.stringify(data,null,2));
    else console.log(dashboard.renderText(data));
    return;
  }
  if(args.has('--status')){
    const report=state.summary();
    console.log('EASY APPLY V2 STATUS');
    console.log(JSON.stringify({total:report.total,counts:report.counts,workspace:report.root},null,2));
    for(const job of report.jobs) console.log(job.status.padEnd(18),job.jobId,job.title,'—',job.company);
    return;
  }
  if(args.has('--scan')){
    await withBatchLock(async()=>{
      const result=await readSavedJobs();
      const queue=state.upsertSavedJobs(result.jobs,{complete:result.complete===true});
      console.log('SAVED JOBS SCAN COMPLETE');
      console.log(JSON.stringify({page:result.pageUrl,detected:result.jobs.length,complete:result.complete===true,
        easyApply:result.jobs.filter(j=>j.easyApply).length,
        pending:queue.jobs.filter(j=>j.status==='PENDING').length,workspace:state.ROOT},null,2));
      console.log('No application forms were opened and no applications were submitted.');
    });
    return;
  }
  if(args.has('--inspect-form')){
    const jobId=valueAfter('--inspect-form');
    await withBatchLock(async()=>{
      const {inspectEasyApply}=require('./v2-form-inspector');
      const result=await inspectEasyApply(jobId);
      console.log('V2 FORM INSPECTION\\n'+JSON.stringify(result,null,2));
      console.log('Inspection only: no fields filled and no submission controls clicked.');
    });
    return;
  }
  if(args.has('--inspect-pages')){
    const jobId=valueAfter('--inspect-pages');
    if(!jobId) throw new Error('--inspect-pages requires a LinkedIn job ID.');
    const {inspectEasyApplyPages}=require('./v2-form-inspector');
    console.log('Read-only multi-page inspection. Keep the matching LinkedIn job tab open with Easy Apply already open.');
    console.log('The inspector will never click page controls; advance pages manually in LinkedIn.');
    const result=await inspectEasyApplyPages(jobId);
    console.log('V2 MULTI-PAGE FORM INSPECTION\n'+JSON.stringify(result,null,2));
    return;
  }
  if(args.has('--diagnose-identity')){
    const jobId=valueAfter('--diagnose-identity');
    if(!jobId)throw new Error('--diagnose-identity requires a LinkedIn job ID.');
    const {diagnoseJobIdentity}=require('./v2-application-runner');
    await diagnoseJobIdentity(jobId);
    return;
  }
  if(args.has('--batch')){
    await withBatchLock(async()=>{
      const scan=await readSavedJobs();
      const inventory=state.upsertSavedJobs(scan.jobs,{complete:scan.complete===true});
      console.log('Saved Jobs inventory refreshed:',scan.jobs.length,'jobs; complete scan:',scan.complete===true,'; queue total:',inventory.jobs.length);
      const {preparePending}=require('./v2-prepare-runner');
      const {runReadyApplications}=require('./v2-application-runner');
      await preparePending({limit:valueAfter('--limit')});
      await runReadyApplications({limit:valueAfter('--limit')});
      console.log('Batch complete. Review each READY_FOR_REVIEW job and submit manually in LinkedIn.');
    });
    return;
  }
  if(args.has('--run-ready')){
    await withBatchLock(async()=>{
      const {runReadyApplications}=require('./v2-application-runner');
      await runReadyApplications({limit:valueAfter('--limit')});
    });
    return;
  }
  if(args.has('--prepare')){
    await withBatchLock(async()=>{
      const {preparePending}=require('./v2-prepare-runner');
      await preparePending({limit:valueAfter('--limit')});
    });
    return;
  }
  console.log('Usage: npm run easy-apply:v2 -- --scan | --status | --dashboard | --report csv|json|events | --recover-identity | --resume-job <jobId> | --allow-one-preparation-retry <jobId> | --retry-job <jobId> | --restore-verified-jd <jobId> | --prepare-job <jobId> | --prepare --limit N | --run-ready --limit N | --batch | --inspect-form <jobId> | --inspect-pages <jobId> | --diagnose-identity <jobId>');
  console.log('--batch prepares and processes pending saved Easy Apply jobs sequentially (one worker at a time). It fills only verified fields, uploads the tailored CV and stops at final review; it never submits.');
}
main().catch(error=>{console.error('EASY APPLY V2 ERROR:',error.message);process.exitCode=1;});
