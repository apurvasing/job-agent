'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
function auditedCV(base,identity,job){
 const cvFile=path.join(base,'tailored_cv.json'),auditFile=path.join(base,'cv_audit.json'),jobFile=path.join(base,'current_job.json');
 if(![cvFile,auditFile,jobFile].every(f=>fs.existsSync(f)))return {valid:false,reason:'No local audited tailored CV and job manifest'};
 let cv,audit,source;
 try{cv=JSON.parse(fs.readFileSync(cvFile));audit=JSON.parse(fs.readFileSync(auditFile));source=JSON.parse(fs.readFileSync(jobFile));}catch{return {valid:false,reason:'CV source files invalid'};}
 const n=x=>String(x||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
 const req=identity.marker.match(/(R-\d+|JR\d+)$/i)?.[1]||'';
 const jobUrl=String(source.url||source.sourceUrl||'');
 const rightReq=req&&jobUrl.includes(req);
 const titleMatches=n(source.title)===n(job.detectedTitle)&&n(cv.target?.role)===n(source.title);
 const descriptionMatches=job.jobDescription&&source.description&&
   hash(String(source.description).replace(/\s+/g,' ').trim())===
   hash(String(job.jobDescription).replace(/\s+/g,' ').trim());
 if(audit.status!=='PASS'||(audit.unsupportedClaims||[]).length||!rightReq||!titleMatches||!descriptionMatches)
   return {valid:false,reason:'Existing CV is not verified for this requisition, title and exact stored JD'};
 return {valid:true,cv,source};
}
async function inspectExperience(page){
 return page.evaluate(()=>{
  const vis=e=>!!e.getClientRects().length;
  const tidy=v=>String(v||'').replace(/\s+/g,' ').trim();
  const headers=[...document.querySelectorAll('h1,h2,h3,h4,legend,[role="heading"]')].filter(vis).map(e=>tidy(e.innerText)).filter(Boolean);
  const controls=[...document.querySelectorAll('input,textarea,select,button,[role="combobox"]')].filter(vis)
    .map(e=>({tag:e.tagName,label:[...(e.labels||[])].map(l=>tidy(l.innerText)).join(' ')||
      tidy(e.getAttribute('aria-label'))||tidy(e.getAttribute('placeholder')),
      text:e.tagName==='BUTTON'?tidy(e.innerText).slice(0,80):'',
      filled:e.tagName==='INPUT'||e.tagName==='TEXTAREA'?!!e.value:null}))
    .filter(e=>/employ|company|position|job title|start date|end date|month|year|education|school|degree|study|add|resume/i.test(e.label+' '+e.text)).slice(0,80);
  return {headers:headers.slice(0,30),controls,
    formReady:headers.some(h=>/my experience|work experience|education/i.test(h))};
 });
}
module.exports={auditedCV,inspectExperience};
