'use strict';
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const { inspectPdf } = require('./v2-pdf-quality');
const crypto = require('node:crypto');
const PRIVATE_FILES = ['master_cv.txt','profile.json'];
const CV_PIPELINE_VERSION = '2026-12-15-orange-master-v4';
const PIPELINE = ['tailor-cv.js','audit-cv.js','validate-cv.js','generate-cv.js'];
const CV_WORKSPACE_DEPENDENCIES = ['v2-cv-integrity.js'];
const safe = value => String(value||'').replace(/[^a-zA-Z0-9]+/g,'_').replace(/^_+|_+$/g,'');
const normalizeCompanyIdentity=value=>String(value||'').replace(/\s+/g,' ').trim().toLowerCase()
  .replace(/[.,]/g,' ').replace(/\b(incorporated|inc|llc|ltd|limited|corp|corporation|company|co)\b/g,' ')
  .replace(/\s+/g,' ').trim();
function currentMasterHash(repoRoot){
 return crypto.createHash('sha256').update(fs.readFileSync(path.join(repoRoot,'master_cv.txt')))
  .update(fs.readFileSync(path.join(repoRoot,'profile.json'))).digest('hex');
}
function verifyExistingIsolatedCV(repoRoot,job,{inspectPdfFn=inspectPdf}={}){
 const work=path.join(repoRoot,'application_sessions','easy_apply_v2','jobs',String(job?.jobId||''),'cv');
 let manifest,audit;
 try{
  manifest=JSON.parse(fs.readFileSync(path.join(work,'current_job.json'),'utf8'));
  audit=JSON.parse(fs.readFileSync(path.join(work,'cv_audit.json'),'utf8'));
 }catch{return {valid:false,reason:'CV manifest or audit is missing or invalid.'};}
 const same=manifest.jobId===String(job?.jobId||'')&&manifest.title===job?.title&&
  normalizeCompanyIdentity(manifest.company)===normalizeCompanyIdentity(job?.company)&&
  manifest.description===job?.jobDescription&&manifest.cvPipelineVersion===CV_PIPELINE_VERSION&&
  manifest.masterHash===currentMasterHash(repoRoot)&&manifest.submitted!==true;
 if(!same)return {valid:false,reason:'CV manifest does not match the verified job identity, description, or current CV inputs.'};
 if(audit.status!=='PASS'||(audit.unsupportedClaims||[]).length)
  return {valid:false,reason:'CV factual audit did not pass.'};
 const pdf=path.join(work,'CV',safe(manifest.company),safe(manifest.title),'Apurva_Singh_CV.pdf');
 if(!fs.existsSync(path.join(work,'tailored_cv.json'))||!fs.existsSync(pdf))
  return {valid:false,reason:'Audited tailored CV or generated PDF is missing.'};
 try{return {valid:true,work,pdf,manifest,audit,pdfQA:inspectPdfFn(pdf)};}
 catch(error){return {valid:false,reason:'PDF quality check failed: '+String(error.message||error).slice(0,220)};}
}

function copyWorkspaceFiles(repoRoot,work){
  const missing=CV_WORKSPACE_DEPENDENCIES.filter(name=>!fs.existsSync(path.join(repoRoot,name)));
  if(missing.length)throw new Error('Missing required CV workspace dependency file(s): '+missing.join(', ')+'.');
  for(const name of [...PRIVATE_FILES,...PIPELINE,...CV_WORKSPACE_DEPENDENCIES])
    fs.copyFileSync(path.join(repoRoot,name),path.join(work,name));
}

function prepareIsolatedCV(repoRoot, job) {
  const missing = PRIVATE_FILES.filter(name=>!fs.existsSync(path.join(repoRoot,name)));
  if(missing.length) throw new Error('Missing local private file(s): '+missing.join(', ')+'. Do not commit these files.');
  if(!process.env.OPENAI_API_KEY) throw new Error('OPENAI_API_KEY is not available in this terminal. Load the existing local API configuration.');
  if(!job || !/^\d{6,20}$/.test(String(job.jobId||'')) || !job.title || !job.company ||
    !job.jobDescription || job.jobDescription.length<250) throw new Error('Verified job identity and full JD required.');
  const work=path.join(repoRoot,'application_sessions','easy_apply_v2','jobs',String(job.jobId),'cv');
  fs.mkdirSync(work,{recursive:true,mode:0o700});
  const manifestPath=path.join(work,'current_job.json');
  let previous=null;
  if(fs.existsSync(manifestPath)) { try { previous=JSON.parse(fs.readFileSync(manifestPath,'utf8')); } catch {} }
  const masterHash = currentMasterHash(repoRoot);
  const same=previous && previous.jobId===String(job.jobId) && previous.title===job.title &&
    normalizeCompanyIdentity(previous.company)===normalizeCompanyIdentity(job.company) && previous.description===job.jobDescription &&
    previous.cvPipelineVersion===CV_PIPELINE_VERSION && previous.masterHash===masterHash;
  copyWorkspaceFiles(repoRoot,work);
  if(!same) fs.writeFileSync(manifestPath,JSON.stringify({jobId:String(job.jobId),company:job.company,
    title:job.title,description:job.jobDescription,sourceUrl:job.sourceUrl,capturedAt:job.capturedAt,
    cvPipelineVersion:CV_PIPELINE_VERSION,masterHash,submitted:false},null,2)+'\n',{mode:0o600});
  const cvFile=path.join(work,'tailored_cv.json'), auditFile=path.join(work,'cv_audit.json');
  const pdf=path.join(work,'CV',safe(same?previous.company:job.company),safe(job.title),'Apurva_Singh_CV.pdf');
  if(same && [cvFile,auditFile,pdf].every(f=>fs.existsSync(f))) {
    const existing=verifyExistingIsolatedCV(repoRoot,job);
    if(existing.valid)return {work,pdf:existing.pdf,reused:true,pdfQA:existing.pdfQA};
  }
  const env={...process.env,NODE_PATH:path.join(repoRoot,'node_modules')};
  for(const script of PIPELINE) {
    const result=cp.spawnSync(process.execPath,[script],{cwd:work,env,encoding:'utf8',
      timeout:240000,maxBuffer:8*1024*1024});
    if(result.status!==0) throw new Error(script+' failed: '+String(result.stderr||result.stdout||'unknown').slice(-1600));
  }
  const audit=JSON.parse(fs.readFileSync(auditFile,'utf8'));
  if(audit.status!=='PASS'||(audit.unsupportedClaims||[]).length) throw new Error('Factual CV audit did not pass.');
  if(!fs.existsSync(pdf)) throw new Error('Expected tailored PDF was not generated: '+pdf);
  const pdfQA=inspectPdf(pdf);
  return {work,pdf,reused:false,pdfQA};
}
module.exports={prepareIsolatedCV,copyWorkspaceFiles,CV_WORKSPACE_DEPENDENCIES,verifyExistingIsolatedCV,CV_PIPELINE_VERSION,normalizeCompanyIdentity};
