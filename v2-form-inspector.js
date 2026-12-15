'use strict';
const {chromium}=require('playwright');
const {inspectEasyApplyDialog}=require('./v2-form-inspector-dom');
const {inspectManualPages,appendInspectionPage}=require('./v2-form-inspection-session');
const CDP=process.env.JOB_AGENT_CDP||'http://127.0.0.1:9222';
const FORM_LOAD_TIMEOUT_MS=15000;
const FORM_POLL_INTERVAL_MS=500;

function snapshotSummary(form,elapsedMs){
 const d=form.diagnostics?.[0];
 const fields=form.fields||[];
 return {elapsedMs,verified:form.verified,dialogs:form.dialogs,matches:form.matches,
  heading:d?.heading||form.heading||form.titles?.[0]||null,visibleText:d?.visibleText||null,
  visibleControlCounts:d?.visibleControlCounts||{inputs:fields.filter(f=>!/^select|^textarea$/i.test(f.type)).length,
   selects:fields.filter(f=>/^select/i.test(f.type)).length,textareas:fields.filter(f=>/^textarea$/i.test(f.type)).length},
  fieldCount:fields.length,progress:form.progress||null,
  loading:d?.loadingState?.detected||false,nestedApplicationContainer:d?.nestedApplicationContainer?.detected||false};
}

async function pollForApplicationForm(readSnapshot,{timeoutMs=FORM_LOAD_TIMEOUT_MS,intervalMs=FORM_POLL_INTERVAL_MS,
 now=Date.now,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),
 isReady=form=>form.verified===true,shouldStop=()=>null,timeoutReason=null}={}){
 const started=now(),snapshots=[];let polls=0,lastForm;
 while(true){
  lastForm=await readSnapshot();polls++;
  const elapsedMs=now()-started;
  snapshots.push(snapshotSummary(lastForm,elapsedMs));
  if(snapshots.length>10)snapshots.splice(1,1);
  const stopReason=shouldStop(lastForm);
  if(stopReason)return {status:'stopped',form:lastForm,polling:{timeoutMs,intervalMs,polls,snapshots},reason:stopReason};
  if(isReady(lastForm))return {status:'ready',form:lastForm,polling:{timeoutMs,intervalMs,polls,snapshots}};
  const remaining=timeoutMs-(now()-started);
  if(remaining<=0)break;
  await sleep(Math.min(intervalMs,remaining));
 }
 const lastDiagnostic=lastForm?.diagnostics?.[0];
 const reason=typeof timeoutReason==='function'?timeoutReason(lastForm,timeoutMs,polls):lastDiagnostic?.loadingState?.detected
  ?`Easy Apply remained in a loading state for ${timeoutMs} ms (${polls} DOM checks); no visible application fields or nested application container appeared.`
  :'Easy Apply did not render a uniquely verified application form before the bounded timeout.';
 return {status:'timeout',form:lastForm,polling:{timeoutMs,intervalMs,polls,snapshots},reason};
}

function jobIdFromUrl(rawUrl){
 try{const url=new URL(rawUrl),host=url.hostname.toLowerCase();
  if(host!=='linkedin.com'&&!host.endsWith('.linkedin.com'))return null;
  return url.pathname.match(/\/jobs\/view\/(\d+)/)?.[1]||null;}
 catch{return null;}
}

function safeLinkedInPath(rawUrl){
 try{const url=new URL(rawUrl),host=url.hostname.toLowerCase();return host==='linkedin.com'||host.endsWith('.linkedin.com')?`${url.origin}${url.pathname}`:null;}
 catch{return null;}
}

function watchLinkedInNetwork(page){
 const diagnostics={linkedinResponses:0,failedRequests:[],abortedRequests:[],httpErrors:[]};
 const add=(list,item)=>{if(list.length<20)list.push(item);};
 page.on('requestfailed',request=>{
  const path=safeLinkedInPath(request.url());if(!path)return;
  const error=request.failure()?.errorText||'request failed';
  add(/ERR_ABORTED/i.test(error)?diagnostics.abortedRequests:diagnostics.failedRequests,{path,error});
 });
 page.on('response',response=>{
  const path=safeLinkedInPath(response.url());if(!path)return;
  diagnostics.linkedinResponses++;
  if(response.status()>=400)add(diagnostics.httpErrors,{path,status:response.status()});
 });
 return diagnostics;
}

async function inspectEasyApply(jobId){
 if(!/^\d{6,20}$/.test(String(jobId||''))) throw new Error('Verified LinkedIn job ID required.');
 const browser=await chromium.connectOverCDP(CDP);
 let page;
 try{
  const context=browser.contexts()[0];
  if(!context) throw new Error('No Chrome context available.');
  page=await context.newPage();
  const network=watchLinkedInNetwork(page);
  await page.goto('https://www.linkedin.com/jobs/view/'+jobId+'/',{waitUntil:'domcontentloaded',timeout:45000});
  await page.waitForTimeout(1500);

  // LinkedIn may expose the button's accessible name differently across page variants.
  const easyApplyButtons=page.locator('button').filter({hasText:/\bEasy Apply\b/i});
  const buttonCount=await easyApplyButtons.count();
  if(buttonCount!==1){
   const diagnostics=await page.locator('button').evaluateAll(buttons=>buttons
    .filter(b=>b.getClientRects().length)
    .map(b=>(b.innerText||b.getAttribute('aria-label')||'').replace(/\s+/g,' ').trim())
    .filter(t=>/easy apply|apply/i.test(t)).slice(0,12));
   return {status:'NEEDS_INPUT',reason:'Easy Apply button is not unique on the job page.',buttonCount,diagnostics};
  }
  await easyApplyButtons.click({timeout:10000});
  await page.waitForTimeout(700);

  // First-time LinkedIn flows can show a safety reminder before the application modal.
  const reminder=page.locator('[role="dialog"],dialog[open]').filter({hasText:/Job search safety reminder/i});
  if(await reminder.count()){
   const continueButton=reminder.getByRole('button',{name:/Continue applying/i});
   if(await continueButton.count()!==1){
    return {status:'NEEDS_INPUT',reason:'Safety reminder is present but Continue applying is not uniquely identifiable.'};
   }
   await continueButton.click({timeout:8000});
   await page.waitForTimeout(1000);
  }

  const polled=await pollForApplicationForm(
   ()=>page.evaluate(source=>eval(`(${source})(document)`),inspectEasyApplyDialog.toString()));
  if(polled.status==='ready')return {status:'INSPECTED',jobId,form:polled.form,polling:polled.polling,network};
  const networkSignal=network.failedRequests.length||network.httpErrors.length
   ?'LinkedIn request failures or HTTP errors were observed during this session.'
   :network.abortedRequests.length
    ?'LinkedIn reported aborted requests but no HTTP errors or non-abort request failures; an abort alone does not establish an application load failure.'
    :'No LinkedIn request failures or HTTP errors were observed; this does not prove every application request succeeded.';
  return {status:'NEEDS_INPUT',jobId,reason:`${polled.reason} ${networkSignal}`,
   form:polled.form,polling:polled.polling,network};
 }finally{
  if(page&&!page.isClosed())await page.close().catch(()=>{});
  await browser.close().catch(()=>{});
 }
}

async function inspectEasyApplyPages(jobId){
 if(!/^\d{6,20}$/.test(String(jobId||'')))throw new Error('Verified LinkedIn job ID required.');
 const browser=await chromium.connectOverCDP(CDP);
 try{
  const matchingPages=browser.contexts().flatMap(context=>context.pages())
   .filter(page=>jobIdFromUrl(page.url())===String(jobId));
  if(matchingPages.length!==1)return {status:'NEEDS_INPUT',jobId,reason:matchingPages.length
   ?'More than one LinkedIn tab matches this job. Leave exactly one matching job tab open.'
   :'Open the LinkedIn job and its Easy Apply modal manually, then rerun this inspection.'};
  const page=matchingPages[0];
  const readSnapshot=async()=>{
   if(page.isClosed())return {currentJobId:null,form:{verified:false,dialogs:0,matches:0,titles:[],diagnostics:[]}};
   const currentJobId=jobIdFromUrl(page.url());
   try{return {currentJobId,form:await page.evaluate(source=>eval(`(${source})(document)`),inspectEasyApplyDialog.toString())};}
   catch(error){if(page.isClosed())return {currentJobId:null,form:{verified:false,dialogs:0,matches:0,titles:[],diagnostics:[]}};throw error;}
  };
  if(!process.stdin.isTTY||!process.stdout.isTTY)return {status:'NEEDS_INPUT',jobId,
   reason:'Multi-page inspection requires an interactive terminal so you can manually advance LinkedIn between page captures.'};
  const readline=require('node:readline/promises');
  const rl=readline.createInterface({input:process.stdin,output:process.stdout});
  const startedAt=new Date().toISOString();
  const reportPath=require('node:path').join(process.cwd(),'reports','v2-form-inspections',`${jobId}-${Date.now()}.json`);
  try{
   return await inspectManualPages({jobId,readSnapshot,
    promptForAdvance:async({current,total,next})=>{
     const answer=await rl.question(`Page ${current} of ${total} recorded. Manually advance LinkedIn to page ${next}; press Enter after it renders, or type q to stop: `);
     return answer.trim().toLowerCase()!=='q';
    },appendPage:record=>appendInspectionPage(reportPath,record,startedAt),
    reportPath,startedAt,pollForForm:pollForApplicationForm,timeoutMs:FORM_LOAD_TIMEOUT_MS,intervalMs:FORM_POLL_INTERVAL_MS,
    onPageRecorded:({progress,fieldCount,reportPath:storedPath})=>console.log(`Recorded page ${progress.current} of ${progress.total}: ${fieldCount} field(s). Report: ${storedPath}`)});
  }finally{rl.close();}
 }finally{await browser.close().catch(()=>{});}
}
module.exports={inspectEasyApply,inspectEasyApplyPages,pollForApplicationForm,jobIdFromUrl,
 FORM_LOAD_TIMEOUT_MS,FORM_POLL_INTERVAL_MS,inspectManualPages};
