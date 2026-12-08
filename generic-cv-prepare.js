'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const {auditedCV}=require('./experience-audit');
const canon=s=>String(s||'').replace(/\s+/g,' ').trim();
// Match generate-cv.js safeFilename exactly, including collapsed separators.
const pdfPart=s=>String(s||'').replace(/[^a-zA-Z0-9]+/g,'_').replace(/^_+|_+$/g,'');
// Apply only the factual auditor's explicit replacement to an exact,
// unique candidate-facing string, then require a fresh independent PASS.
function repairAudit(work){
 const cvPath=path.join(work,'tailored_cv.json'),auditPath=path.join(work,'cv_audit.json');
 if(!fs.existsSync(cvPath)||!fs.existsSync(auditPath))return {done:false,reason:'Audit files missing'};
 let cv,audit;
 try{cv=JSON.parse(fs.readFileSync(cvPath,'utf8'));audit=JSON.parse(fs.readFileSync(auditPath,'utf8'));}catch{return {done:false,reason:'Audit files unreadable'};}
 if(audit.status!=='FAIL'||!Array.isArray(audit.unsupportedClaims)||
   audit.unsupportedClaims.length===0||audit.unsupportedClaims.length>3)
   return {done:false,reason:'Audit has no bounded actionable replacements'};
 const fields=['headline','profile','coreSkills','experience','education','certifications'];
 const candidate=Object.fromEntries(fields.map(k=>[k,cv[k]]));
 let raw=JSON.stringify(candidate);
 let changes=0;
 for(const item of audit.unsupportedClaims){
  const rawClaim=String(item.claim||'').trim();
  // The auditor may prefix an exact quotation with a section label
  // (for example, 'In the profile: “...”'). Strip only that wrapper;
  // retain the quoted sentence verbatim for unique-match replacement.
  const wrapped=rawClaim.match(/^In the (?:profile|headline|core skills|experience|education|certifications)\\s*:\\s*[“"]([\\s\\S]*?)[”"]$/i);
  const claim=(wrapped?wrapped[1]:rawClaim).trim().replace(/^[“”"']|[“”"']$/g,'');
  const replacement=String(item.suggestedReplacement||'').trim();
  if(!claim||!replacement||claim===replacement)return {done:false,reason:'Replacement missing or unchanged'};
  // Auditor sometimes describes a headline error rather than quoting its
  // exact sentence (e.g. 'Headline title: "Head of Product"').
  // Correct ONLY that heading, never the target job or employment history.
  const headlineTitle=/^Headline title:\\s*["“]?Head of Product["”]?$/i.test(claim);
  if(headlineTitle){
   if(replacement!=='Senior Product Manager' ||
      !fs.readFileSync(path.join(work,'master_cv.txt'),'utf8').includes(replacement))
     return {done:false,reason:'Headline correction not supported by master'};
   if(typeof candidate.headline!=='string'||
      !/^Head of Product(?=\\s*(?:[|—–:-]|$))/i.test(candidate.headline))
     return {done:false,reason:'Unsupported title not uniquely at headline start'};
   candidate.headline=candidate.headline.replace(/^Head of Product/i,replacement);
   changes++;
   continue;
  }
  // Replace only in actual text values; never modify keys, dates or JSON structure.
  const matches=[];
  const walk=(value,route=[])=>{
   if(typeof value==='string'){if(value.includes(claim))matches.push(route);}
   else if(Array.isArray(value))value.forEach((v,i)=>walk(v,[...route,i]));
   else if(value&&typeof value==='object')Object.entries(value).forEach(([k,v])=>walk(v,[...route,k]));
  };
  walk(candidate);
  if(matches.length!==1)return {done:false,reason:'Claim not uniquely present in candidate CV'};
  let ref=candidate;const route=matches[0];
  for(const segment of route.slice(0,-1))ref=ref[segment];
  const last=route.at(-1);
  ref[last]=ref[last].replace(claim,replacement);
  changes++;
 }
 if(!changes)return {done:false,reason:'No replacements made'};
 for(const field of fields)if(Object.prototype.hasOwnProperty.call(candidate,field))cv[field]=candidate[field];
 fs.writeFileSync(cvPath,JSON.stringify(cv,null,2));
 return {done:true,changes};
}
function prepareForJob(base,identity,state){
 if(!state.jobDescription||state.jobDescription.length<250)
   return {valid:false,reason:'Verified source JD is missing'};
 const req=identity.marker.match(/(?:R-\d+(?:-\d+)?|JR\d+(?:-\d+)?)$/i)?.[0]||(identity.platform==='linkedin-listing'&&/^\d+$/.test(identity.marker)?'LI-'+identity.marker:null);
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
     if(script==='audit-cv.js'){
       const repair=repairAudit(work);
       if(repair.done){
         const again=cp.spawnSync(process.execPath,['audit-cv.js'],{
           cwd:work,env,encoding:'utf8',timeout:180000,maxBuffer:1024*1024*8});
         if(again.status===0){
           console.log('CV AUDIT REPAIR:',JSON.stringify({replacements:repair.changes,reaudit:'PASS'}));
           continue;
         }
         return {valid:false,reason:'CV factual re-audit failed after repair',
           diagnostic:String(again.stderr||again.stdout||'').slice(-1600)};
       }
     }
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
