'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const {auditedCV}=require('./experience-audit');
const canon=s=>String(s||'').replace(/\s+/g,' ').trim();
// Match generate-cv.js safeFilename exactly, including collapsed separators.
const pdfPart=s=>String(s||'').replace(/[^a-zA-Z0-9]+/g,'_').replace(/^_+|_+$/g,'');
function prepareForJob(base,identity,state){
 if(!state.jobDescription||state.jobDescription.length<250)
   return {valid:false,reason:'Verified source JD is missing'};
 const req=identity.marker.match(/(?:R-\d+|JR\d+)$/i)?.[0]||(identity.platform==='linkedin-listing'&&/^\d+$/.test(identity.marker)?'LI-'+identity.marker:null);
 const title=canon(state.detectedTitle);
 const company=canon(state.employer||identity.host.split('.')[0]);
 if(!req||!title||!company)return {valid:false,reason:'Missing exact job identity'};
 const prior=auditedCV(base,identity,state);
 if(prior.valid)return {valid:true,cv:prior.cv,reused:true};
 const work=path.join(base,'application_sessions','universal',identity.key,'cv');
 fs.mkdirSync(work,{recursive:true,mode:0o700});
 const stored=path.join(work,'tailored_cv.json'),auditPath=path.join(work,'cv_audit.json'),
   storedJob=path.join(work,'current_job.json');
 if([stored,auditPath,storedJob].every(f=>fs.existsSync(f))){
   try{
     const oldJob=JSON.parse(fs.readFileSync(storedJob,'utf8'));
     const oldCV=JSON.parse(fs.readFileSync(stored,'utf8'));
     const oldAudit=JSON.parse(fs.readFileSync(auditPath,'utf8'));
     const expectedPdf=path.join(work,'CV',pdfPart(company),
       pdfPart(title),'Apurva_Singh_CV.pdf');
     if(oldJob.description===state.jobDescription && oldJob.sourceJobId===req &&
       oldJob.title===title && oldAudit.status==='PASS' &&
       !(oldAudit.unsupportedClaims||[]).length &&
       canon(oldCV.target?.role).toLowerCase()===title.toLowerCase() &&
       fs.existsSync(expectedPdf))
       return {valid:true,reused:true,cv:oldCV,pdf:expectedPdf,work};
   }catch{}
 }

 // The legacy CV tools are cwd-based. Give each job an isolated cwd so
 // a Nike generation never overwrites current_job/tailored_cv for GOC.
 for(const n of ['tailor-cv.js','audit-cv.js','validate-cv.js','generate-cv.js','master_cv.txt','profile.json']){
   const from=path.join(base,n);
   if(!fs.existsSync(from))return {valid:false,reason:'Missing '+n};
   fs.copyFileSync(from,path.join(work,n));
 }
 const job={company,title,description:state.jobDescription,
   url:state.sourceUrl,sourceUrl:state.sourceUrl,
   sourceJobId:req,extractedAt:new Date().toISOString()};
 fs.writeFileSync(path.join(work,'current_job.json'),JSON.stringify(job,null,2));
 const env={...process.env,NODE_PATH:path.join(base,'node_modules')};
 for(const script of ['tailor-cv.js','audit-cv.js','validate-cv.js','generate-cv.js']){
   const p=cp.spawnSync(process.execPath,[script],{cwd:work,env,encoding:'utf8',
     timeout:180000,maxBuffer:1024*1024*8});
   if(p.status!==0){
     return {valid:false,reason:script+' failed',diagnostic:String(p.stderr||p.stdout||'').slice(-1100)};
   }
 }
 let cv,audit;
 try{cv=JSON.parse(fs.readFileSync(path.join(work,'tailored_cv.json')));
   audit=JSON.parse(fs.readFileSync(path.join(work,'cv_audit.json')));}catch{
   return {valid:false,reason:'Generated CV or audit unreadable'};
 }
 if(audit.status!=='PASS'||(audit.unsupportedClaims||[]).length||
    canon(cv.target?.role).toLowerCase()!==title.toLowerCase()||
    canon(cv.target?.company).toLowerCase()!==company.toLowerCase())
   return {valid:false,reason:'Generated CV target or factual audit invalid',diagnostic:{auditStatus:audit.status,unsupported:(audit.unsupportedClaims||[]).slice(0,4),expected:{role:title,company},actual:cv.target||null}};
 const pdf=path.join(work,'CV',pdfPart(company),
   pdfPart(title),'Apurva_Singh_CV.pdf');
 if(!fs.existsSync(pdf))return {valid:false,reason:'Audited PDF missing',diagnostic:{expected:pdf,cvDirectory:path.join(work,'CV'),generatedFolders:fs.existsSync(path.join(work,'CV'))?fs.readdirSync(path.join(work,'CV')).slice(0,12):[]}};
 return {valid:true,cv,pdf,work,reused:false};
}
module.exports={prepareForJob};
