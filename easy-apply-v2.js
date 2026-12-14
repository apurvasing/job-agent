'use strict';
const {readSavedJobs}=require('./saved-jobs-reader');
const state=require('./easy-apply-state');
async function main(){
  const args=new Set(process.argv.slice(2));
  if(args.has('--status')){
    const report=state.summary();
    console.log('EASY APPLY V2 STATUS');
    console.log(JSON.stringify({total:report.total,counts:report.counts,workspace:report.root},null,2));
    for(const job of report.jobs) console.log(
      job.status.padEnd(18),job.jobId,job.title,'—',job.company);
    return;
  }
  if(!args.has('--scan')){
    console.log('Usage: npm run easy-apply:v2 -- --scan | --status');
    console.log('Scan is read-only on LinkedIn: it reads Saved Jobs and updates only the V2 local queue.');
    return;
  }
  const result=await readSavedJobs();
  const queue=state.upsertSavedJobs(result.jobs);
  const easy=result.jobs.filter(job=>job.easyApply).length;
  console.log('SAVED JOBS SCAN COMPLETE');
  console.log(JSON.stringify({
    page:result.pageUrl,detected:result.jobs.length,easyApply:easy,
    queued:queue.jobs.filter(job=>job.status==='PENDING').length,
    workspace:state.ROOT
  },null,2));
  console.log('No application forms were opened and no applications were submitted.');
}
main().catch(error=>{console.error('EASY APPLY V2 ERROR:',error.message);process.exitCode=1;});
