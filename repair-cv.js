'use strict';
// Conservative, zero-AI correction for a single unsupported "activation" claim.
// Deletes candidate-facing claims rather than replacing them with unverified
// achievements. Always rerun audit-cv.js and validate-cv.js afterward.
// Never marks cv_audit.json PASS or creates a PDF on its own.
const fs=require('fs');
const path=require('path');
const crypto=require('crypto');
const ROOT=__dirname;
const read=n=>JSON.parse(fs.readFileSync(path.join(ROOT,n),'utf8'));
const norm=v=>String(v||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const sha=v=>crypto.createHash('sha256').update(v).digest('hex');
function stop(msg){throw new Error(msg);}
function runRepair(){
  for(const f of ['master_cv.txt','current_job.json','tailored_cv.json','cv_audit.json']){
    if(!fs.existsSync(path.join(ROOT,f)))stop('Cannot repair: missing '+f);
  }
  const job=read('current_job.json');
  const cv=read('tailored_cv.json');
  const audit=read('cv_audit.json');
  if(audit.status!=='FAIL'||!Array.isArray(audit.unsupportedClaims)||
     audit.unsupportedClaims.length===0)
    stop('Repair requires a failed factual audit with explicit unsupported claims.');
  if(audit.unsupportedClaims.some(x=>
      !/\bactivation\b/i.test(String(x.claim||'')+' '+String(x.reason||''))))
    stop('Audit found claims beyond activation. No automatic edits; review audit manually.');
  if(norm(cv.target?.company)!==norm(job.company)||
     norm(cv.target?.role)!==norm(job.title))
    stop('Tailored CV does not match current job. No edits made.');
  if(!/^\S/.test(fs.readFileSync(path.join(ROOT,'master_cv.txt'),'utf8')))
    stop('Master CV is empty.');
  const pathCV=path.join(ROOT,'tailored_cv.json');
  const pathAudit=path.join(ROOT,'cv_audit.json');
  if(fs.statSync(pathAudit).mtimeMs<fs.statSync(pathCV).mtimeMs-2000)
    stop('Audit predates the current tailored CV; rerun audit first.');
  const original=JSON.stringify(cv);
  const revised=JSON.parse(original);
  const removed=[];
  const hasActivation=x=>/\bactivation\b/i.test(String(x||''));
  // Remove only the sentence containing the unsupported claim in prose.
  // Do not invent a replacement. If this leaves no useful profile, stop.
  function pruneProse(value,where){
    const text=String(value||'').trim();
    if(!hasActivation(text))return text;
    const sentences=text.split(/(?<=[.!?])\s+(?=[A-Z0-9])/);
    if(sentences.length<2)
      stop(where+' contains activation without an isolatable sentence. Manual edit required.');
    const retained=sentences.filter(sentence=>!hasActivation(sentence));
    const revisedText=retained.join(' ').trim();
    if(revisedText.length<40)
      stop(where+' would become too short. Manual edit required.');
    removed.push(where+' (unsupported sentence)');
    return revisedText;
  }
  if(hasActivation(revised.headline)){
    const sections=String(revised.headline).split(/\s*[|•]\s*/);
    if(sections.length<2)
      stop('Headline mentions activation without a safe clause boundary. Manual edit required.');
    const retained=sections.filter(s=>!hasActivation(s));
    if(!retained.length)stop('Cannot remove the entire headline.');
    revised.headline=retained.join(' | ');
    removed.push('headline (unsupported clause)');
  }
  revised.profile=pruneProse(revised.profile,'profile');
  if(Array.isArray(revised.coreSkills)){
    const len=revised.coreSkills.length;
    revised.coreSkills=revised.coreSkills.filter(s=>!hasActivation(s));
    if(!revised.coreSkills.length)stop('Removing activation would leave no core skills.');
    if(revised.coreSkills.length<len)removed.push('coreSkills (unsupported item)');
  }else if(hasActivation(revised.coreSkills)){
    stop('coreSkills has activation in free text; manual repair required.');
  }
  if(!Array.isArray(revised.experience)||!revised.experience.length)
    stop('Experience array missing.');
  revised.experience.forEach((item,i)=>{
    for(const key of ['company','title','dates']){
      if(hasActivation(item[key]))stop('Locked field '+key+' contains activation. Manual review required.');
    }
    if(!Array.isArray(item.bullets)||!item.bullets.length)
      stop('Experience bullets missing at '+i);
    const before=item.bullets.length;
    item.bullets=item.bullets.filter(b=>!hasActivation(b));
    if(!item.bullets.length)stop('Removing activation would erase all bullets for job '+i);
    if(item.bullets.length<before)removed.push('experience['+i+'].bullets ('+(before-item.bullets.length)+' unsupported item(s))');
  });
  const facing={headline:revised.headline,profile:revised.profile,
    coreSkills:revised.coreSkills,experience:revised.experience,
    education:revised.education,certifications:revised.certifications};
  if(hasActivation(JSON.stringify(facing)))
    stop('Activation remains in the candidate-facing CV outside safely editable fields.');
  if(!removed.length)stop('Audit flagged activation but it was not found in editable CV fields.');
  // Nothing except candidate-facing claims listed above may change. In
  // particular target, locked job history, education and certifications
  // must remain byte-for-byte equal to their previous JSON values.
  for(const k of Object.keys(cv).filter(k=>!['headline','profile','coreSkills','experience'].includes(k))){
    if(JSON.stringify(cv[k])!==JSON.stringify(revised[k]))
      stop('Unexpected changes to locked or internal CV field '+k);
  }
  for(let i=0;i<cv.experience.length;i++){
    for(const key of Object.keys(cv.experience[i]).filter(k=>k!=='bullets')){
      if(JSON.stringify(cv.experience[i][key])!==JSON.stringify(revised.experience[i][key]))
        stop('Unexpected experience history change at '+i+': '+key);
    }
  }
  const dir=path.join(ROOT,'application_sessions');
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const backup=path.join(dir,'cv-before-activation-repair-'+sha(original).slice(0,12)+'.json');
  if(!fs.existsSync(backup))fs.writeFileSync(backup,original+'\n',{mode:0o600});
  const temp=pathCV+'.tmp';
  fs.writeFileSync(temp,JSON.stringify(revised,null,2)+'\n',{mode:0o600});
  fs.renameSync(temp,pathCV);
  // Audit remains FAIL, forcing a fresh, independent auditor pass.
  console.log('CONSERVATIVE CV REPAIR COMPLETE:',removed.join(', '));
  console.log('ORIGINAL CV BACKUP:',backup);
  console.log('AUDIT STATUS STILL FAIL — run audit-cv.js before PDF generation.');
  return removed;
}
if(require.main===module){
  try{runRepair();}catch(e){console.error('CV REPAIR STOPPED:',e.message);process.exitCode=1;}
}
module.exports={runRepair};
