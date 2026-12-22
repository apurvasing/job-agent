'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {verifyExistingIsolatedCV,normalizeCompanyIdentity}=require('./v2-cv-preparer');

function linkedInJobId(rawUrl){
 try{
  const url=new URL(rawUrl);
  if(url.hostname.toLowerCase()!=='linkedin.com'&&!url.hostname.toLowerCase().endsWith('.linkedin.com'))return null;
  return url.pathname.match(/\/jobs\/view\/(\d+)(?:\/|$)/)?.[1]||null;
 }catch{return null;}
}

function resolveVerifiedJobDescription(job,repoRoot=__dirname,{inspectPdfFn}={}){
 const queued=String(job?.jobDescription||'');
 if(queued.trim().length>=250)return {jobDescription:queued,source:'queue'};
 const cvRoot=path.join(repoRoot,'application_sessions','easy_apply_v2','jobs',String(job?.jobId||''),'cv');
 let manifest;
 try{manifest=JSON.parse(fs.readFileSync(path.join(cvRoot,'current_job.json'),'utf8'));}
 catch{throw new Error('Full verified job description is missing from the queue and matching CV manifest.');}
 if(String(manifest.jobId)!==String(job?.jobId||''))throw new Error('CV manifest job ID does not match the saved job.');
 if(String(manifest.title||'').replace(/\s+/g,' ').trim().toLowerCase()!==
   String(job?.title||'').replace(/\s+/g,' ').trim().toLowerCase())
  throw new Error('CV manifest title does not match the saved job.');
 if(!normalizeCompanyIdentity(manifest.company)||normalizeCompanyIdentity(manifest.company)!==normalizeCompanyIdentity(job?.company))
  throw new Error('CV manifest employer does not match the saved job.');
 if(linkedInJobId(manifest.sourceUrl)!==String(job?.jobId||''))
  throw new Error('CV manifest source URL does not match the saved LinkedIn job ID.');
 if(manifest.submitted===true)throw new Error('Submitted CV manifest cannot be used to restore job description data.');
 const description=typeof manifest.description==='string'?manifest.description:'';
 if(description.trim().length<250)throw new Error('Matching CV manifest does not contain a full job description.');
 const evidence=verifyExistingIsolatedCV(repoRoot,{...job,jobDescription:description},{inspectPdfFn});
 if(!evidence.valid)throw new Error('CV manifest cannot verify the stored job description: '+evidence.reason);
 return {jobDescription:description,source:'current_job.json',manifest,evidence};
}

module.exports={resolveVerifiedJobDescription,linkedInJobId};
